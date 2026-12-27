import { descriptionHash } from "./npc-prose-table.mjs";

/**
 * #3924: the reviewed record of single-target save spells an NPC caster is never offered. They pass the scope check (isDebuffSpellInScope: one creature, a
 * save, no damage, 1 to 3 actions, a labelled condition tag) but their main effect is not a condition the module can apply (a transformation, a fusion, a
 * forced gift, a d4-picked condition, ...), so casting one spends the slot for nothing. `data/spell-never-offered.json` holds one row per spell,
 * `{ name, spellUuid, descriptionHash, reason, reviewer }`, pinned to the pack text by `descriptionHash`: a changed text reopens the spell.
 * combat-primitives.mjs reads it through `isNeverOffered` (sync, like the fire table: `loadSpellNeverOffered` fills a module-level cache on `ready`; before
 * that, and when the file cannot be read, the table is empty and the scope check is unchanged). This leaf imports only npc-prose-table.mjs.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const ROW_KEYS = ["name", "spellUuid", "descriptionHash", "reason", "reviewer"];
const SPELL_UUID_RE = /^Compendium\.pf2e\.spells-srd\.Item\.[A-Za-z0-9]{16}$/;
const HASH_RE = /^[0-9a-f]{14}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;

/** The problems with one row (empty when valid). */
function rowProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  for (const k of Object.keys(e)) if (!ROW_KEYS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!nonEmpty(e.name)) p.push("name required");
  if (!SPELL_UUID_RE.test(String(e.spellUuid))) p.push("spellUuid must be a Compendium.pf2e.spells-srd spell link by id");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!nonEmpty(e.reason)) p.push("reason required");
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  return p;
}

/** The problems with the whole table (empty when valid), each prefixed with its row. Mirrors data/schema/spell-never-offered.schema.json. */
export function validateNeverOfferedTable(raw) {
  if (!isObj(raw) || !Array.isArray(raw.entries)) return ["table must be an object with an entries array"];
  const p = [];
  if (raw.version !== 1) p.push("version must be 1");
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    p.push(...rowProblems(e).map((m) => `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}: ${m}`));
    if (!isObj(e)) return;
    const pin = `${e.name}|${e.descriptionHash}`;
    if (pins.has(pin)) p.push(`entries[${i}] (${e.name}): duplicate name and descriptionHash`);
    pins.add(pin);
  });
  return p;
}

let TABLE_CACHE = null;

async function fetchShipped() {
  const res = await fetch(`modules/${MODULE_ID}/data/spell-never-offered.json`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The validated shipped rows. A bad row is logged and dropped, the rest load; never rejects (a failure logs, yields [] and is not cached). `fetchJson` is the test seam. */
export async function loadSpellNeverOffered(fetchJson = fetchShipped, { log = (m) => console.error(m), fresh = false } = {}) {
  if (TABLE_CACHE && !fresh) return TABLE_CACHE;
  try {
    const raw = await fetchJson();
    if (!isObj(raw) || !Array.isArray(raw.entries)) throw new Error("table must be an object with an entries array");
    const pins = new Set();
    const rows = [];
    for (const e of raw.entries) {
      const bad = rowProblems(e);
      const pin = isObj(e) ? `${e.name}|${e.descriptionHash}` : null;
      if (!bad.length && pins.has(pin)) bad.push("duplicate name and descriptionHash");
      if (bad.length) { log(`${MODULE_ID} | #3924: skipping never-offered row ${isObj(e) && e.name ? e.name : "(unnamed)"}: ${bad.join("; ")}`); continue; }
      pins.add(pin);
      rows.push(e);
    }
    TABLE_CACHE = rows;
    return rows;
  } catch (err) {
    log(`${MODULE_ID} | #3924: never-offered table unavailable: ${err?.message ?? err}`);
    return [];
  }
}

/** The loaded table, or [] before `loadSpellNeverOffered` has resolved. */
export const getSpellNeverOffered = () => TABLE_CACHE ?? [];

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSpellNeverOffered(rows) {
  TABLE_CACHE = rows;
}

/** Whether `spell` is on the never-offered record: a row with its name AND the hash of its current description text (a changed text is not on it). */
export function isNeverOffered(spell, hashOf = descriptionHash) {
  const table = TABLE_CACHE;
  if (!table?.length || !spell || typeof spell !== "object") return false;
  const named = table.filter((r) => r.name === spell.name);
  if (!named.length) return false;
  const hash = hashOf(spell.system?.description?.value);
  return named.some((r) => r.descriptionHash === hash);
}
