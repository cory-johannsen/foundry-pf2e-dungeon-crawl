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

const MODULE_ID = "pf2e-dungeon-crawl";
export const LOCKOUT_FLAG = "timedLockouts";
export const MODULE_EFFECTS = Object.freeze(["shedArmor"]);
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
  return MODULE_EFFECTS.includes(e.module) ? [] : [`effect.module must be one of ${MODULE_EFFECTS.join("/")}`];
}

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be a slug");
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be 1-3");
  if (!(Array.isArray(e.heldBy) && e.heldBy.length > 0 && e.heldBy.every((n) => typeof n === "string" && n))) p.push("heldBy must list the creature names");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  if (e.recharge !== undefined && !(isObj(e.recharge) && DICE_RE.test(String(e.recharge.formula)))) p.push("recharge.formula must be a dice formula");
  if (e.lockoutSeconds !== undefined && !posInt(e.lockoutSeconds)) p.push("lockoutSeconds must be a positive integer");
  if (e.heal !== undefined && !posInt(e.heal)) p.push("heal must be a positive integer");
  if (e.earlyEnd !== undefined && !(isObj(e.earlyEnd) && e.earlyEnd.cost === 0)) p.push("earlyEnd.cost must be 0 (a free action)");
  if (e.setup !== undefined && !(isObj(e.setup) && isObj(e.setup.flags) && Object.keys(e.setup.flags).length > 0 && Object.values(e.setup.flags).every(Number.isInteger))) p.push("setup.flags must map flag names to integers");
  if (e.effect !== undefined) p.push(...effectProblems(e.effect));
  if (e.teleport !== undefined) {
    p.push(...teleportProblems(e.teleport));
    if ("duration" in e) p.push("a teleport entry takes its duration from its effect, not duration");
    for (const k of ["earlyEnd", "lockoutSeconds", "setup", "heal"]) if (k in e) p.push(`${k} is not used by a teleport entry`);
    if (e.teleport.extras?.grantEffect && !e.effect) p.push("grantEffect needs an effect");
    if (!e.teleport.extras?.grantEffect && e.effect) p.push("an effect on a teleport entry needs extras.grantEffect");
  } else {
    if (!e.effect) p.push("effect required");
    p.push(...durationProblems(e.duration));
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
  return `${entry.name} for ${lasts}`;
}

/** The `parseSelfAbility` descriptor for a (non-teleport) entry: family `timedSelfState`; the executor
 * (dungeon-combat.mjs applyNpcTimedSelfState) reads everything else from the entry by `entryKey`. The
 * recharge is the executor's (it starts when the state ends), so `rechargeFormula` stays null. */
export function descriptorFromTimedEntry(entry) {
  return {
    family: "timedSelfState",
    cost: entry.cost,
    frequency: null,
    requirements: [],
    rechargeFormula: null,
    crossRecharge: null,
    glowRider: false,
    corpse: null,
    conditions: [],
    params: { entryKey: entry.key },
  };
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
