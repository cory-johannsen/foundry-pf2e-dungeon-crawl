/**
 * #2229: the reviewed table of the Giant Ant Army's Grasping Mandibles and Overwhelm (data/npc-army-grab-abilities.json,
 * schema in data/schema/). The compendium texts are prose, so each entry is reviewed by hand and pinned to its item by
 * `descriptionHash`; a changed text disables only that entry (the npc-swallow.mjs pattern). The rows are not in
 * npc-carry-abilities.json because that table's rows are carry moves (a matching row there would let the creature carry
 * its captive on a move). Pure apart from the table load.
 *
 * Roles: `grasp` (Grasping Mandibles: an Athletics Grapple against the creatures that failed the last Mandible Frenzy,
 * `afterAbility` names that item and pins its hash) and `overwhelm` (Overwhelm: Restrain a Grabbed creature of at least
 * `minTargetSize`, which is stung for `sting.formula` `sting.type` and exposed to the affliction `sting.affliction` at the
 * start of its turns).
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const ROLES = Object.freeze(["grasp", "overwhelm"]);
const SIZES = Object.freeze(["tiny", "small", "medium", "large", "huge", "gargantuan"]);
const HASH_RE = /^[0-9a-f]{14}$/;
const FORMULA_RE = /^\d+d\d+(\+\d+)?$/;
const TYPE_RE = /^[a-z]+(-[a-z]+)*$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!ROLES.includes(e.role)) p.push(`role must be one of ${ROLES.join("/")}`);
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every((h) => typeof h === "string" && h)) p.push("heldBy must be a non-empty list of creature names");
  if (e.role === "grasp") {
    const a = e.afterAbility;
    if (!isObj(a) || typeof a.name !== "string" || !a.name || !HASH_RE.test(String(a.descriptionHash))) p.push("afterAbility must be { name, descriptionHash }");
  }
  if (e.role === "overwhelm") {
    if (!SIZES.includes(e.minTargetSize)) p.push(`minTargetSize must be one of ${SIZES.join("/")}`);
    const s = e.sting;
    if (!isObj(s)) p.push("sting must be { formula, type, affliction }");
    else {
      if (typeof s.formula !== "string" || !FORMULA_RE.test(s.formula)) p.push("sting.formula must look like 2d6");
      if (typeof s.type !== "string" || !TYPE_RE.test(s.type)) p.push("sting.type must be a damage type");
      if (typeof s.affliction !== "string" || !SLUG_RE.test(s.affliction)) p.push("sting.affliction must be an affliction slug");
    }
  }
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest
 * still load. Mirrors the JSON schema. */
export function validateArmyGrabTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const key = `${e.name}|${e.descriptionHash}`;
    if (seen.has(key)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing is offered); failures are
 * not cached. */
export async function loadArmyGrabTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-army-grab-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateArmyGrabTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2229: skipping army-grab ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: army grab table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadArmyGrabTable` has resolved. */
export function getArmyGrabTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setArmyGrabTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry for `item` held by a creature called `actorName`: name and description hash match and `heldBy` names the
 * creature; null otherwise (including a drifted text). */
export function armyGrabEntryFor(item, actorName, table) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash && e.heldBy.includes(actorName)) ?? null;
}
