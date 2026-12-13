/**
 * #1893: the reviewed table of the luck, reroll and boost reactions that fire on a skill check, a saving throw or an
 * attack roll (data/npc-skill-reactions.json, schema in data/schema/). One row per distinct real text, matched to an
 * NPC action item by name plus `descriptionHash` of its description, so a compendium text change disables exactly
 * that row. Each row carries its GATE VERDICT: `on` (the roll can really be changed before the table sees it) or
 * `off` with the reason; only `on` rows are ever offered. Per-day limits spend the item's own `system.frequency`.
 *
 * Pure apart from the shipped-table fetch; mirrors npc-corpse-table.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const SKILL_REACTION_KINDS = Object.freeze(["ownReroll", "allyReroll", "worseReroll", "ownBoost", "allyBoost", "skillSwap"]);
export const SKILL_REACTION_ROLL_TYPES = Object.freeze(["skill-check", "saving-throw", "attack-roll"]);
const REQUIRES = ["sees", "hears"];
const BONUS_TYPES = ["status", "circumstance"];
const EFFECT_UUID_RE = /^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v) => Number.isInteger(v) && v >= 1;

function rangeProblems(r) {
  if (r === null) return [];
  if (!isObj(r)) return ["range must be null or an object"];
  const p = [];
  if (!(r.feet === null || posInt(r.feet))) p.push("range.feet must be null or a positive integer");
  if (!Array.isArray(r.requires) || !r.requires.every((x) => REQUIRES.includes(x)) || new Set(r.requires).size !== r.requires.length) p.push(`range.requires must be a list of ${REQUIRES.join("/")}`);
  return p;
}

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^skill-reaction\|[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be skill-reaction|<slug>");
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!SKILL_REACTION_KINDS.includes(e.kind)) p.push(`kind must be one of ${SKILL_REACTION_KINDS.join("/")}`);
  if (!Array.isArray(e.rollTypes) || !e.rollTypes.length || !e.rollTypes.every((t) => SKILL_REACTION_ROLL_TYPES.includes(t)) || new Set(e.rollTypes).size !== e.rollTypes.length) {
    p.push(`rollTypes must be a non-empty list of ${SKILL_REACTION_ROLL_TYPES.join("/")}`);
  }
  p.push(...rangeProblems(e.range === undefined ? "missing" : e.range));
  if (!(e.perDay === null || posInt(e.perDay))) p.push("perDay must be null or a positive integer");
  if (!(e.bonus === null || (isObj(e.bonus) && posInt(e.bonus.value) && BONUS_TYPES.includes(e.bonus.type)))) p.push("bonus must be null or { value, type: status|circumstance }");
  if (!(e.linkedEffect === null || EFFECT_UUID_RE.test(String(e.linkedEffect)))) p.push("linkedEffect must be null or a bestiary-effects uuid");
  if (e.status === "on") {
    if (e.reason !== null) p.push("an on row must have reason null");
  } else if (e.status === "off") {
    if (typeof e.reason !== "string" || !e.reason) p.push("an off row needs a reason");
  } else p.push("status must be on or off");
  if (e.note !== undefined && (typeof e.note !== "string" || !e.note)) p.push("note must be a non-empty string");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  if (!isObj(e.fixture) || e.fixture.name !== e.name || e.fixture.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem;
 * the rest still load. Mirrors the JSON schema. */
export function validateSkillReactionTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seenKeys = new Set();
  const seenPins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (seenKeys.has(e.key) || seenPins.has(pin)) return problems.push(`${where}: duplicate key or name and descriptionHash`);
    seenKeys.add(e.key);
    seenPins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no rows (nothing is offered);
 * failures are not cached. */
export async function loadSkillReactionTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-skill-reactions.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSkillReactionTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1893: skipping skill-reaction ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1893: skill-reaction table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadSkillReactionTable` has resolved. */
export function getSkillReactionTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSkillReactionTable(entries) {
  TABLE_CACHE = entries;
}

/** The row whose name and description hash match `item` (any status), or null for a drifted or unknown text. */
export function skillReactionFor(item, table = getSkillReactionTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * Uses left on the item's own `system.frequency`. Live, pf2e derives `value` from `max` on an actor-owned action
 * (prepareBaseData: `frequency.value ??= frequency.max`); a compendium-shaped item has `max` only. No frequency
 * (or no number in it) is unlimited.
 */
export function usesLeft(item) {
  const frequency = item?.system?.frequency;
  if (!frequency) return Infinity;
  const left = Number(frequency.value ?? frequency.max);
  return Number.isFinite(left) ? left : Infinity;
}

/** Spends one use of the item's frequency, never below zero; an item with no frequency is left alone. */
export async function spendUse(item) {
  const left = usesLeft(item);
  if (!Number.isFinite(left)) return;
  await item.update({ "system.frequency.value": Math.max(0, left - 1) });
}
