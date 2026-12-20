/**
 * #2763: the reviewed passive texts of the curse abilities (data/npc-curse-passives.json), each pinned by `descriptionHash` (a changed text
 * drops only its own entry): Opkherab's Death Grip (`opkherabGrab`: "When Opkherab Grabs a living creature ... he gains 3 temporary Hit Points, and
 * the creature must succeed at a Fortitude save [DC 17] or become Drained 1. This increases the value of the creature's drained condition by 1, to a
 * maximum of drained 4.") and the Baykok's Wasting Curse (`wastingCurse`: the text Devour Life's entry pins by `wasting.passiveHash`; the row keeps
 * the pin under tests/hash-pins-match-pf2e.test.mjs). The validator, loader and matcher, shaped like npc-grab-save.mjs. No Foundry imports.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const OPKHERAB_KIND = "opkherabGrab";
export const WASTING_KIND = "wastingCurse";
const KINDS = [OPKHERAB_KIND, WASTING_KIND];
const FIELDS = { [OPKHERAB_KIND]: ["key", "kind", "name", "descriptionHash", "dc", "tempHp", "drained", "traits", "limitations", "reviewer", "fixture"], [WASTING_KIND]: ["key", "kind", "name", "descriptionHash", "dc", "killAt", "limitations", "reviewer", "fixture"] };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!KINDS.includes(e.kind)) return [`kind must be one of ${KINDS.join("/")}`];
  for (const k of Object.keys(e)) if (!FIELDS[e.kind].includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^curse-passive\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be curse-passive|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  if (e.kind === OPKHERAB_KIND) {
    if (!posInt(e.tempHp)) p.push("tempHp must be a positive integer");
    const d = e.drained;
    if (!isObj(d) || !posInt(d.start) || !posInt(d.max) || d.max < d.start || Object.keys(d).some((k) => k !== "start" && k !== "max")) p.push("drained must be { start, max } with max >= start");
    if (!Array.isArray(e.traits) || !e.traits.length || !e.traits.every((t) => /^[a-z-]+$/.test(String(t)))) p.push("traits must be a non-empty array of trait slugs");
  } else if (e.killAt !== 5) p.push("killAt must be 5");
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateCursePassives(raw) {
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
export async function loadCursePassives() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-curse-passives.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateCursePassives(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2763: skipping curse-passives table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2763: curse-passives table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadCursePassives` has resolved. */
export function getCursePassives() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setCursePassives(entries) {
  TABLE_CACHE = entries;
}

const CHECK_RE = /@Check\[fortitude\|dc:(\d+)[^\]]*\]/g;
const GAINS_RE = /gains (\d+) temporary Hit Points/;

/** The entry whose name and description hash both match `item` and whose DC (and Opkherab's temporary HP) equal the numbers the text carries; null otherwise. */
export function cursePassiveFor(item, table = getCursePassives()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash);
  if (!entry) return null;
  const checks = [...html.matchAll(CHECK_RE)];
  if (checks.length !== 1 || [...html.matchAll(/@Check\[/g)].length !== 1 || Number(checks[0][1]) !== entry.dc) return null;
  if (entry.kind === OPKHERAB_KIND) {
    const gains = GAINS_RE.exec(html);
    if (!gains || Number(gains[1]) !== entry.tempHp) return null;
  }
  return entry;
}
