/**
 * #2846: reviewed non-basic area saves whose damage and conditions differ by degree. The first (and so far only) entry is Zogototaru's Thrash
 * (pf2e 8.7.2, Sky King's Tomb, level 17, 1 action, earth and fire): a 30-foot cone, a Reflex DC 29 save that is not basic ("Critical Success: No
 * effect. Success: 4d6 fire. Failure: 4d6 fire and 4d6 bludgeoning, Clumsy 1 for 1 round. Critical Failure: 6d6 fire and 6d6 bludgeoning, knocked
 * Prone"). Neither save family takes such a text (parseSaveAbility refuses any @Damage, the breath family needs a basic save), so each is a reviewed
 * entry of data/npc-area-degree-abilities.json pinned to its item text by `descriptionHash`; a changed text disables it.
 *
 * This file is the pure part: the table's validator, loader and matcher, the per-degree outcome, and the offer (`areaDegreeEntries`). The
 * execution is npc-area-degree-execute.mjs. #2388: neither file imports the combat core; `core` (dungeon-combat.mjs AREA_DEGREE_CORE) supplies
 * combatantTargets(combat, combatant), combatantAllies(combat, combatant), computeConePlacements(combat, token, opponents, distanceFeet, allies),
 * actionItemSlug(item) and featGatingTraits(item).
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const AREA_DEGREE_FAMILY = "areaDegree";
export const DEGREES = Object.freeze(["criticalSuccess", "success", "failure", "criticalFailure"]);
const SAVES = ["fortitude", "reflex", "will"];
const AREA_TYPES = ["cone"];
const DAMAGE_RE = /^\d+d\d+(?:\+\d+)?$/;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function degreeProblems(name, spec) {
  const where = `degrees.${name}`;
  const p = [];
  if (!isObj(spec)) return [`${where} must be an object`];
  noExtra(spec, ["damage", "conditions"], where, p);
  if (name === "criticalSuccess") {
    if (spec.damage !== undefined || spec.conditions !== undefined) p.push(`${where}: a critical success has no effect (the text), so no damage or conditions`);
    return p;
  }
  if (spec.damage !== undefined) {
    if (!Array.isArray(spec.damage) || !spec.damage.length) p.push(`${where}.damage must be a non-empty list`);
    else spec.damage.forEach((d, i) => {
      if (!isObj(d)) return p.push(`${where}.damage[${i}] must be an object`);
      noExtra(d, ["formula", "type"], `${where}.damage[${i}]`, p);
      if (!DAMAGE_RE.test(String(d.formula))) p.push(`${where}.damage[${i}].formula must be dice like 4d6`);
      if (!isStr(d.type)) p.push(`${where}.damage[${i}].type required`);
    });
  }
  if (spec.conditions !== undefined) {
    if (!Array.isArray(spec.conditions) || !spec.conditions.length) p.push(`${where}.conditions must be a non-empty list`);
    else spec.conditions.forEach((c, i) => {
      if (!isObj(c)) return p.push(`${where}.conditions[${i}] must be an object`);
      noExtra(c, ["slug", "value", "durationSeconds"], `${where}.conditions[${i}]`, p);
      if (!isStr(c.slug)) p.push(`${where}.conditions[${i}].slug required`);
      if (c.value !== null && !posInt(c.value)) p.push(`${where}.conditions[${i}].value must be a positive integer or null`);
      if (c.durationSeconds !== null && !posInt(c.durationSeconds)) p.push(`${where}.conditions[${i}].durationSeconds must be a positive integer or null`);
    });
  }
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "shape", "save", "dc", "degrees", "specialNote", "reviewer", "fixture"], "entry", p);
  if (!/^area-degree\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be area-degree|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer 1-3");
  if (!isObj(e.shape) || !AREA_TYPES.includes(e.shape.areaType) || !posInt(e.shape.distanceFeet)) p.push(`shape must be { areaType: ${AREA_TYPES.join("/")}, distanceFeet }`);
  else noExtra(e.shape, ["areaType", "distanceFeet"], "shape", p);
  if (!SAVES.includes(e.save)) p.push(`save must be one of ${SAVES.join("/")} (the save is never basic here)`);
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  if (!isObj(e.degrees) || !DEGREES.every((d) => d in e.degrees)) p.push(`degrees must hold ${DEGREES.join(", ")}`);
  else {
    noExtra(e.degrees, DEGREES, "degrees", p);
    for (const d of DEGREES) p.push(...degreeProblems(d, e.degrees[d]));
  }
  if (e.specialNote !== undefined && !isStr(e.specialNote)) p.push("specialNote must be a non-empty string");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-area-degree-abilities.schema.json. */
export function validateAreaDegreeTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadAreaDegreeTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-area-degree-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAreaDegreeTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2846: skipping area-degree table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2846: area-degree table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadAreaDegreeTable` has resolved. */
export function getAreaDegreeTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setAreaDegreeTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function areaDegreeEntryFor(item, table = getAreaDegreeTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** What `degree` of the save does: `{ damage: [{ formula, type }], conditions: [{ slug, value, durationSeconds }] }` (copies; empty lists for none).
 * An unknown degree throws: a wrong degree must never read as "no effect". */
export function areaDegreeOutcome(entry, degree) {
  if (!DEGREES.includes(degree)) throw new Error(`unknown degree of success: ${degree}`);
  const spec = entry.degrees[degree];
  return { damage: (spec.damage ?? []).map((d) => ({ ...d })), conditions: (spec.conditions ?? []).map((c) => ({ ...c })) };
}
