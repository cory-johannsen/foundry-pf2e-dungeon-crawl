/**
 * #2790: Strike riders that depend on the target's condition (the Anophilex's Drain Blood, Ileosa's Shell's Blood Feast: a jaws / fangs
 * Strike against a creature taking persistent bleed damage). The AI is a language model choosing from candidate summaries, so a matching
 * Strike candidate gets the row's note appended to its summary and `preferred: true` (agent-candidates.mjs `buildStrikeCandidates`).
 * The reviewed table `data/strike-target-riders.json` pins each row by the ability's name and `descriptionHash`; pure, no Foundry imports
 * except the fetch in `loadStrikeRiderTable`. The one shipped predicate is `target.persistentDamage` (a damage type the target is taking
 * as persistent damage); the validator rejects any other predicate key and any value outside `PERSISTENT_TYPES`.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { troopConditions } from "./troop-segments.mjs"; // #3480

const MODULE_ID = "pf2e-dungeon-crawl";
const PERSISTENT_TYPES = Object.freeze(["bleed"]);
const SLUG = /^[a-z][a-z0-9-]*$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  const known = ["key", "name", "descriptionHash", "heldBy", "strike", "target", "note", "preferred", "reviewer", "fixture"];
  for (const k of Object.keys(e)) if (!known.includes(k)) p.push(`unknown key ${k}`);
  if (!/^strike-rider\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be strike-rider|<slug>");
  if (!isStr(e.name)) p.push("name is required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every(isStr)) p.push("heldBy must be a non-empty array of creature names");
  if (!isObj(e.strike) || Object.keys(e.strike).some((k) => k !== "limb") || !SLUG.test(String(e.strike.limb))) p.push("strike must be { limb: <slug> }");
  if (!isObj(e.target)) p.push("target must be an object");
  else {
    for (const k of Object.keys(e.target)) if (k !== "persistentDamage") p.push(`unknown target predicate ${k}`);
    if (!PERSISTENT_TYPES.includes(e.target.persistentDamage)) p.push(`target.persistentDamage must be one of ${PERSISTENT_TYPES.join(", ")}`);
  }
  if (!isStr(e.note)) p.push("note is required");
  if (typeof e.preferred !== "boolean") p.push("preferred must be a boolean");
  if (!isStr(e.reviewer)) p.push("reviewer is required");
  if (!isObj(e.fixture) || e.fixture.name !== e.name || e.fixture.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateStrikeRiderTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    keys.add(e.key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadStrikeRiderTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/strike-target-riders.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateStrikeRiderTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2790: skipping strike-rider table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2790: strike-rider table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadStrikeRiderTable` has resolved. */
export function getStrikeRiderTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setStrikeRiderTable(entries) {
  TABLE_CACHE = entries;
}

const iterable = (v) => v && typeof v[Symbol.iterator] === "function";

/**
 * The rows that apply to `actor`: the actor is named in `heldBy` and holds an item with the row's name whose description still hashes to
 * the row's `descriptionHash` (a changed text disables the row). `actor.items` may be an Array, a Set or a Foundry Collection. Never throws.
 */
export function riderFor(actor, table = getStrikeRiderTable()) {
  if (!actor || !iterable(actor.items) || !Array.isArray(table)) return [];
  const names = [actor.name, actor._source?.name].filter(Boolean);
  const rows = table.filter((r) => r.heldBy.some((n) => names.includes(n)));
  if (!rows.length) return [];
  const items = [...actor.items];
  return rows.filter((r) => items.some((i) => i?.name === r.name && descriptionHash(i?.system?.description?.value) === r.descriptionHash));
}

/** The note a matching row appends to a Strike's summary. */
export function riderNote(row) {
  return row.note;
}

/**
 * What the Strike-rider rows read about a target: `{ persistent: [damage types] }` from its `persistent-damage` condition items
 * (`actor.conditions`, an iterable of ConditionPF2e: `.slug`, `.system.persistent.damageType`; the same data `hasPersistentDamage` in
 * drain-blood-rider.mjs reads for the executor), or null when there are none (so the opponent view gains no key).
 */
export function conditionFactsOf(actor) {
  const list = troopConditions(actor);
  const persistent = [];
  for (const c of list) {
    if ((c?.slug ?? c?.system?.slug) !== "persistent-damage") continue;
    const type = c.system?.persistent?.damageType;
    if (typeof type === "string" && !persistent.includes(type)) persistent.push(type);
  }
  return persistent.length ? { persistent } : null;
}

/** Whether `row` applies to this action against this opponent view. */
export function riderMatches(row, action, opponent) {
  if (row.strike.limb !== action.slug) return false;
  return opponent?.conditionFacts?.persistent?.includes(row.target.persistentDamage) === true;
}
