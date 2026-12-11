/**
 * #1674: the vermleks' inhabited-body state. The reviewed table
 * data/npc-inhabit-body.json pins each Inhabit Body / Inhabit Centaur Body /
 * Abandon Body text to its numbers by `descriptionHash` (a changed text
 * disables only that entry). The state is the actor flag `inhabiting` plus
 * the item's toggleable roll option, set and cleared together; this module is
 * pure apart from the loader's fetch and never touches Foundry documents
 * beyond reading the flag.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const INHABIT_FLAG = "inhabiting";
export const INHABIT_KINDS = Object.freeze(["body", "centaur"]);
const ABILITIES = Object.freeze(["inhabit", "abandon"]);
const OPTIONS = Object.freeze(["inhabit-body", "inhabit-centaur"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v) => Number.isInteger(v) && v > 0;

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be a slug");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!INHABIT_KINDS.includes(e.kind)) p.push(`kind must be one of ${INHABIT_KINDS.join("/")}`);
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  if (e.ability === "inhabit") {
    if (!OPTIONS.includes(e.option)) p.push(`option must be one of ${OPTIONS.join("/")}`);
    if (e.maxAgeSeconds !== null && !posInt(e.maxAgeSeconds)) p.push("maxAgeSeconds must be a positive integer or null");
    if (typeof e.dropStrike !== "string" || !e.dropStrike) p.push("dropStrike required");
    if ("heal" in e) p.push("heal is only for abandon entries");
  } else if (e.ability === "abandon") {
    if (!posInt(e.heal)) p.push("heal must be a positive integer");
    for (const k of ["option", "maxAgeSeconds", "dropStrike"]) if (k in e) p.push(`${k} is only for inhabit entries`);
  }
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped
 * with a problem; the rest still load. Mirrors the JSON schema. */
export function validateInhabitTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries
 * (the abilities are not offered); failures are not cached. */
export async function loadInhabitTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-inhabit-body.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateInhabitTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1674: skipping inhabit-table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1674: inhabit table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadInhabitTable` has resolved. */
export function getInhabitTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setInhabitTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry for an action item (name and description hash both match), or null. */
export function inhabitEntryFor(item, table = getInhabitTable()) {
  if (!item?.name) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return (table ?? []).find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * Whether a corpse record can be inhabited under `entry`: not a husk, not already inhabited,
 * dead no longer than the entry's limit (`null` = any age), and a Medium humanoid (body) or
 * carrying the `centaur` trait (centaur, any size). An unreadable clock never fits.
 */
export function corpseFitsInhabit(record, entry, { now } = {}) {
  if (!record || !entry || !Number.isFinite(now) || !Number.isFinite(record.diedAtWorldTime)) return false;
  if (record.husk || record.inhabitedBy) return false;
  const age = now - record.diedAtWorldTime;
  if (age < 0 || (entry.maxAgeSeconds != null && age > entry.maxAgeSeconds)) return false;
  const traits = record.traits ?? [];
  if (entry.kind === "centaur") return traits.includes("centaur");
  return record.size === "med" && traits.includes("humanoid");
}

/** The actor's inhabited-body record `{ tokenId, name, kind, option }`, or null when absent or malformed. */
export function readInhabiting(actor) {
  const r = actor?.getFlag?.(MODULE_ID, INHABIT_FLAG);
  if (!isObj(r) || typeof r.tokenId !== "string" || !r.tokenId || !INHABIT_KINDS.includes(r.kind) || !OPTIONS.includes(r.option)) return null;
  return { tokenId: r.tokenId, name: typeof r.name === "string" ? r.name : "", kind: r.kind, option: r.option };
}

/** Whether the actor is inhabiting a body (of `kind`, or of any kind when none is given). */
export function isInhabiting(actor, kind = null) {
  const r = readInhabiting(actor);
  return !!r && (kind == null || r.kind === kind);
}

/** A copy of a corpse record turned into a husk (never usable again); the inhabited mark is dropped. */
export function huskRecord(record) {
  const { inhabitedBy: _gone, ...rest } = record ?? {};
  return { ...rest, husk: true };
}
