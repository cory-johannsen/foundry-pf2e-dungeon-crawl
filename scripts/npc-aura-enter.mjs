/**
 * #2545: auras that roll a save when a creature enters them (Bioluminescent Maelstrom of the Warden of Oceans and Rivers).
 * The reviewed rows live in data/npc-aura-enter-table.json; a row matches an action item by name and the `descriptionHash`
 * of its text, and the item's own DC and radius must agree with the row, so a changed or different-DC variant is never
 * matched by name alone. This file holds the validator, the loader and the matcher; sibling of #2145's npc-aura-save.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const HASH_RE = /^[0-9a-f]{14}$/;
const UNTIL = ["endOfNextTurn"];
const PULLS = ["nextTurnFirstAction", "eachTurnStartInAura"];
const RESAVES = ["endOfTurn"];
const DEGREES = ["failure", "criticalFailure"];

function conditionProblems(list, where) {
  if (!Array.isArray(list)) return [`${where} must be an array`];
  const p = [];
  list.forEach((c, i) => {
    if (!isObj(c) || !KNOWN_CONDITION_SLUGS.includes(c.slug)) return p.push(`${where}[${i}]: unknown condition slug`);
    if (!(c.value === null || (Number.isInteger(c.value) && c.value > 0))) p.push(`${where}[${i}]: value must be null or a positive integer`);
    if (!nonEmpty(c.sourceFamily)) p.push(`${where}[${i}]: sourceFamily required (every condition the module applies is attributed)`);
    if (c.until !== undefined && !UNTIL.includes(c.until)) p.push(`${where}[${i}]: until must be one of ${UNTIL.join("/")}`);
    if (c.whileInAura !== undefined && typeof c.whileInAura !== "boolean") p.push(`${where}[${i}]: whileInAura must be a boolean`);
  });
  return p;
}

function degreeProblems(d, where) {
  if (!isObj(d)) return [`${where} must be an object`];
  const p = conditionProblems(d.conditions, `${where}.conditions`);
  if (!PULLS.includes(d.pull)) p.push(`${where}.pull must be one of ${PULLS.join("/")}`);
  if (d.resave !== undefined && !RESAVES.includes(d.resave)) p.push(`${where}.resave must be one of ${RESAVES.join("/")}`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!nonEmpty(e.key)) p.push("key required");
  if (!nonEmpty(e.name)) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.radiusFeet) && e.radiusFeet > 0)) p.push("radiusFeet must be a positive integer");
  if (e.radiusFlag !== undefined && !nonEmpty(e.radiusFlag)) p.push("radiusFlag must be a non-empty string");
  const s = e.save;
  if (!isObj(s) || !["fortitude", "reflex", "will"].includes(s.stat) || !(Number.isInteger(s.dc) && s.dc > 0)) p.push("save must be { stat: fortitude|reflex|will, dc }");
  if (e.creatureFilter !== null && !(isObj(e.creatureFilter) && nonEmpty(e.creatureFilter.excludeTrait))) p.push("creatureFilter must be null or { excludeTrait }");
  if (!(Number.isInteger(e.immunitySeconds) && e.immunitySeconds > 0)) p.push("immunitySeconds must be a positive integer");
  if (typeof e.difficultTerrainNote !== "boolean") p.push("difficultTerrainNote must be a boolean");
  if (!isObj(e.degrees)) p.push("degrees must be an object");
  else {
    for (const k of Object.keys(e.degrees)) if (!DEGREES.includes(k)) p.push(`unknown degree ${k}`);
    for (const k of DEGREES) p.push(...degreeProblems(e.degrees[k], `degrees.${k}`));
  }
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  if (!nonEmpty(e.approvedBy)) p.push("approvedBy required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem and the rest load. */
export function validateAuraEnterTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (seen.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = [];
let LOADED = false;

/** The validated shipped table. Never rejects: a failure logs and leaves the table empty; a failed load is retried on the next call. */
export async function loadAuraEnterTable() {
  if (LOADED) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-aura-enter-table.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAuraEnterTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2545: skipping aura-enter ${problem}`);
    TABLE_CACHE = entries;
    LOADED = true;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: aura enter table unavailable:`, err?.message ?? err);
    return TABLE_CACHE;
  }
}

/** The loaded table, or [] before `loadAuraEnterTable` has resolved. */
export function getAuraEnterTable() {
  return TABLE_CACHE;
}

/** Test seam: replaces the table (null clears it). */
export function setAuraEnterTable(entries) {
  TABLE_CACHE = Array.isArray(entries) ? entries : [];
  LOADED = Array.isArray(entries) && entries.length > 0;
}

/**
 * The row for an action `item`: its name and the hash of its description text must match, and the text's own save DC
 * (`dc:N`) and radius (`N feet`) must agree with the row. A disagreement returns null with a console error.
 */
export function matchAuraEnterEntry(entries, item) {
  if (!item?.name || !Array.isArray(entries)) return null;
  const text = item.system?.description?.value;
  const hash = descriptionHash(text);
  const entry = entries.find((e) => e.name === item.name && e.descriptionHash === hash);
  if (!entry) return null;
  const html = String(text ?? "");
  const dc = Number(/dc:(\d+)/i.exec(html)?.[1]);
  const feet = Number(/(\d+)\s*feet/i.exec(html)?.[1]);
  if (dc !== entry.save.dc || feet !== entry.radiusFeet) {
    console.error(`${MODULE_ID} | #2545: ${item.name} text says DC ${Number.isFinite(dc) ? dc : "?"} and ${Number.isFinite(feet) ? feet : "?"} feet, the row says DC ${entry.save.dc} and ${entry.radiusFeet} feet: not matched`);
    return null;
  }
  return entry;
}

/**
 * The aura's radius in feet: the live number the system writes for the aura (flags.system, else the flags.pf2e alias; it
 * already includes the base and any All Are One bonus) when a positive finite number, else the row's `radiusFeet`.
 */
export function effectiveRadiusFeet(entry, bearerActor) {
  const path = String(entry?.radiusFlag ?? "").split(".").filter(Boolean);
  if (path.length) {
    for (const ns of ["system", "pf2e"]) {
      let v = bearerActor?.flags?.[ns];
      for (const k of path) v = v?.[k];
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    }
  }
  return entry?.radiusFeet;
}
