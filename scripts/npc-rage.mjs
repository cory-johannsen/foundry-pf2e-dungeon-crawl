/**
 * #1668: the NPC rage and frenzy family (Rage, Tainted Rage, Celestial Rage, Armag's Rage, Badger Rage,
 * Ruinous Rage, Tempest Rage, Divine Frenzy, Renewed Vigor, the Drunken Brawler's Drunken Rage). The reviewed
 * table data/npc-rage-abilities.json pins each item text to its hand-entered numbers by `descriptionHash` (a
 * changed text disables only that entry). The module creates its own marker effect (slug `module-rage`, never
 * `rage`, so an item's own `self:effect:rage` rules cannot fire beside it) from the entry. This file is pure
 * apart from the loader's fetch and the `endRage` funnel's injected dependencies: validation, matching, the
 * marker's rule elements, the temp HP rules, the end conditions and the concentrate ban. The Foundry-touching
 * executor lives in dungeon-combat.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { troopConditions } from "./troop-segments.mjs"; // #3480

const MODULE_ID = "pf2e-dungeon-crawl";
export const RAGE_MARKER_SLUG = "module-rage";
export const RAGE_FLAG = "rage";
/** #2834: the Drunkard's text bars the rage's temporary HP for a minute after it ends: the module effect that marks it (its slug and
 * its flag under the module id) and the check the temp HP grant makes. */
export const RAGE_TEMP_LOCKOUT_SLUG = "module-rage-temp-lockout"; // dispatcher-approved naming (#2834)
export const RAGE_TEMP_LOCKOUT_FLAG = "tempHpLockout"; // dispatcher-approved naming (#2834)
export const END_CONDITIONS = Object.freeze(["duration", "noPerceivedEnemies", "unconscious", "combatEnd"]);
/** What a raging creature may still do among concentrate actions, as the item's own text words it: `none` has
 * no ban, `all` bans every concentrate action, the rest keep exactly Seek, rage-trait actions and/or Casting a
 * Spell. */
const BAN_ALLOWS = Object.freeze({
  none: null,
  all: [],
  exceptSeek: ["seek"],
  exceptRage: ["rage"],
  exceptSeekAndRage: ["seek", "rage"],
  exceptSeekAndCast: ["seek", "cast"],
  exceptSeekRageAndCast: ["seek", "rage", "cast"],
});
export const CONCENTRATE_BANS = Object.freeze(Object.keys(BAN_ALLOWS));
/** `nonRanged` (#2834): every Strike that is not ranged, the Drunkard item's own `strike-damage` + `{not: "ranged"}` shape. */
const APPLIES = Object.freeze(["melee", "strike", "weapon", "nonRanged"]);
const REQUIREMENT_TYPES = Object.freeze(["notHasCondition", "hasCondition"]);
/** #2260: a requirement that reads the scene, not a condition: a creature taking bleed damage within the actor's own
 * range of the named sense (Scent of Blood). The only sense a reviewed entry may name is scent. */
export const BLEEDING_NEARBY = "creatureBleedingNearby";
const BLEEDING_SENSES = Object.freeze(["scent"]);
/** #2260: conditions an entry's marker grants the creature while it lasts (Scent of Blood: Off-Guard). */
const GRANTED_CONDITIONS = Object.freeze(["off-guard"]);
const DICE_RE = /^[1-9]\d?d[1-9]\d?([+-]\d+)?$/;
const COOLDOWN_RE = /^([1-9]\d*|[1-9]\d?d[1-9]\d?\*[1-9]\d*)$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const MODIFIER_TYPES = Object.freeze(["untyped", "status", "circumstance", "item"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v) => Number.isInteger(v) && v > 0;
const nonNegInt = (v) => Number.isInteger(v) && v >= 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function diceProblems(d, where) {
  if (!isObj(d) || !DICE_RE.test(String(d.formula)) || typeof d.type !== "string" || !d.type) return [`${where} must be { formula: dice, type }`];
  return [];
}

function damageProblems(d, i) {
  const where = `damage[${i}]`;
  if (!isObj(d)) return [`${where} must be an object`];
  const p = [];
  if (!APPLIES.includes(d.applies)) p.push(`${where}.applies must be one of ${APPLIES.join("/")}`);
  if (d.applies === "weapon" ? !SLUG_RE.test(String(d.weaponMatch)) : d.weaponMatch !== undefined) p.push(`${where}.weaponMatch is required for (and only for) a weapon`);
  if (d.bonus !== undefined && !posInt(d.bonus)) p.push(`${where}.bonus must be a positive integer`);
  if (d.damageType !== undefined && !(typeof d.damageType === "string" && d.damageType && d.bonus !== undefined)) p.push(`${where}.damageType needs a bonus`);
  if (d.agileHalved !== undefined && !(d.agileHalved === true && d.bonus !== undefined)) p.push(`${where}.agileHalved must be true and needs a bonus`);
  if (d.dice !== undefined) p.push(...diceProblems(d.dice, `${where}.dice`));
  if (d.persistent !== undefined) p.push(...diceProblems(d.persistent, `${where}.persistent`));
  if (d.bonus === undefined && d.dice === undefined && d.persistent === undefined) p.push(`${where} needs a bonus, dice or persistent damage`);
  return p;
}

function triggerProblems(t) {
  if (!isObj(t) || t.kind !== "ownDamageDealt") return ["a triggered entry needs trigger { kind: \"ownDamageDealt\", ... }"];
  const p = [];
  if (t.damageType !== undefined && !(typeof t.damageType === "string" && t.damageType)) p.push("trigger.damageType must be a damage type");
  if (t.requiresRollOption !== undefined && !SLUG_RE.test(String(t.requiresRollOption))) p.push("trigger.requiresRollOption must be a roll option slug");
  if (t.targetLiving !== undefined && t.targetLiving !== true) p.push("trigger.targetLiving must be true when present");
  if (t.damageType === undefined && t.requiresRollOption === undefined) p.push("trigger needs a damageType or a requiresRollOption");
  return p;
}

/** #2833: a requirement that reads the per-combat damage record (damage-taken-record.mjs): the creature "has taken damage" this
 * encounter (Fanatical Frenzy). No other field. */
export const DAMAGE_TAKEN = "damageTaken";

/** #2834: "The drunkard is drunk" (the Drunkard's Drunken Rage). The module tracks no drunk state: it holds unless the GM marked the
 * creature sober (the actor flag `sober`, see combat-leaves-3.mjs). No other field. */
export const DRUNK = "drunk";
/** #2834: the actor flag (under the module id) the GM sets to true to mark a creature sober. dispatcher-approved naming (#2834): the rules
 * text has no such mechanism, and the module tracks no drunk state; this is the only way a creature stops being "drunk". */
export const SOBER_FLAG = "sober";

function requirementValid(r) {
  if (!isObj(r)) return false;
  if (r.type === DRUNK) return Object.keys(r).length === 1;
  if (r.type === DAMAGE_TAKEN) return Object.keys(r).length === 1;
  if (r.type === BLEEDING_NEARBY) return BLEEDING_SENSES.includes(r.sense) && Object.keys(r).length === 2;
  return REQUIREMENT_TYPES.includes(r.type) && typeof r.slug === "string" && r.slug !== "" && r.sense === undefined;
}

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^[a-z0-9][a-z0-9-]*\|[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be <ability-slug>|<creature-slug>");
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be 0-3");
  if (typeof e.startsRage !== "boolean") p.push("startsRage must be a boolean");
  if (!Array.isArray(e.requirements) || !e.requirements.every(requirementValid)) p.push(`requirements must list ${REQUIREMENT_TYPES.join("/")} predicates with a condition slug, ${DAMAGE_TAKEN} alone, ${DRUNK} alone or ${BLEEDING_NEARBY} with a sense (${BLEEDING_SENSES.join("/")})`);
  const t = e.tempHp;
  if (!(t === null || nonNegInt(t) || (isObj(t) && t.formula === "level+con"))) p.push("tempHp must be a non-negative integer, { formula: \"level+con\" } or null");
  const ac = e.ac;
  if (!(ac === null || (isObj(ac) && (Number.isInteger(ac.delta) && ac.delta !== 0 || (ac.delta === undefined && posInt(ac.absolute))) && (ac.absolute === undefined || posInt(ac.absolute)) && (ac.type === undefined || MODIFIER_TYPES.includes(ac.type))))) p.push("ac must be null, { delta, absolute?, type? } or { absolute }");
  if (e.speedBonusFeet !== undefined && !posInt(e.speedBonusFeet)) p.push("speedBonusFeet must be a positive integer");
  if (e.damage !== undefined) {
    if (!Array.isArray(e.damage)) p.push("damage must be an array");
    else e.damage.forEach((d, i) => p.push(...damageProblems(d, i)));
  }
  if (e.absoluteStrikes !== undefined && !(Array.isArray(e.absoluteStrikes) && e.absoluteStrikes.every((s) => isObj(s) && SLUG_RE.test(String(s.weaponMatch)) && DICE_RE.test(String(s.formula))))) p.push("absoluteStrikes must list { weaponMatch, formula }");
  if (e.weakness !== undefined && !(Array.isArray(e.weakness) && e.weakness.every((w) => isObj(w) && typeof w.type === "string" && w.type && posInt(w.value)))) p.push("weakness must list { type, value }");
  if (e.modifiers !== undefined && !(Array.isArray(e.modifiers) && e.modifiers.every((m) => isObj(m) && typeof m.selector === "string" && m.selector && MODIFIER_TYPES.includes(m.type) && isNum(m.value) && m.value !== 0 && (m.predicate === undefined || (Array.isArray(m.predicate) && m.predicate.length > 0 && m.predicate.every((x) => typeof x === "string" && x !== "")))))) p.push("modifiers must list { selector, type, value } and an optional predicate (a non-empty list of strings)");
  if (e.grantsConditions !== undefined && !(Array.isArray(e.grantsConditions) && e.grantsConditions.length > 0 && e.grantsConditions.every((c) => GRANTED_CONDITIONS.includes(c)))) p.push(`grantsConditions must list ${GRANTED_CONDITIONS.join("/")}`);
  if (!CONCENTRATE_BANS.includes(e.concentrateBan)) p.push(`concentrateBan must be one of ${CONCENTRATE_BANS.join("/")}`);
  if (typeof e.noVoluntaryStop !== "boolean") p.push("noVoluntaryStop must be a boolean");
  if (!Array.isArray(e.endsWhen) || !e.endsWhen.every((c) => END_CONDITIONS.includes(c))) p.push(`endsWhen must list only ${END_CONDITIONS.join("/")}`);
  else if (!e.endsWhen.includes("duration")) p.push("endsWhen must include duration");
  if (!posInt(e.durationSeconds)) p.push("durationSeconds must be a positive integer");
  if (typeof e.fatiguedAfter !== "boolean") p.push("fatiguedAfter must be a boolean");
  // #2703: how long the Fatigued lasts, from the text; null = the text states no duration (it stays until removed).
  if (e.fatiguedAfter === true && !(e.fatiguedSeconds === null || posInt(e.fatiguedSeconds))) p.push("fatiguedSeconds must be null (no stated duration) or a positive integer when fatiguedAfter is true");
  else if (e.fatiguedAfter !== true && e.fatiguedSeconds !== undefined) p.push("fatiguedSeconds needs fatiguedAfter: true");
  // #2834: "can't gain temporary HP from this action for 1 minute" once the rage ends (the Drunkard): seconds of lockout.
  if (e.tempHpLockoutSeconds !== undefined && !posInt(e.tempHpLockoutSeconds)) p.push("tempHpLockoutSeconds must be a positive integer");
  if (!(e.cooldown === null || COOLDOWN_RE.test(String(e.cooldown)))) p.push("cooldown must be null, a round count or <dice>*<n>");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  // #1669: a triggered frenzy is offered only through the reaction framework (never as a self action), on `trigger`.
  if (e.triggered !== undefined && e.triggered !== true) p.push("triggered must be true when present");
  if (e.triggered === true) p.push(...triggerProblems(e.trigger));
  else if (e.trigger !== undefined) p.push("trigger needs triggered: true");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a
 * problem; the rest still load. Mirrors data/schema/npc-rage-abilities.schema.json. */
export function validateRageTable(raw) {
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
export async function loadRageTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-rage-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateRageTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1668: skipping rage ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1668: rage table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadRageTable` has resolved. */
export function getRageTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setRageTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry whose name and description hash match `item`, or null. */
export function rageEntryFor(item, table = getRageTable()) {
  if (!item?.name || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

const levelOf = (actor) => actor?.level ?? actor?.system?.details?.level?.value ?? 0;
const conModOf = (actor) => actor?.system?.abilities?.con?.mod ?? actor?.abilities?.con?.mod ?? 0;

/** #2834: whether `actor` carries a live (not expired) lockout effect: an effect in `actor.itemTypes.effect` (an Array) with the lockout flag. */
export function tempHpLockedOut(actor) {
  return Array.from(actor?.itemTypes?.effect ?? []).some((e) => e?.flags?.[MODULE_ID]?.[RAGE_TEMP_LOCKOUT_FLAG] && e.isExpired !== true);
}

/** The temp HP the entry grants `actor`: its number, "level plus Constitution modifier", or 0. */
export function grantedTempHp(entry, actor) {
  if (entry?.tempHpLockoutSeconds && tempHpLockedOut(actor)) return 0; // #2834: inside the lockout minute the rage gives no temp HP
  const t = entry?.tempHp;
  if (t && typeof t === "object") return Math.max(0, levelOf(actor) + conModOf(actor));
  return Number.isFinite(t) && t > 0 ? t : 0;
}

/** Temporary HP does not stack: the larger of the current value and the grant. `grantedTo` is the grant
 * when it raised the value and 0 when it did not; the marker records it for the exit. */
export function applyTempHp(current, grant) {
  const cur = Number.isFinite(current) ? current : 0;
  return grant > cur ? { next: grant, grantedTo: grant } : { next: cur, grantedTo: 0 };
}

/** The temp HP after the rage ends: 0 when the rage granted some and what is left is at most that (spent
 * down or untouched), else unchanged (a larger value came from somewhere else). */
export function tempHpAfterRage(current, record) {
  const cur = Number.isFinite(current) ? current : 0;
  return record?.grantedTo > 0 && cur <= record.grantedTo ? 0 : cur;
}

/** The first end condition (in the order listed in END_CONDITIONS) the entry lists that holds, else null.
 * `record.startedAt` and `now` are world seconds. An unreadable perception (`null`) never ends a rage. */
export function rageEnds({ entry, record, now, enemiesPerceived, unconscious, combatEnded }) {
  const listed = (c) => entry?.endsWhen?.includes(c);
  if (listed("duration") && Number.isFinite(now) && Number.isFinite(record?.startedAt) && now - record.startedAt >= entry.durationSeconds) return "duration";
  if (listed("noPerceivedEnemies") && enemiesPerceived === false) return "noPerceivedEnemies";
  if (listed("unconscious") && unconscious === true) return "unconscious";
  if (listed("combatEnd") && combatEnded === true) return "combatEnd";
  return null;
}

const traitsOf = (item) => item?.system?.traits?.value;
const isSeek = (item) => String(item?.slug ?? item?.name ?? "").toLowerCase() === "seek";

/** Whether a rage with this entry forbids `item`: a concentrate-trait action (or a spell cast; pass
 * `{ cast: true }` for a cast candidate whose spell lacks the trait) unless the entry keeps it. A missing
 * trait list keeps the item. */
export function concentrateBanDrops(entry, item, { cast = false } = {}) {
  const allows = BAN_ALLOWS[entry?.concentrateBan];
  if (!allows || !item) return false;
  const traits = traitsOf(item);
  const spell = cast || item.type === "spell";
  if (!Array.isArray(traits) && !spell) return false;
  const concentrate = spell || traits.includes("concentrate");
  if (!concentrate) return false;
  if (allows.includes("seek") && isSeek(item)) return false;
  if (allows.includes("cast") && spell) return false;
  if (allows.includes("rage") && Array.isArray(traits) && traits.includes("rage")) return false;
  return true;
}

/** Whether the creature may end this rage itself (a Dismiss entry): not when it "can't voluntarily stop". */
export function rageDismissible(entry) {
  return entry?.noVoluntaryStop === false;
}

const tag = (rule) => ({ ...rule, slug: RAGE_MARKER_SLUG });

function damageRules(d) {
  const selector = d.applies === "melee" ? "melee-strike-damage" : d.applies === "weapon" ? `${d.weaponMatch}-damage` : "strike-damage";
  const out = [];
  // The item's own `self:effect:rage` predicate part is left out: this effect's slug is RAGE_MARKER_SLUG, so pf2e's roll option is
  // `self:effect:module-rage` and it would never match; the effect lives only while raging, which that part tested.
  const predicate = d.applies === "nonRanged" ? { predicate: [{ not: "ranged" }] } : {};
  if (d.bonus !== undefined) out.push(tag({ key: "FlatModifier", selector, type: "untyped", value: d.bonus, ...predicate, ...(d.damageType ? { damageType: d.damageType } : {}) }));
  if (d.agileHalved) out.push(tag({ key: "AdjustModifier", selector, mode: "multiply", predicate: ["item:trait:agile"], priority: 95, value: 0.5 }));
  if (d.dice) {
    const [, n, die] = /^(\d+)(d\d+)/.exec(d.dice.formula);
    out.push(tag({ key: "DamageDice", selector, diceNumber: Number(n), dieSize: die, damageType: d.dice.type }));
  }
  if (d.persistent) {
    const [, n, die] = /^(\d+)(d\d+)/.exec(d.persistent.formula);
    out.push(tag({ key: "DamageDice", selector, diceNumber: Number(n), dieSize: die, damageType: d.persistent.type, category: "persistent" }));
  }
  return out;
}

/** The marker effect's rule elements for `entry`: AC, Speed, damage, weakness and the entry's other
 * modifiers. No predicate: the marker is its own effect, so its rules are active exactly while it lives.
 * Temp HP is written by the executor, not a rule. A fresh array each call. */
export function rageMarkerRules(entry) {
  const rules = [];
  const ac = entry?.ac;
  // The text's own AC (`absolute`) is what the delta works out to against the creature's base AC (a test checks
  // that against the real actor); the delta is what the rule applies, so an elite or weak creature stays right.
  if (ac?.delta !== undefined) rules.push(tag({ key: "FlatModifier", selector: "ac", type: ac.type ?? "untyped", value: ac.delta }));
  else if (ac?.absolute !== undefined) rules.push(tag({ key: "ActiveEffectLike", mode: "override", path: "system.attributes.ac.value", value: ac.absolute }));
  if (entry?.speedBonusFeet) rules.push(tag({ key: "FlatModifier", selector: "land-speed", type: "status", value: entry.speedBonusFeet }));
  for (const d of entry?.damage ?? []) rules.push(...damageRules(d));
  for (const w of entry?.weakness ?? []) rules.push(tag({ key: "Weakness", type: w.type, value: w.value }));
  for (const m of entry?.modifiers ?? []) rules.push(tag({ key: "FlatModifier", selector: m.selector, type: m.type, value: m.value, ...(m.predicate ? { predicate: [...m.predicate] } : {}) }));
  // #2260: a condition the rage puts on the creature (Scent of Blood: Off-Guard), in memory so it leaves with the marker.
  for (const slug of entry?.grantsConditions ?? []) rules.push(tag({ key: "GrantItem", uuid: conditionItemUuid(slug), inMemoryOnly: true }));
  return rules;
}

/** Every ability name of this family. The audit treats a row with one of these names as accounted for only
 * when it matches a table entry or is listed in LEFT_OUT_RAGE: a new text of an old name fails the audit test. */
export const RAGE_ABILITY_NAMES = Object.freeze([
  "Rage", "Tainted Rage", "Celestial Rage", "Armag's Rage", "Badger Rage", "Ruinous Rage", "Tempest Rage",
  "Divine Frenzy", "Renewed Vigor", "Drunken Rage", "Fanatical Frenzy", "Scent of Blood",
]);

/** Rows of this family reviewed and left out (owned by #1586): each needs a requirement the self-ability
 * grammar cannot evaluate, so offering it would have the AI rage when it should not. Pinned by hash. */
export const LEFT_OUT_RAGE = Object.freeze([]); // #2834: the Drunkard's Drunken Rage is modeled now (the last row that was left out)

/** The `parseSelfAbility` descriptor for an entry: family `rage`; the executor (npc-rage-execute.mjs) reads
 * everything else from the entry by `entryKey`. */
export function descriptorFromRageEntry(entry) {
  return {
    family: "rage",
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

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
const BAN_WORDS = Object.freeze({
  all: "can't use concentrate actions",
  exceptSeek: "can't use concentrate actions except Seek",
  exceptRage: "can't use concentrate actions except rage actions",
  exceptSeekAndRage: "can't use concentrate actions except Seek and rage actions",
  exceptSeekAndCast: "can't use concentrate actions except Seek and Casting a Spell",
  exceptSeekRageAndCast: "can't use concentrate actions except Seek, rage actions and Casting a Spell",
});
/** The ban in words ("can't use concentrate actions except Seek"), or null for an entry with none. */
export function describeBan(entry) {
  return BAN_WORDS[entry?.concentrateBan] ?? null;
}
const ENDS_WORDS = Object.freeze({ noPerceivedEnemies: "no enemy is perceivable", unconscious: "it falls unconscious" });

/** The deterministic one-line description of an entry the reasoning model sees (it never reads the ability's
 * prose): what the rage gives and costs, its restrictions, how it ends and what follows. `actor` supplies the
 * level and Constitution of a formula temp HP. */
export function describeRage(entry, actor = null) {
  if (!entry.startsRage) return `gains ${actor ? grantedTempHp(entry, actor) : entry.tempHp} temporary HP (not raging; temporary HP does not stack)`;
  const gains = [];
  const temp = actor ? grantedTempHp(entry, actor) : typeof entry.tempHp === "number" ? entry.tempHp : null;
  if (temp) gains.push(`${temp} temporary HP`);
  else if (entry.tempHp && !actor) gains.push("temporary HP equal to level plus Constitution modifier");
  if (entry.ac?.delta !== undefined) gains.push(`${signed(entry.ac.delta)} AC`);
  else if (entry.ac?.absolute !== undefined) gains.push(`AC ${entry.ac.absolute}`);
  if (entry.speedBonusFeet) gains.push(`+${entry.speedBonusFeet} ft Speed`);
  for (const d of entry.damage ?? []) {
    const what = d.applies === "melee" ? "melee" : d.applies === "nonRanged" ? "non-ranged" : d.applies === "weapon" ? d.weaponMatch : "Strike";
    const parts = [d.bonus !== undefined ? `${d.bonus}${d.damageType ? ` ${d.damageType}` : ""}` : null, d.dice ? `${d.dice.formula} ${d.dice.type}` : null, d.persistent ? `${d.persistent.formula} persistent ${d.persistent.type}` : null].filter(Boolean);
    gains.push(`+${parts.join(" and +")} damage with ${what} attacks`);
  }
  for (const w of entry.weakness ?? []) gains.push(`weakness ${w.type} ${w.value}`);
  for (const m of entry.modifiers ?? []) gains.push(`${signed(m.value)} ${m.selector}${m.predicate?.includes("item:category:unarmed") ? " (unarmed Strikes only)" : ""}`);
  for (const slug of entry.grantsConditions ?? []) gains.push(`becomes ${slug.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join("-")}`);
  const ends = ["after 1 minute", ...entry.endsWhen.filter((c) => ENDS_WORDS[c]).map((c) => `when ${ENDS_WORDS[c]}`)];
  const after = [entry.fatiguedAfter ? "then it is Fatigued" : null, entry.cooldown ? "can't rage again for a while" : null, entry.tempHpLockoutSeconds ? `then no temporary HP from it for ${entry.tempHpLockoutSeconds / 60} minute${entry.tempHpLockoutSeconds === 60 ? "" : "s"}` : null].filter(Boolean);
  const bits = [
    `starts a rage: ${gains.join(", ")}`,
    describeBan(entry),
    entry.noVoluntaryStop ? "can't stop raging by choice" : null,
    `ends ${ends.join(", ")}`,
    soberNote(entry),
    ...after,
  ].filter(Boolean);
  return bits.join("; ");
}

/** #2834: the note a rage that ends when "the drunkard sobers up" carries (the module does not track sobering), or null. */
export function soberNote(entry) {
  return entry?.requirements?.some((r) => r?.type === DRUNK) ? "it ends if the drunkard sobers up: the GM ends the rage by hand" : null;
}

const FRENZY_LIMBS = Object.freeze({ "melee-strike": "melee Strikes" });
const limbWord = (slug) => FRENZY_LIMBS[slug] ?? (slug.endsWith("s") ? slug : `${slug}s`);

/** #1669: the one-line summary of a triggered frenzy, built only from the entry's own fields: its benefits (attack
 * and damage bonuses with the named attacks, temporary HP, the duration) and its costs (AC, can't stop, Fatigued
 * after). The Bunyip's mentions neither stop nor Fatigued because its entry has neither. */
export function describeFrenzy(entry) {
  const parts = [];
  const mods = (entry.modifiers ?? []).map((m) => {
    const [, who, kind] = /^(.+?)-(?:strike-)?(attack|damage)(?:-roll)?$/.exec(m.selector) ?? [];
    return who ? { who: m.selector.startsWith("melee-strike") ? "melee-strike" : who, kind, value: m.value } : null;
  }).filter(Boolean);
  const bonuses = [];
  for (const kind of ["attack", "damage"]) {
    const ofKind = mods.filter((m) => m.kind === kind);
    for (const value of [...new Set(ofKind.map((m) => m.value))]) bonuses.push({ kind, value, who: ofKind.filter((m) => m.value === value).map((m) => limbWord(m.who)) });
  }
  const whoKey = (b) => b.who.join("|");
  const merged = [];
  for (const b of bonuses) {
    const same = merged.find((m) => whoKey(m) === whoKey(b));
    if (same) same.bonuses.push(`${signed(b.value)} ${b.kind}`);
    else merged.push({ who: b.who, bonuses: [`${signed(b.value)} ${b.kind}`] });
  }
  for (const m of merged) parts.push(`${m.bonuses.join(" and ")} with ${m.who.length > 1 ? `${m.who.slice(0, -1).join(", ")} and ${m.who.at(-1)}` : m.who[0]}`);
  if (entry.tempHp) parts.push(`${entry.tempHp} temporary HP`);
  const minutes = entry.durationSeconds / 60;
  const gain = `${parts.join(", ")} for ${Number.isInteger(minutes) ? `${minutes} minute${minutes === 1 ? "" : "s"}` : `${entry.durationSeconds} seconds`}`;
  const costs = [
    entry.ac?.delta !== undefined ? `${signed(entry.ac.delta)} AC` : null,
    entry.noVoluntaryStop ? "you cannot stop it" : null,
    entry.fatiguedAfter ? "you are Fatigued after" : null,
  ].filter(Boolean);
  const costText = costs.length > 1 ? `${costs.slice(0, -1).join(", ")}, and ${costs.at(-1)}` : costs[0];
  return `${entry.name}: ${gain}${costText ? `; costs ${costText}` : ""}`;
}

/** #2260: the range in feet of the actor's own `sense` (an Array of `{ type | slug, range }` or a Collection-like with
 * values(), as lifesenseRangeFeet reads it), or null when it has none or no usable range (missing, non-numeric, 0 or less). */
export function senseRangeFeet(actor, sense) {
  const senses = actor?.system?.perception?.senses;
  const list = Array.isArray(senses) ? senses : Array.from(senses?.values?.() ?? []);
  const found = list.find((s) => (s?.type ?? s?.slug) === sense);
  if (!found) return null;
  const range = Number(found.range);
  return Number.isFinite(range) && range > 0 ? range : null;
}

/** Whether `actor` is taking bleed damage: a persistent-damage condition whose `system.persistent.damageType` is bleed
 * (the read the drain table's `bleeding` rule uses; `actor.conditions` is an Array or a Collection-like). A rule-element
 * effect named Bleed is not a PF2e bleed condition and does not count. */
export function takingBleedDamage(actor) {
  return troopConditions(actor).some((k) => k?.slug === "persistent-damage" && k.system?.persistent?.damageType === "bleed");
}

/** #2260: the nearest creature taking bleed damage within `actor`'s own range of `sense`, or null (pure). `creatures` are
 * `{ id, name, actor, isDefeated, distanceFeet }`: any creature on the scene counts, the actor itself and its allies
 * included; a defeated one and one with an unknown distance do not. No line of effect is read (scent needs none). A
 * missing, non-numeric or non-positive range finds nothing. Ties on distance go to the lower id. */
export function bleedingCreatureWithinSense(actor, creatures, { sense } = {}) {
  const range = senseRangeFeet(actor, sense);
  if (range === null) return null;
  const hits = Array.from(creatures ?? []).filter((c) => c?.actor && c.isDefeated !== true && Number.isFinite(c.distanceFeet) && c.distanceFeet <= range && takingBleedDamage(c.actor));
  hits.sort((a, b) => a.distanceFeet - b.distanceFeet || String(a.id).localeCompare(String(b.id)));
  return hits[0] ?? null;
}

/** #2260: `bleedingCreatureWithinSense` over a combat's combatants (token footprints measured edge to edge by the
 * injected `distanceFeet(tokenA, tokenB, gridSize, gridDistanceFt)`; the actor's own combatant is at distance 0). */
export function bleedingNearbyInCombat(combat, combatantId, actor, sense, distanceFeet) {
  const all = Array.from(combat?.combatants ?? []);
  const self = all.find((c) => c.id === combatantId);
  if (!self) return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const creatures = all.map((c) => ({
    id: c.id, name: c.name ?? c.actor?.name, actor: c.actor, isDefeated: c.isDefeated === true,
    distanceFeet: c === self ? 0 : c.token && self.token ? distanceFeet(self.token, c.token, gridSize, gridDistanceFt) : undefined,
  }));
  return bleedingCreatureWithinSense(actor, creatures, { sense });
}
