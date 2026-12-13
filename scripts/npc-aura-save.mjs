/**
 * #2145: auras whose own save runs when a creature ends its turn inside them (Solar Flare, Death-Stealing Gaze,
 * Paralyzing Gaze). The reviewed rows live in data/npc-aura-save-table.json; a row matches an action item by name and the
 * `descriptionHash` of its text, so a changed or different-DC variant is never matched by name alone. This file holds the
 * validator, the loader and the pure rules (creature filter, toggle, radius, once-per-turn stamps); the executor that
 * rolls and applies is added below it and takes every Foundry-bound step through a deps bag.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const HASH_RE = /^[0-9a-f]{14}$/;
const UNTIL = ["endOfNextTurn"];

function conditionProblems(list, where) {
  if (!Array.isArray(list)) return [`${where} must be an array`];
  const p = [];
  list.forEach((c, i) => {
    if (!isObj(c) || !KNOWN_CONDITION_SLUGS.includes(c.slug)) return p.push(`${where}[${i}]: unknown condition slug`);
    if (!(c.value === null || (Number.isInteger(c.value) && c.value > 0))) p.push(`${where}[${i}]: value must be null or a positive integer`);
    if (!nonEmpty(c.sourceFamily)) p.push(`${where}[${i}]: sourceFamily required (every condition the module applies is attributed)`);
    if (c.until !== undefined && !UNTIL.includes(c.until)) p.push(`${where}[${i}]: until must be one of ${UNTIL.join("/")}`);
    if (c.durationSeconds !== undefined && c.durationSeconds !== null && !(Number.isInteger(c.durationSeconds) && c.durationSeconds > 0)) p.push(`${where}[${i}]: durationSeconds must be null or a positive integer`);
  });
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!nonEmpty(e.key)) p.push("key required");
  if (!nonEmpty(e.name)) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.timing !== "endTurn") p.push('timing must be "endTurn"');
  if (!(Number.isInteger(e.radiusFeet) && e.radiusFeet > 0)) p.push("radiusFeet must be a positive integer");
  const s = e.save;
  if (!isObj(s) || !["fortitude", "reflex", "will"].includes(s.stat) || !(Number.isInteger(s.dc) && s.dc > 0) || typeof s.basic !== "boolean") p.push("save must be { stat: fortitude|reflex|will, dc, basic }");
  if (e.toggle !== null && !(isObj(e.toggle) && nonEmpty(e.toggle.domain) && nonEmpty(e.toggle.option))) p.push("toggle must be null or { domain, option }");
  if (e.creatureFilter !== null && !(isObj(e.creatureFilter) && nonEmpty(e.creatureFilter.excludeTrait))) p.push("creatureFilter must be null or { excludeTrait }");
  if (e.damage !== null && !(isObj(e.damage) && /^\d+d\d+([+-]\d+)?$/.test(String(e.damage.formula)) && nonEmpty(e.damage.type))) p.push("damage must be null or { formula, type }");
  if (isObj(e.save) && e.save.basic && e.damage === null) p.push("a basic save needs damage");
  if (!isObj(e.degrees)) p.push("degrees must be an object");
  else {
    for (const k of Object.keys(e.degrees)) if (!["failure", "criticalFailure"].includes(k)) p.push(`unknown degree ${k}`);
    for (const k of ["failure", "criticalFailure"]) p.push(...conditionProblems(e.degrees[k], `degrees.${k}`));
  }
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem and the rest load. */
export function validateAuraSaveTable(raw) {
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
export async function loadAuraSaveTable() {
  if (LOADED) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-aura-save-table.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAuraSaveTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2145: skipping aura-save ${problem}`);
    TABLE_CACHE = entries;
    LOADED = true;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2145: aura save table unavailable:`, err?.message ?? err);
    return TABLE_CACHE;
  }
}

/** The loaded table, or [] before `loadAuraSaveTable` has resolved. */
export function getAuraSaveTable() {
  return TABLE_CACHE;
}

/** Test seam: replaces the table (null clears it). */
export function setAuraSaveTable(entries) {
  TABLE_CACHE = Array.isArray(entries) ? entries : [];
  LOADED = Array.isArray(entries) && entries.length > 0;
}

/** The row for an action `item`: its name and the hash of its description text must both match; else null. */
export function matchAuraSaveEntry(entries, item) {
  if (!item?.name || !Array.isArray(entries)) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** Whether `actor` may be affected: the exclude-trait filter reads the live Set (`actor.traits`) and the source Array (`system.traits.value`). */
export function creatureAllowed(entry, actor) {
  if (!entry || !actor) return false;
  const trait = entry.creatureFilter?.excludeTrait;
  if (!trait) return true;
  if (typeof actor.traits?.has === "function" && actor.traits.has(trait)) return false;
  const list = actor.system?.traits?.value;
  return !(Array.isArray(list) && list.includes(trait));
}

/** Whether the bearer's aura is on: a row without a toggle is always on; else the live roll option, then the rule's own value; unreadable is off. */
export function auraOn(entry, bearerActor) {
  if (!entry?.toggle) return true;
  const { domain, option } = entry.toggle;
  const live = bearerActor?.rollOptions?.[domain]?.[option];
  if (typeof live === "boolean") return live;
  const rule = Array.from(bearerActor?.rules ?? []).find((r) => r?.key === "RollOption" && r.option === option);
  return rule?.value === true;
}

/** Whether a creature `distanceFeet` from the aura's center is inside it (inclusive; no line of sight needed). */
export function inAura(distanceFeet, entry) {
  return Number.isFinite(distanceFeet) && distanceFeet <= entry.radiusFeet + 1e-6;
}

const stampOf = ({ round, turn, creatureId, bearerId }) => `${round}:${turn}:${creatureId}:${bearerId}`;

/** Once per bearer, creature and turn end: false when this stamp was already recorded. */
export function shouldRun({ stamps, ...key }) {
  return !(Array.isArray(stamps) ? stamps : []).includes(stampOf(key));
}

/** The stamps with `key` added, older rounds dropped. */
export function recordStamp(stamps, key) {
  const prefix = `${key.round}:`;
  const kept = (Array.isArray(stamps) ? stamps : []).filter((s) => String(s).startsWith(prefix));
  const stamp = stampOf(key);
  return kept.includes(stamp) ? kept : [...kept, stamp];
}
