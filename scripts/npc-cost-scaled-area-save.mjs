/**
 * #2230: the reviewed table of cost-scaled area saves (data/npc-cost-scaled-area-saves.json, schema in data/schema/):
 * an ability whose damage depends on the actions spent on it and that every enemy in an emanation saves against
 * (the Giant Ant Army's Mandible Frenzy and, #3270, the Orc Skullcrushers' once-per-round Crush Skulls: 1 action 1d8, 2 actions 2d8+6, 3 actions 2d8+11, basic Reflex DC 22). The
 * compendium text is prose and the "1 to 3" cost is in the description, not in `system.actions`, so each entry is
 * reviewed by hand and pinned to its item by `descriptionHash`; a changed text disables only that entry (the
 * npc-swallow.mjs pattern). Pure apart from the table load.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const SAVES = Object.freeze(["fortitude", "reflex", "will"]);
const ACTION_COUNTS = Object.freeze([1, 2, 3]);
const FORMULA_RE = /^\d+d\d+(\+\d+)?$/;
const TYPE_RE = /^[a-z]+(-[a-z]+)*$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v) => Number.isInteger(v) && v > 0;

function costProblems(costs) {
  if (!Array.isArray(costs)) return ["costs must be a list"];
  const p = [];
  costs.forEach((c, i) => {
    if (!isObj(c)) return p.push(`costs[${i}] must be an object`);
    if (!ACTION_COUNTS.includes(c.actions)) p.push(`costs[${i}].actions must be 1, 2 or 3`);
    if (typeof c.formula !== "string" || !FORMULA_RE.test(c.formula)) p.push(`costs[${i}].formula must look like 2d8+6`);
    if (typeof c.type !== "string" || !TYPE_RE.test(c.type)) p.push(`costs[${i}].type must be a damage type`);
    if (typeof c.recordsFailures !== "boolean") p.push(`costs[${i}].recordsFailures must be true or false`);
  });
  const counts = costs.map((c) => c?.actions);
  if (counts.length !== ACTION_COUNTS.length || !ACTION_COUNTS.every((n) => counts.filter((x) => x === n).length === 1)) p.push("costs must have exactly one row each for 1, 2 and 3 actions");
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!posInt(e.emanationFeet)) p.push("emanationFeet must be a positive integer");
  if (!SAVES.includes(e.save)) p.push(`save must be one of ${SAVES.join("/")}`);
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  if (e.oncePerRound !== undefined && typeof e.oncePerRound !== "boolean") p.push("oncePerRound must be true or false"); // #3270
  p.push(...costProblems(e.costs));
  if (e.pushOnFailure !== undefined && !(isObj(e.pushOnFailure) && Object.keys(e.pushOnFailure).length === 1 && Number.isInteger(e.pushOnFailure.feet) && e.pushOnFailure.feet > 0 && e.pushOnFailure.feet % 5 === 0)) p.push("pushOnFailure must be { feet } with feet a positive multiple of 5"); // #3840
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every((h) => typeof h === "string" && h)) p.push("heldBy must be a non-empty list of creature names");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest
 * still load. Mirrors the JSON schema. */
export function validateCostScaledTable(raw) {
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
export async function loadCostScaledTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-cost-scaled-area-saves.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateCostScaledTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2230: skipping cost-scaled-area-save ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2230: cost-scaled area save table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadCostScaledTable` has resolved. */
export function getCostScaledTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setCostScaledTable(entries) {
  TABLE_CACHE = entries;
}

/** The first table entry whose item `actor` holds with a matching description hash and whose `heldBy` names the
 * actor: `{ entry, item }`, or null. `actor.items` may be an array or a Foundry collection. */
export function costScaledEntryFor(actor, table) {
  if (!actor || !Array.isArray(table) || !table.length) return null;
  for (const item of Array.from(actor.items ?? [])) {
    const hash = descriptionHash(item?.system?.description?.value);
    const entry = table.find((e) => e.name === item?.name && e.descriptionHash === hash && e.heldBy.includes(actor.name));
    if (entry) return { entry, item };
  }
  return null;
}

/** #3270: the actor flag holding the round number an area action with `oncePerRound` last ran in. */
export const AREA_USED_ROUND_FLAG = "areaUsedRound";

/** #3270: whether the actor's per-round area stamp equals `round` (read through `getFlag`, else the plain flags object). Never throws. */
export function usedThisRound(actor, round) {
  try {
    if (!Number.isFinite(round)) return false;
    const stamp = typeof actor?.getFlag === "function" ? actor.getFlag(MODULE_ID, AREA_USED_ROUND_FLAG) : actor?.flags?.[MODULE_ID]?.[AREA_USED_ROUND_FLAG];
    return stamp === round;
  } catch {
    return false;
  }
}

/** #3270: stamps `round` on the actor so a `oncePerRound` area action is not offered again that round. Never throws. */
export async function stampRound(actor, round) {
  try {
    if (!Number.isFinite(round)) return;
    await actor?.setFlag?.(MODULE_ID, AREA_USED_ROUND_FLAG, round);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3270: stamping the area action's round failed:`, err?.message ?? err);
  }
}

/** The cost rows a creature with `actionsRemaining` actions can afford, cheapest first. An entry with `oncePerRound` offers
 * none once `usedRound` (the actor's stamp) equals `round` (#3270). */
export function costScaledOffers(entry, actionsRemaining, { round = null, usedRound = null } = {}) {
  if (!Array.isArray(entry?.costs) || !(actionsRemaining >= 1)) return [];
  if (entry.oncePerRound === true && round !== null && usedRound === round) return [];
  return entry.costs.filter((row) => row.actions <= actionsRemaining).sort((a, b) => a.actions - b.actions);
}

const SAVE_LABEL = Object.freeze({ fortitude: "Fortitude", reflex: "Reflex", will: "Will" });

/** The one-line description the reasoning model sees for one cost row. */
export function describeCostScaledOffer(entry, row, { targetCount = 0 } = {}) {
  const who = `${targetCount} ${targetCount === 1 ? "enemy" : "enemies"}`;
  const record = row.recordsFailures ? "; creatures that fail are recorded for Grasping Mandibles" : "";
  return `${entry.name} (${row.actions} ${row.actions === 1 ? "action" : "actions"}): each of ${who} in a ${entry.emanationFeet}-foot emanation makes a basic ${SAVE_LABEL[entry.save] ?? entry.save} save (DC ${entry.dc}) against ${row.formula} ${row.type} damage${record}`;
}
