/**
 * #1700: the spell weapon riders and Volcanic Purge of the AI NPCs. Breach the Pit / Outer Rifts / Abyss,
 * Brimstone Blessing and Demon-Touched Weapon are offered after a non-cantrip cast (the creature event log's
 * `lastActionWas { kind: "cast", nonCantrip: true }`); Divine Weapon fires on `ownSpellCast`; Volcanic Purge
 * sets a pending entry the creature's next breath consumes. The reviewed table
 * data/npc-spell-weapon-riders.json pins each item to its text by `descriptionHash`; a changed text disables
 * only that entry. This module is pure: the table, its validator, the seeded Breach roll and the effect
 * sources. dungeon-combat.mjs offers and applies the entries.
 */
import { descriptionHash, LINKED_EFFECT_UUID_RE } from "./npc-prose-table.mjs";
import { predicateProblems } from "./creature-events.mjs";
import { splitmix32, seedFromString } from "./prng.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const RIDER_FAMILIES = Object.freeze(["breach", "linkedEffect", "divineWeapon", "volcanicPurge"]);
/** Items deliberately never offered, with why (the audit reads this list). */
export const LEFT_OUT = Object.freeze([
  { name: "Shackling Cold", reason: "its text does not define who is 'affected' by a spell, and its two texts differ in duration (one has none)" },
  { name: "Necrotic Infusion", reason: "an ally effect granted when Harm restores Hit Points to one undead creature, with no spell-target hook in the module" },
  { name: "Divine Weapon", reason: "Sister Maeri's text is a Reaction (it spends her reaction, and the own-event surface only fires free actions); Eteleon's is a character feat handled by #1343" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;

/**
 * Breach's d20, rolled once from the module's seeded dice (`seedFromString` of the combat, round, combatant
 * and ability key), so a turn always rolls the same value, and mapped through the entry's own table.
 */
export function rollBreachType(entry, { combatId, round, combatantId }) {
  const rand = splitmix32(seedFromString(`${combatId}|${round}|${combatantId}|${entry.key}`));
  const roll = Math.floor(rand() * 20) + 1;
  const row = entry.table.find((r) => roll >= r.from && roll <= r.to);
  return { roll, type: row?.type ?? null };
}

/** The effect Breach puts on its creature: one 2d6 damage-dice rule of the rolled type until the turn's end. */
export function breachEffectSource(entry, roll, type) {
  return {
    name: `Effect: ${entry.name}`,
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      description: { value: `<p>Until the end of the turn the weapon deals an extra 2d6 ${type} damage (d20 roll ${roll}).</p>` },
      duration: { unit: "rounds", value: 0, expiry: "turn-end", sustained: false },
      level: { value: 1 },
      rules: [{ key: "DamageDice", selector: "strike-damage", diceNumber: 2, dieSize: "d6", damageType: type }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { weaponRider: { entryKey: entry.key, roll, type } } },
  };
}

/** A copy of `effectData` (plain data) with `extraRules` added; the same object when there are none. */
export function mergeExtraRules(effectData, extraRules) {
  if (!Array.isArray(extraRules) || !extraRules.length) return effectData;
  const copy = JSON.parse(JSON.stringify(effectData));
  copy.system = { ...(copy.system ?? {}), rules: [...(copy.system?.rules ?? []), ...extraRules] };
  return copy;
}

// --- the reviewed table -------------------------------------------------------------------------------------

/** The problems with a Breach table: rows must cover each d20 value 1..20 exactly once. */
function tableProblems(table) {
  if (!Array.isArray(table) || !table.length) return ["table must be a non-empty list of { from, to, type } rows"];
  const p = [];
  const seen = new Map();
  for (const [i, r] of table.entries()) {
    if (!isObj(r) || !Number.isInteger(r.from) || !Number.isInteger(r.to) || !isStr(r.type) || r.from > r.to || r.from < 1 || r.to > 20) {
      p.push(`table[${i}] must be { from, to, type } within 1-20`);
      continue;
    }
    for (let n = r.from; n <= r.to; n += 1) seen.set(n, (seen.get(n) ?? 0) + 1);
  }
  for (let n = 1; n <= 20; n += 1) {
    if (!seen.has(n)) p.push(`table does not cover d20 value ${n}`);
    else if (seen.get(n) > 1) p.push(`table covers d20 value ${n} more than once`);
  }
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  const allowed = ["key", "name", "descriptionHash", "family", "cost", "requirements", "frequency", "table", "effectUuid", "extraRules", "requiresStrike", "divineSlotOnly", "purge", "reviewer", "fixture"];
  for (const k of Object.keys(e)) if (!allowed.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^weapon-rider\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be weapon-rider|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!RIDER_FAMILIES.includes(e.family)) p.push(`family must be one of ${RIDER_FAMILIES.join("/")}`);
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  if (!Array.isArray(e.requirements)) p.push("requirements must be a list of predicates");
  else e.requirements.forEach((r, i) => p.push(...predicateProblems(r).map((m) => `requirements[${i}]: ${m}`)));
  if (e.frequency !== undefined && e.frequency !== "item") p.push(`frequency must be "item" (the item's own frequency)`);
  if (e.family === "breach") p.push(...tableProblems(e.table));
  else if (e.table !== undefined) p.push("table is for breach entries");
  if (e.family === "linkedEffect" || e.family === "divineWeapon") {
    if (!(typeof e.effectUuid === "string" && LINKED_EFFECT_UUID_RE.test(e.effectUuid))) p.push("effectUuid must be a bestiary-effects item UUID");
  } else if (e.effectUuid !== undefined) p.push("effectUuid is for linkedEffect and divineWeapon entries");
  if (e.extraRules !== undefined && !(Array.isArray(e.extraRules) && e.extraRules.length && e.extraRules.every((r) => isObj(r) && isStr(r.key)))) p.push("extraRules must be a non-empty list of rule elements");
  if (e.requiresStrike !== undefined && !isStr(e.requiresStrike)) p.push("requiresStrike must be a Strike item slug");
  if (e.divineSlotOnly !== undefined && (e.divineSlotOnly !== true || e.family !== "divineWeapon")) p.push("divineSlotOnly is true, for divineWeapon entries");
  if (e.family === "volcanicPurge") {
    const u = e.purge;
    if (!isObj(u)) p.push("purge required");
    else {
      for (const k of Object.keys(u)) if (!["breathSlug", "persistentFormula", "persistentType", "effectUuid"].includes(k)) p.push(`purge: unknown field ${JSON.stringify(k)}`);
      if (!/^[a-z0-9-]+$/.test(String(u.breathSlug))) p.push("purge: breathSlug must be a slug");
      if (!/^\d+d\d+$/.test(String(u.persistentFormula))) p.push("purge: persistentFormula must be NdM");
      if (!isStr(u.persistentType)) p.push("purge: persistentType required");
      if (!(typeof u.effectUuid === "string" && LINKED_EFFECT_UUID_RE.test(u.effectUuid))) p.push("purge: effectUuid must be a bestiary-effects item UUID");
    }
  } else if (e.purge !== undefined) p.push("purge is for volcanicPurge entries");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateRiderTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no rider is offered); failures are not cached. */
export async function loadRiderTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-spell-weapon-riders.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateRiderTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1700: skipping weapon-rider table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1700: weapon-rider table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadRiderTable` has resolved. */
export function getRiderTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setRiderTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function matchRiderEntry(entries, item) {
  if (!item || !Array.isArray(entries) || !entries.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The Breach table as prose for the model: "d20: 1-4 cold, 5-12 fire, ...". */
export const describeBreachTable = (table) => table.map((r) => `${r.from === r.to ? r.from : `${r.from}-${r.to}`} ${r.type}`).join(", ");

/** The `weaponRider` flag an effect made for `entry` carries (`rolled` is Breach's `{ roll, type }`). */
export const riderEffectFlag = (entry, rolled = null) => ({ entryKey: entry.key, ...(rolled ? { roll: rolled.roll, type: rolled.type } : {}) });

/** Whether `actor` already carries the effect of the rider entry `entryKey` (one use at a time). */
export function hasRiderEffect(actor, entryKey) {
  return (actor?.itemTypes?.effect ?? []).some((e) => e?.flags?.[MODULE_ID]?.weaponRider?.entryKey === entryKey);
}

/**
 * Divine Weapon's table entry for `item` when the cast that just finished (`ctx.divineSlot`) lets it fire: the
 * entry matches by name and hash, the spell used a divine slot, it is the creature's own turn, its once-per-turn
 * frequency is not spent and its effect is not already on the creature. Otherwise null.
 */
export function divineWeaponEntryFor(item, ctx, { table = [], ownTurn = false, actor = null } = {}) {
  const entry = matchRiderEntry(table, item);
  if (!entry || entry.family !== "divineWeapon") return null;
  if (entry.divineSlotOnly && ctx?.divineSlot !== true) return null;
  if (!ownTurn) return null;
  const uses = item.system?.frequency?.value;
  if (entry.frequency === "item" && typeof uses === "number" && uses <= 0) return null;
  if (hasRiderEffect(actor, entry.key)) return null;
  return entry;
}
