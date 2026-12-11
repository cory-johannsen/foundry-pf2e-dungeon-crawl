/**
 * #1702: Fungal Possession (Cythnophorian). The item (pf2e 8.7.2) is "Requirements: the cythnophorian's last
 * action was a Strike that killed a target of size Medium or smaller. Effect: regains 3d4 Hit Points and takes
 * control of the corpse as its new host; it enters the space of its new host". The reviewed table
 * data/npc-fungal-possession.json pins each text to its item by `descriptionHash` (a changed text disables only
 * that entry) and carries the requirement (a #1688 `lastActionWas` predicate with `killed` and
 * `targetSizeAtMost`) and the heal formula explicitly. Shaped like npc-swallow.mjs. Pure apart from the table load.
 * The former host's corpse falling in the creature's old space is flavor and is not modeled.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { predicateProblems } from "./creature-events.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const HEAL_RE = /^\d+d\d+(?:\+\d+)?$/;

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!["key", "name", "descriptionHash", "cost", "requirements", "healFormula", "reviewer", "fixture"].includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^fungal-possession\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be fungal-possession|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer 1-3");
  if (!Array.isArray(e.requirements) || e.requirements.length !== 1) p.push("requirements must be exactly one lastActionWas predicate");
  else {
    const r = e.requirements[0];
    p.push(...predicateProblems(r).map((m) => `requirements[0]: ${m}`));
    if (r?.type !== "lastActionWas" || r.kind !== "strike" || r.killed !== true || !isStr(r.targetSizeAtMost)) p.push("requirements[0] must be a lastActionWas Strike with killed and targetSizeAtMost");
  }
  if (!HEAL_RE.test(String(e.healFormula))) p.push("healFormula must be a dice formula like 3d4");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem;
 * the rest still load. Mirrors the JSON schema. */
export function validatePossessionTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (Fungal Possession is not
 * offered); failures are not cached. */
export async function loadPossessionTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-fungal-possession.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validatePossessionTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1702: skipping fungal-possession table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1702: fungal-possession table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadPossessionTable` has resolved. */
export function getPossessionTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setPossessionTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function matchPossessionEntry(entries, item) {
  if (!item || !Array.isArray(entries) || !entries.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * The top-left pixel position that centers a creature's footprint on a host's footprint
 * (`{ x, y, width, height }` in squares, as token documents carry them).
 */
export function hostSpaceOrigin({ host, self, gridSize = 100 }) {
  return {
    x: (host.x ?? 0) + (((host.width ?? 1) - (self.width ?? 1)) * gridSize) / 2,
    y: (host.y ?? 0) + (((host.height ?? 1) - (self.height ?? 1)) * gridSize) / 2,
  };
}
