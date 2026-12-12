/**
 * #1743: timed self-states and teleports with extras. The reviewed table
 * data/npc-timed-self-states.json pins each Ectoplasmic Form, Death Gasp,
 * Shed Armor, Ride the Moonbeams, Forest Step and Shadow Step text to its
 * rules by `descriptionHash` (a changed text disables only that entry). This
 * module is pure apart from the loader's fetch: validation, matching, the
 * duration rules, the world-time lockout and the teleport preconditions. The
 * Foundry-touching executor lives in dungeon-combat.mjs.
 *
 * Two kinds of entry: a plain one (the `timedSelfState` self-ability family:
 * an effect for a duration, an optional early end, a recharge or lockout) and
 * one with a `teleport` block (read by the movement parser, which hands the
 * entry's `extras` to the teleport plan).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { maxAirRounds } from "./breath-math.mjs";
import { SUSPEND_CATEGORIES } from "./npc-suspended-effects.mjs"; // #1932

const MODULE_ID = "pf2e-dungeon-crawl";
export const LOCKOUT_FLAG = "timedLockouts";
export const MODULE_EFFECTS = Object.freeze(["shedArmor", "crimsonShroud", "imbueRighteousness"]);
/** #1747: the item flag Recalibrate sets on the melee Strike it permanently deactivates (strikeUsable respects it). */
export const DEACTIVATED_FLAG = "deactivated";
const ENDS_ON = Object.freeze(["moveAction", "startOfNextTurn", "encounter"]);
const DRAWBACK_CONDITIONS = Object.freeze(["slowed"]);
const DURATION_KINDS = Object.freeze(["dice", "statedCap", "fixed", "seconds", "breath"]);
const LIGHT_LEVELS = Object.freeze(["bright", "dim", "dark"]);
const TERRAINS = Object.freeze(["forest"]);
const EFFECT_UUID_RE = /^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/;
const DICE_RE = /^[1-9]\d?d[1-9]\d?([+-]\d+)?$/;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v) => Number.isInteger(v) && v > 0;

/** Real abilities of the same names this ticket reviewed and left out: each has different text (or a
 * location-specific sentence) the entries do not cover. Pinned by hash so the audit notices a change. */
export const LEFT_OUT_TIMED_ABILITIES = Object.freeze([
  { name: "Shadow Step", actor: "Svartalfar First Blade", descriptionHash: "172509c867c0d9", reason: "a 2-action Stride of twice its Speed that doesn't trigger reactions, not a teleport" },
  { name: "Shadow Step", actor: "Svartalfar Killer", descriptionHash: "06cd008e81fcbe", reason: "a 2-action Stride of twice its Speed that doesn't trigger reactions, not a teleport" },
  { name: "Shadow Step", actor: "Svartalfar Shadowskein", descriptionHash: "0e0cc728d794fd", reason: "a 2-action Stride of twice its Speed that doesn't trigger reactions, not a teleport" },
  { name: "Shadow Step", actor: "Shadow Yai", descriptionHash: "0a19bd29f7651f", reason: "also allows the shadow of a Large or larger object and has a Requirements line; a different ability" },
  { name: "Shadow Step", actor: "Betobeto-San", descriptionHash: "103f8c688db2c5", reason: "a reaction triggered by a bright light source; a different ability" },
  { name: "Harden Chitin", actor: "Zecui", descriptionHash: "15ce956fba4454", reason: "resistance 5 behind a roll-option toggle in the item's own rules, with no effect to apply; a different ability from the Horde's" },
  { name: "Ride the Moonbeams", actor: "Bittersweet Sister", descriptionHash: "1c5c607a81204b", reason: "adds an adventure-specific moonlight sentence (the oubliette and area C7) the module cannot read" },
]);

function durationProblems(d) {
  if (!isObj(d) || !DURATION_KINDS.includes(d.kind)) return [`duration.kind must be one of ${DURATION_KINDS.join("/")}`];
  if (d.kind === "dice") return DICE_RE.test(String(d.value)) ? [] : ["duration.value must be a dice formula"];
  if (d.kind === "breath") return "value" in d ? ["duration.value is not used by the breath rule"] : [];
  return posInt(d.value) ? [] : ["duration.value must be a positive integer"];
}

function extrasProblems(x) {
  if (!isObj(x)) return ["teleport.extras must be an object"];
  const p = [];
  if (x.requireTerrain !== undefined && !TERRAINS.includes(x.requireTerrain)) p.push(`teleport.extras.requireTerrain must be one of ${TERRAINS.join("/")}`);
  if (x.requireLight !== undefined && !(Array.isArray(x.requireLight) && x.requireLight.length > 0 && x.requireLight.every((l) => LIGHT_LEVELS.includes(l)))) p.push(`teleport.extras.requireLight must list ${LIGHT_LEVELS.join("/")}`);
  if (x.heal !== undefined && !DICE_RE.test(String(x.heal))) p.push("teleport.extras.heal must be a dice formula");
  if (x.healAtCost !== undefined && !(Number.isInteger(x.healAtCost) && x.healAtCost >= 1 && x.healAtCost <= 3)) p.push("teleport.extras.healAtCost must be 1-3");
  if (x.healAtCost !== undefined && x.heal === undefined) p.push("teleport.extras.healAtCost needs a heal");
  for (const k of ["grantEffect", "leaveSwallowed"]) if (x[k] !== undefined && typeof x[k] !== "boolean") p.push(`teleport.extras.${k} must be a boolean`);
  return p;
}

function teleportProblems(t) {
  if (!isObj(t)) return ["teleport must be an object"];
  const p = [];
  if (!(Number.isInteger(t.feet) && t.feet >= 5)) p.push("teleport.feet must be an integer of at least 5");
  if (t.moonlightFeet !== undefined && !(Number.isInteger(t.moonlightFeet) && t.moonlightFeet >= 5)) p.push("teleport.moonlightFeet must be an integer of at least 5");
  p.push(...extrasProblems(t.extras));
  return p;
}

function effectProblems(e) {
  if (!isObj(e)) return ["effect must be an object"];
  if ("uuid" in e) return EFFECT_UUID_RE.test(String(e.uuid)) ? [] : ["effect.uuid must be a bestiary-effects uuid"];
  if (!MODULE_EFFECTS.includes(e.module)) return [`effect.module must be one of ${MODULE_EFFECTS.join("/")}`];
  if (e.module === "crimsonShroud") return posInt(e.fastHealing) ? [] : ["effect.fastHealing must be a positive integer"];
  return "fastHealing" in e ? ["effect.fastHealing is only for crimsonShroud"] : [];
}

const isSlug = (v) => typeof v === "string" && /^[a-z][a-z-]*$/.test(v);

/** #1747: the problems with the optional end, cost, condition and escalation fields. */
function vocabularyProblems(e) {
  const p = [];
  if (e.endsOn !== undefined && !ENDS_ON.includes(e.endsOn)) p.push(`endsOn must be one of ${ENDS_ON.join("/")}`);
  if (e.onDeath !== undefined && e.onDeath !== "vanish") p.push("onDeath must be vanish");
  if (e.reduceConditions !== undefined) {
    const r = e.reduceConditions;
    if (!(isObj(r) && posInt(r.amount) && Array.isArray(r.except) && r.except.every(isSlug))) p.push("reduceConditions must be { amount: a positive integer, except: condition slugs }");
  }
  if (e.permanentCost !== undefined) {
    const c = e.permanentCost;
    if (!(isObj(c) && c.kind === "deactivateMeleeStrike" && c.pick === "lowestDamage")) p.push("permanentCost must be { kind: deactivateMeleeStrike, pick: lowestDamage }");
  }
  // #1932: the existing-effect categories Death Gasp suspends and gives back.
  if (e.suspends !== undefined) {
    if (!(Array.isArray(e.suspends) && e.suspends.length > 0 && e.suspends.every((c) => SUSPEND_CATEGORIES.includes(c)) && new Set(e.suspends).size === e.suspends.length)) p.push(`suspends must be a non-empty list of distinct ${SUSPEND_CATEGORIES.join("/")}`);
    else if (!e.effect || e.teleport) p.push("suspends needs an effect and is not for teleport entries");
  }
  if (e.afterStrike !== undefined && e.afterStrike !== true) p.push("afterStrike must be true");
  if (e.escalates !== undefined) {
    const x = e.escalates;
    if (!(isObj(x) && posInt(x.step) && x.endsWhenCannotAct === true && (x.endsIfSkipped === undefined || typeof x.endsIfSkipped === "boolean"))) p.push("escalates must be { step: a positive integer, endsWhenCannotAct: true[, endsIfSkipped] }");
  }
  if (e.drawback !== undefined) {
    const d = e.drawback;
    if (!(isObj(d) && DRAWBACK_CONDITIONS.includes(d.condition) && posInt(d.value) && posInt(d.seconds))) p.push(`drawback must be { condition: ${DRAWBACK_CONDITIONS.join("/")}, value, seconds }`);
  }
  if (e.interact !== undefined) {
    if (!(isObj(e.interact) && posInt(e.interact.acBonus))) p.push("interact must be { acBonus: a positive integer }");
    else if (e.effect?.module !== "crimsonShroud") p.push("interact is only for crimsonShroud");
  }
  return p;
}

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be a slug");
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be 0-3");
  if (e.cost === 0 && !e.escalates) p.push("cost 0 (a free action) needs escalates");
  if (e.escalates && e.cost !== 0) p.push("escalates is a free action: cost must be 0");
  if (!(Array.isArray(e.heldBy) && e.heldBy.length > 0 && e.heldBy.every((n) => typeof n === "string" && n))) p.push("heldBy must list the creature names");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  if (e.recharge !== undefined && !(isObj(e.recharge) && DICE_RE.test(String(e.recharge.formula)))) p.push("recharge.formula must be a dice formula");
  if (e.lockoutSeconds !== undefined && !posInt(e.lockoutSeconds)) p.push("lockoutSeconds must be a positive integer");
  if (e.heal !== undefined && !(posInt(e.heal) || DICE_RE.test(String(e.heal)))) p.push("heal must be a positive integer or a dice formula");
  if (e.earlyEnd !== undefined && !(isObj(e.earlyEnd) && e.earlyEnd.cost === 0)) p.push("earlyEnd.cost must be 0 (a free action)");
  if (e.setup !== undefined && !(isObj(e.setup) && isObj(e.setup.flags) && Object.keys(e.setup.flags).length > 0 && Object.values(e.setup.flags).every(Number.isInteger))) p.push("setup.flags must map flag names to integers");
  if (e.effect !== undefined) p.push(...effectProblems(e.effect));
  p.push(...vocabularyProblems(e));
  if (e.teleport !== undefined) {
    for (const k of ["endsOn", "onDeath", "reduceConditions", "permanentCost", "afterStrike", "escalates", "drawback", "interact"]) if (k in e) p.push(`${k} is not used by a teleport entry`);
    p.push(...teleportProblems(e.teleport));
    if ("duration" in e) p.push("a teleport entry takes its duration from its effect, not duration");
    for (const k of ["earlyEnd", "lockoutSeconds", "setup", "heal"]) if (k in e) p.push(`${k} is not used by a teleport entry`);
    if (e.teleport.extras?.grantEffect && !e.effect) p.push("grantEffect needs an effect");
    if (!e.teleport.extras?.grantEffect && e.effect) p.push("an effect on a teleport entry needs extras.grantEffect");
  } else if (e.permanentCost) {
    // #1747: Recalibrate is a heal with a lasting cost: no effect, no duration.
    if (e.effect || e.duration || e.endsOn) p.push("permanentCost entries have no effect, duration or endsOn");
    if (e.heal === undefined) p.push("permanentCost needs a heal");
  } else {
    if (!e.effect) p.push("effect required");
    // An entry with no timed duration ends another way: a move action, the encounter, or an escalating use.
    if (e.duration !== undefined || !(e.endsOn === "moveAction" || e.endsOn === "encounter" || e.escalates)) p.push(...durationProblems(e.duration));
    if (e.endsOn === "startOfNextTurn" && !e.duration) p.push("endsOn startOfNextTurn needs a duration");
    if (e.afterStrike && !e.duration) p.push("afterStrike needs a duration (the effect follows the Strike)");
    if (e.afterStrike && e.escalates) p.push("afterStrike and escalates do not combine");
    if ((e.earlyEnd && !e.recharge) || (e.earlyEnd && e.lockoutSeconds)) p.push("earlyEnd entries recharge when they end");
  }
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a
 * problem; the rest still load. Mirrors the JSON schema. */
export function validateTimedTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seenKeys = new Set();
  const seenHashes = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const hashKey = `${e.name}|${e.descriptionHash}`;
    if (seenKeys.has(e.key) || seenHashes.has(hashKey)) return problems.push(`${where}: duplicate key or name and descriptionHash`);
    seenKeys.add(e.key);
    seenHashes.add(hashKey);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (the abilities are
 * not offered); failures are not cached. */
export async function loadTimedTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-timed-self-states.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateTimedTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1743: skipping timed-self-state ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1743: timed self-state table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadTimedTable` has resolved. */
export function getTimedTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setTimedTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry whose name and description hash match `item` on an NPC (or an unknown) actor, or null. */
export function timedEntryFor(actor, item, table = getTimedTable()) {
  if (!item?.name || !Array.isArray(table) || !table.length) return null;
  if (actor && actor.type !== "npc") return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

const conModOf = (actor) => actor?.system?.abilities?.con?.mod ?? actor?.abilities?.con?.mod ?? 0;

/** How long the effect lasts: `{ unit: "rounds" | "seconds", value }`, or null when the entry has no
 * duration of its own or a dice duration cannot be rolled (`roll(formula)` returns a number). */
export function durationSpec(entry, actor, roll = null) {
  const d = entry?.duration;
  if (!d) return null;
  if (d.kind === "dice") {
    const n = typeof roll === "function" ? Number(roll(d.value)) : NaN;
    return Number.isFinite(n) && n > 0 ? { unit: "rounds", value: n } : null;
  }
  if (d.kind === "breath") return { unit: "rounds", value: maxAirRounds({ conMod: conModOf(actor) }) };
  if (d.kind === "seconds") return { unit: "seconds", value: d.value };
  return { unit: "rounds", value: d.value };
}

/** The duration in rounds, or null (see `durationSpec`; a world-time duration has no rounds). */
export function durationRounds(entry, actor, roll = null) {
  const spec = durationSpec(entry, actor, roll);
  return spec?.unit === "rounds" ? spec.value : null;
}

/** A PF2e effect `system.duration` for a `durationSpec` (rounds expire at the start of the creature's turn;
 * a world-time span becomes whole hours or minutes, else rounds of 6 seconds). */
export function durationFromSpec(spec) {
  if (spec.unit === "rounds") return { value: spec.value, unit: "rounds", expiry: "turn-start", sustained: false };
  if (spec.value % 3600 === 0) return { value: spec.value / 3600, unit: "hours", expiry: null, sustained: false };
  if (spec.value % 60 === 0) return { value: spec.value / 60, unit: "minutes", expiry: null, sustained: false };
  return { value: Math.ceil(spec.value / 6), unit: "rounds", expiry: "turn-start", sustained: false };
}

/** Whether `entryKey` is still locked out on `actor`: a stamp exists and the world clock has not reached
 * it. An unreadable clock keeps a stamped ability locked. */
export function lockedOut(actor, entryKey, worldTime) {
  const stamp = actor?.getFlag?.(MODULE_ID, LOCKOUT_FLAG)?.[entryKey];
  if (!Number.isFinite(stamp)) return false;
  return !(Number.isFinite(worldTime) && worldTime >= stamp);
}

/** The lockout map entry to merge into the `timedLockouts` flag: `{ [entryKey]: worldTime + seconds }`. */
export function lockoutStamp(entryKey, worldTime, seconds) {
  return { [entryKey]: worldTime + seconds };
}

/** Whether a place (`{ terrainKinds, lightLevel }`, each null when unreadable) satisfies the entry's terrain
 * and light requirements. An unreadable value never satisfies a requirement. */
export function teleportPreconditionHolds(entry, { terrainKinds = null, lightLevel = null } = {}) {
  const x = entry?.teleport?.extras ?? {};
  if (x.requireTerrain && !(Array.isArray(terrainKinds) && terrainKinds.includes(x.requireTerrain))) return false;
  if (x.requireLight && !(typeof lightLevel === "string" && x.requireLight.includes(lightLevel))) return false;
  return true;
}

/** The Troll Warleader's Shed Armor effect (module-authored: no compendium effect exists): AC drops to 26
 * (override of the base AC) and the new faces grant All-Around Vision, whose own rule element removes
 * flankability. It lasts the hour of the lockout. A fresh object each call. */
export function buildShedArmorEffect() {
  return {
    name: "Effect: Shed Armor",
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      description: { value: "<p>The Troll Warleader cut its armor loose. Its AC is 26 and it has All-Around Vision (it can't be flanked) until it puts the armor back on.</p>" },
      duration: { value: 1, unit: "hours", expiry: null, sustained: false },
      level: { value: 1 },
      rules: [
        { key: "ActiveEffectLike", mode: "override", path: "system.attributes.ac.value", value: 26 },
        { key: "ActiveEffectLike", mode: "override", path: "system.attributes.flanking.flankable", value: false },
      ],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: {},
  };
}

const plural = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;
const ETIOLING_EFFECT_ID = "5x0XpNftvx9uGbXt";

/** How long the state lasts, in words (a breath duration uses the creature's own number when `actor` is given;
 * a Death Gasp lasts as long as the creature holds its breath, up to this). */
function lastsText(entry, actor) {
  const d = entry.duration;
  // #1747: an entry with no timed duration ends another way.
  if (!d) return entry.endsOn === "moveAction" ? "until it next takes a move action" : entry.endsOn === "encounter" ? "until the encounter ends or it takes another stance" : "while it keeps taking it";
  if (d.kind === "dice") return `${d.value} rounds`;
  if (d.kind === "statedCap") return `up to ${plural(d.value, "round")}`;
  if (d.kind === "breath") {
    const rounds = actor ? durationRounds(entry, actor) : null;
    return rounds != null ? `up to ${plural(rounds, "round")} (5 + Constitution modifier)` : "up to 5 + Constitution modifier rounds";
  }
  if (d.kind === "seconds") return d.value % 3600 === 0 ? plural(d.value / 3600, "hour") : plural(Math.round(d.value / 60), "minute");
  return plural(d.value, "round");
}

/**
 * The deterministic one-line description of a non-teleport entry the reasoning model sees (it never reads the
 * ability's prose): what the state does, how long it lasts, whether and how it can be ended early, and the
 * recharge or lockout that follows. `actor` supplies the Constitution modifier of a breath duration;
 * `hpFraction` adds the current HP of a healing entry.
 */
export function describeTimedSelfState(entry, actor = null, { hpFraction = null } = {}) {
  const lasts = lastsText(entry, actor);
  const frac = hpFraction != null ? ` (now at ${Math.round(hpFraction * 100)}% HP)` : "";
  if (entry.name === "Ectoplasmic Form") {
    const { ectoplasmicFormAC: ac, ectoplasmicFormTempHP: temp } = entry.setup?.flags ?? {};
    const end = entry.earlyEnd ? "can end it early as a free action" : "no early end";
    return `assumes a physical ectoplasmic form for ${lasts} (AC ${ac}, ${temp} temporary HP, loses incorporeal, precision immunity and resistances); ${end}; can't use it again for ${entry.recharge.formula} rounds after it ends`;
  }
  if (entry.name === "Death Gasp") {
    const etioling = String(entry.effect?.uuid ?? "").endsWith(ETIOLING_EFFECT_ID);
    const extra = etioling ? "; also incorporeal with a fly Speed of 25 and resistance 10 to all damage, and can't cast spells while it lasts" : "";
    return `holds its breath for ${lasts}, becoming undead and immune to bleed, death effects, disease, paralyzed, poison and sleep${extra}; no early end (it ends if the creature drops to 0 HP)`;
  }
  if (entry.name === "Shed Armor") {
    const hour = entry.lockoutSeconds % 3600 === 0 ? plural(entry.lockoutSeconds / 3600, "hour") : plural(Math.round(entry.lockoutSeconds / 60), "minute");
    return `cuts its armor loose: heals ${entry.heal} HP${frac}, AC drops to 26 and it gains All-Around Vision (can't be flanked) for ${lasts}; can't be used again for ${hour}`;
  }
  const vocabulary = describeVocabularyEntry(entry, lasts, frac);
  return vocabulary ?? `${entry.name} for ${lasts}`;
}

/** #1747: the model-facing line of the ten self-effect vocabulary abilities (null for any other name). */
function describeVocabularyEntry(entry, lasts, frac) {
  switch (entry.name) {
    case "Harden Chitin":
      return `fuses its chitin into a black metallic shell: resistance 10 to all damage except mental and spirit ${lasts} (a Strike or a reaction does not end it)`;
    case "Crimson Shroud":
      return `swathes itself in red mist for 1 minute: fast healing ${entry.effect.fastHealing}; a later Interact (1 action) swirls it for a +${entry.interact.acBonus} circumstance bonus to AC until the start of its next turn; if it dies while the shroud is active its body vanishes`;
    case "Beseech the Spirits":
      return `gains lifesense 60 feet and all-around vision (can't be flanked) for ${lasts}`;
    case "Pray to the Rotting God":
      return `heals ${entry.heal} HP${frac}, gains a +1 status bonus to attack rolls for ${lasts} and lowers each valued condition except slowed by ${entry.reduceConditions.amount}, but becomes slowed ${entry.drawback.value} for ${Math.round(entry.drawback.seconds / 60)} minutes`;
    case "Recalibrate":
      return `restores ${entry.heal} HP${frac} but permanently deactivates its lowest-damage melee attack (never its last one); each use costs another attack`;
    case "Defensive Slam":
      return "makes one Strike, then gains a +2 circumstance bonus to AC until the start of its next turn (even if the Strike misses)";
    case "Hunter's Precision":
      return `enters a stance ${lasts}: its Strikes deal 2d8 additional precision damage, its ranged increments are 20 feet longer and a critical weapon hit adds 2d6 persistent bleed`;
    case "Imbue Righteousness":
      return "until the start of its next turn its Strikes gain the holy trait and deal an additional 1d6 spirit damage to unholy creatures";
    case "Monologue":
      return "free action, once per round: +1 status bonus to Will saves and +2 status bonus to spell damage, and each repeat adds another +1 and +2; it ends if the creature can't act or speak, or its turn ends without repeating it";
    case "Hobgoblin Phalanx":
      return "raises shields for a +2 circumstance bonus to AC until the start of its next turn";
    default:
      return null;
  }
}

/** The `parseSelfAbility` descriptor for a (non-teleport) entry: family `timedSelfState`; the executor
 * (dungeon-combat.mjs applyNpcTimedSelfState) reads everything else from the entry by `entryKey`. The
 * recharge is the executor's (it starts when the state ends), so `rechargeFormula` stays null. */
export function descriptorFromTimedEntry(entry, item = null) {
  // #1747: a use-limited ability (once per day, seven a day) keeps the item's own frequency; "once per round"
  // is the entry's own rule (escalates), never a frequency use.
  const freq = item?.system?.frequency;
  return {
    family: "timedSelfState",
    cost: entry.cost,
    frequency: freq && freq.per !== "round" ? freq : null,
    requirements: [],
    rechargeFormula: null,
    crossRecharge: null,
    glowRider: false,
    corpse: null,
    conditions: [],
    params: { entryKey: entry.key },
  };
}


// --- #1747: the self-effect vocabulary gaps -----------------------------------------------------------------

/** The average of a dice formula ("2d8+7", "1d6", "5"), or null when it is not one. */
export function averageDamage(formula) {
  const m = /^\s*(?:(\d+)d(\d+)\s*([+-]\s*\d+)?|([+-]?\d+))\s*$/.exec(String(formula ?? ""));
  if (!m) return null;
  if (m[4] !== undefined) return Number(m[4]);
  return (Number(m[1]) * (Number(m[2]) + 1)) / 2 + (m[3] !== undefined ? Number(m[3].replace(/\s+/g, "")) : 0);
}

/** Whether the item carries Recalibrate's lasting-deactivation flag. */
export function isDeactivatedItem(item) {
  if (!item) return false;
  if (typeof item.getFlag === "function") return item.getFlag(MODULE_ID, DEACTIVATED_FLAG) === true;
  return item.flags?.[MODULE_ID]?.[DEACTIVATED_FLAG] === true;
}

const isMeleeItem = (item) => (item?.isMelee !== undefined ? item.isMelee === true : item?.system?.weaponType?.value === "melee");

/** The average damage of a melee item's damage rolls (a missing or unreadable roll counts as 0). */
function itemAverageDamage(item) {
  let total = 0;
  for (const roll of Object.values(item?.system?.damageRolls ?? {})) total += averageDamage(roll?.damage) ?? 0;
  return total;
}

/** The melee Strikes (their items) `actor` can still lose to Recalibrate: melee, not already deactivated, not broken. */
function deactivatableMeleeItems(actor) {
  return (actor?.system?.actions ?? [])
    .filter((a) => a?.type === "strike" && isMeleeItem(a.item) && !isDeactivatedItem(a.item) && a.item.isBroken !== true && a.item.isDestroyed !== true)
    .map((a) => a.item);
}

/** Recalibrate's pick (owner-reviewed, specifier's call): the melee item with the lowest average damage, ties by
 * name. Null when the creature has fewer than two such Strikes (it never deactivates its last one). */
export function lowestDamageMeleeStrike(actor) {
  const items = deactivatableMeleeItems(actor);
  if (items.length < 2) return null;
  return items.map((item) => ({ item, avg: itemAverageDamage(item) })).sort((a, b) => a.avg - b.avg || String(a.item.name).localeCompare(String(b.item.name)))[0].item;
}

/** The value of an escalating entry's effect badge on its `stack`th use: 1 on the first, then up by the entry's step. */
export function escalatedModifier(entry, stack) {
  const step = entry?.escalates?.step ?? 0;
  return 1 + step * Math.max(0, (Number(stack) || 1) - 1);
}

/** A valued condition lowered by `amount`: `{ value, remove }` (floored at 0; 0 removes it), null when it has no value. */
export function reduceConditionValue(current, amount) {
  if (!Number.isFinite(current)) return null;
  const value = Math.max(0, current - amount);
  return { value, remove: value <= 0 };
}

/** The conditions that end an escalating state (the creature cannot act). */
export const CANNOT_ACT_CONDITIONS = Object.freeze(["unconscious", "paralyzed", "petrified", "dying", "dead"]);

const ruleEffect = (name, description, duration, rules) => ({
  name,
  type: "effect",
  img: "icons/svg/aura.svg",
  system: { description: { value: description }, duration, level: { value: 1 }, rules, tokenIcon: { show: true }, traits: { value: [] } },
  flags: {},
});

/** Crimson Shroud (module-authored: the compendium effect grants fast healing from the level and a PC action):
 * fast healing for a minute, `fastHealing` being the creature's own number. A fresh object each call. */
export function buildCrimsonShroudEffect(fastHealing) {
  return ruleEffect("Effect: Crimson Shroud", `<p>Red mist swathes the creature: fast healing ${fastHealing} for 1 minute. If it dies while the shroud is active, its body vanishes, leaving only its gear.</p>`,
    { value: 1, unit: "minutes", expiry: null, sustained: false },
    [{ key: "FastHealing", type: "fast-healing", value: fastHealing }]);
}

/** The Interact that swirls the Crimson Shroud: a +N circumstance bonus to AC until the start of the creature's next turn. */
export function buildCrimsonShroudSwirlEffect(bonus) {
  return ruleEffect("Effect: Crimson Shroud (swirled)", `<p>The creature swirls the shroud around itself: +${bonus} circumstance bonus to AC until the start of its next turn.</p>`,
    { value: 1, unit: "rounds", expiry: "turn-start", sustained: false },
    [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: bonus }]);
}

/** Imbue Righteousness (module-authored: the compendium effect asks which weapon through a ChoiceSet nobody answers):
 * until the start of its next turn the creature's Strikes gain the holy trait and deal 1d6 spirit to unholy creatures. */
export function buildImbueRighteousnessEffect() {
  return ruleEffect("Effect: Imbue Righteousness", "<p>Until the start of its next turn, the creature's Strikes gain the holy trait and deal an additional 1d6 spirit damage to unholy creatures.</p>",
    { value: 1, unit: "rounds", expiry: "turn-start", sustained: false },
    [
      { key: "DamageDice", selector: "strike-damage", diceNumber: 1, dieSize: "d6", damageType: "spirit", predicate: ["target:trait:unholy"] },
      { key: "ItemAlteration", itemType: "melee", mode: "add", property: "traits", value: "holy" },
      { key: "ItemAlteration", itemType: "weapon", mode: "add", property: "traits", value: "holy" },
    ]);
}

/** Pray to the Rotting God's drawback: the condition (Slowed) for `seconds`, as an effect granting it. */
export function buildDrawbackEffect(drawback, sourceName) {
  const minutes = Math.round(drawback.seconds / 60);
  return ruleEffect(`Effect: ${sourceName} (${drawback.condition} ${drawback.value})`, `<p>${sourceName}'s drawback: ${drawback.condition} ${drawback.value} for ${minutes} minutes.</p>`,
    { value: minutes, unit: "minutes", expiry: null, sustained: false },
    [{ key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.xYTAsEpcJE1Ccni3", alterations: [{ mode: "override", property: "badge-value", value: drawback.value }] }]);
}

/** The audit over a slice (`[{ actor, name, item }]`): one row per item with the entry or the recorded
 * exclusion it falls under, and `unaccounted` (`"actor: name"`) for any item that has neither. */
export function auditTimedRows(slice, entries, leftOut = LEFT_OUT_TIMED_ABILITIES) {
  const rows = [];
  const unaccounted = [];
  for (const r of slice) {
    const hash = descriptionHash(r.item?.system?.description?.value);
    const entry = entries.find((e) => e.name === r.name && e.descriptionHash === hash) ?? null;
    const out = entry ? null : leftOut.find((x) => x.name === r.name && x.actor === r.actor && x.descriptionHash === hash) ?? null;
    if (!entry && !out) unaccounted.push(`${r.actor}: ${r.name}`);
    rows.push({ actor: r.actor, name: r.name, descriptionHash: hash, entryKey: entry?.key ?? null, leftOut: out?.reason ?? null });
  }
  return { rows, unaccounted };
}
