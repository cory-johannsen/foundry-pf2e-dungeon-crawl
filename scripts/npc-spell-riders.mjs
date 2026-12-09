/**
 * #1047: the reviewed NPC abilities that pair a Strike with an innate spell
 * (Dispelling Strike, Dimensional Ambush, Drain Magic). Pure: no Foundry API
 * surface besides the table fetch. An ability is recognised by exact match
 * (item name plus `descriptionHash` of its text, npc-prose-table.mjs), never
 * by grammar: changed text disables the entry, and each ability is
 * all-or-nothing (data/npc-spell-riders.json).
 *
 * `findSpellRider(item, table)` -> null or
 * `{ shape, cost, frequency, requirement, params }` where `shape` is
 *   - "dispelRider": a post-hit rider inside the Strike seam (never a
 *     candidate): `{ spellSlug, oncePerRound }`;
 *   - "castThenStrike": cast the spell, then a melee Strike:
 *     `{ spellSlug, extraDice, mapCount }`;
 *   - "lastActionDispel": a follow-up to a jaws Strike:
 *     `{ spellSlug, limb, tempHpMultiplier }`.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const SPELL_RIDER_SHAPES = Object.freeze(["dispelRider", "castThenStrike", "lastActionDispel"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;

/** Problems with one table entry (empty when valid). */
export function validateSpellRiderEntry(entry) {
  const where = `entry ${isStr(entry?.name) ? entry.name : "?"}`;
  if (!isObj(entry)) return [`${where}: must be an object`];
  const problems = [];
  if (!isStr(entry.name)) problems.push(`${where}: name required`);
  if (!/^[0-9a-f]{14}$/.test(String(entry.descriptionHash))) problems.push(`${where}: descriptionHash must be 14 hex digits`);
  if (!SPELL_RIDER_SHAPES.includes(entry.shape)) problems.push(`${where}: unknown shape ${JSON.stringify(entry.shape)}`);
  if (!(Number.isInteger(entry.cost) && entry.cost >= 0 && entry.cost <= 3)) problems.push(`${where}: cost must be 0-3`);
  if (!isObj(entry.params) || !isStr(entry.params.spellSlug)) problems.push(`${where}: params.spellSlug required`);
  if (!isObj(entry.requirement)) problems.push(`${where}: requirement required`);
  return problems;
}

/** The valid entries and every problem; a bad entry is dropped, not offered. */
export function validateSpellRiderTable(table) {
  const list = Array.isArray(table) ? table : table?.entries;
  if (!Array.isArray(list)) return { entries: [], problems: ["table must have an entries list"] };
  const entries = [];
  const problems = [];
  for (const entry of list) {
    const own = validateSpellRiderEntry(entry);
    if (own.length) problems.push(...own);
    else entries.push(entry);
  }
  return { entries, problems };
}

/** The entry `item` still reads exactly as reviewed, else null. */
export function findSpellRider(item, table) {
  try {
    if (!item || (item.type !== undefined && item.type !== "action")) return null;
    const list = Array.isArray(table) ? table : table?.entries;
    if (!Array.isArray(list) || !list.length) return null;
    const html = item.system?.description?.value;
    if (typeof html !== "string" || !html) return null;
    const hash = descriptionHash(html);
    const entry = list.find((e) => e.name === item.name && e.descriptionHash === hash);
    if (!entry) return null;
    return {
      shape: entry.shape,
      cost: entry.cost,
      frequency: item.system?.frequency ?? null,
      requirement: structuredClone(entry.requirement),
      params: structuredClone(entry.params),
    };
  } catch {
    return null;
  }
}

let TABLE_CACHE = null;

/** The cached validated entries (null until loaded): the synchronous reader
 * `parseStrikePlusAbility` uses. */
export function cachedSpellRiderTable() {
  return TABLE_CACHE;
}

/** Test seam / preload: install the entries directly (null clears). */
export function setSpellRiderTable(entries) {
  TABLE_CACHE = entries;
}

/** Loads data/npc-spell-riders.json (cached on success). Never rejects: a
 * failure logs and yields an empty table (no spell rider is offered);
 * failures are not cached. */
export async function loadSpellRiderTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-spell-riders.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSpellRiderTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1047: skipping spell-rider ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1047: spell-rider table unavailable:`, err?.message ?? err);
    return [];
  }
}

// --- Dimensional Ambush ----------------------------------------------------

/** A spell's own range in feet ("120 feet"), or null when it is not a plain
 * distance (touch, self, unreadable): the ability is then not offered. */
export function spellRangeFeet(spell) {
  const text = String(spell?.system?.range?.value ?? "").trim().toLowerCase();
  const m = /^(\d+)\s*(?:-?\s*)?(?:feet|foot|ft\.?)$/.exec(text);
  return m ? Number(m[1]) : null;
}

/** The toggleable RollOption rule the ability item carries for its extra
 * dice (the katpaskir's `power-attack`), as `{ domain, option }`, or null. */
export function ambushToggleRule(item) {
  const rule = (item?.system?.rules ?? []).find((r) => r?.key === "RollOption" && r.toggleable === true && isStr(r.option));
  return rule ? { domain: rule.domain ?? "all", option: rule.option } : null;
}

/**
 * The cell to teleport to: within `rangeSquares` of `start` (never `start`
 * itself), `isCandidate(cell)` (within the Strike's reach of the target),
 * `isFree(cell)` and `isVisible(cell)` (the caster's line of sight, supplied
 * by the caller). Nearest jump first, ties by gy then gx, so the choice is
 * deterministic. Returns `{ gx, gy }` or null.
 */
export function planAmbushDestination({ start, rangeSquares, isCandidate, isFree, isVisible }) {
  if (!start || !(rangeSquares > 0)) return null;
  const candidates = [];
  for (let dx = -rangeSquares; dx <= rangeSquares; dx += 1) {
    for (let dy = -rangeSquares; dy <= rangeSquares; dy += 1) {
      if (dx === 0 && dy === 0) continue;
      const cell = { gx: start.gx + dx, gy: start.gy + dy };
      if (!isCandidate(cell) || !isFree(cell)) continue;
      candidates.push({ cell, jump: Math.max(Math.abs(dx), Math.abs(dy)) });
    }
  }
  candidates.sort((a, b) => a.jump - b.jump || a.cell.gy - b.cell.gy || a.cell.gx - b.cell.gx);
  return candidates.find((c) => isVisible(c.cell))?.cell ?? null;
}
