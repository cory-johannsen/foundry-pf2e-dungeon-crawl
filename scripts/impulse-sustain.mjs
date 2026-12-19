/**
 * #2490: recording kineticist impulse uses so Sustain (and Effortless Impulse's free Sustain, #2166) can find them. The reviewed table
 * (data/kineticist-sustained-impulses.json) names the impulses whose own effect may be Sustained, each pinned to its item by
 * `descriptionHash`. `recordImpulseUse` writes the existing `sustaining` flag (#1102) with `self: true`; sustained-effects.mjs counts a
 * self record as sustainable while its effect stands. Imports no combat code; never imports dungeon-combat.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { recordSustaining } from "./sustained-effects.mjs";
import { endOfTargetsNextTurn } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const HASH_RE = /^[0-9a-f]{14}$/;
const FIELDS = ["key", "name", "descriptionHash", "maxRounds", "effectSlug", "endsOnHostileAction", "reuseWindowSeconds", "reviewer", "approvedBy", "fixture"];

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!isStr(e.key)) p.push("key required");
  if (!isStr(e.name)) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(e.maxRounds === null || (Number.isInteger(e.maxRounds) && e.maxRounds >= 1))) p.push("maxRounds must be a positive integer or null");
  if (!isStr(e.effectSlug)) p.push("effectSlug required");
  if (typeof e.endsOnHostileAction !== "boolean") p.push("endsOnHostileAction must be a boolean");
  if (!(Number.isInteger(e.reuseWindowSeconds) && e.reuseWindowSeconds >= 0)) p.push("reuseWindowSeconds must be a non-negative integer");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  if (!isStr(e.approvedBy)) p.push("approvedBy required (the owner's approval comment)");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest load. Mirrors the schema. */
export function validateImpulseSustainTable(raw) {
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
export async function loadImpulseSustainTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/kineticist-sustained-impulses.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateImpulseSustainTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2490: skipping Sustain table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2490: impulse Sustain table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadImpulseSustainTable` has resolved. */
export function getImpulseSustainTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setImpulseSustainTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`; null otherwise (a changed text drops it). */
export function impulseSustainEntryFor(item, table = getImpulseSustainTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(String(item.system?.description?.value ?? ""));
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** Whether the actor still has the effect item `entry.effectId` (a live EmbeddedCollection or a plain array). */
export function ownEffectPresent(actor, entry) {
  try {
    if (!entry?.effectId) return false;
    const items = actor?.items;
    if (typeof items?.get === "function") return !!items.get(entry.effectId);
    return [...(items ?? [])].some((i) => i?.id === entry.effectId);
  } catch {
    return false;
  }
}

/**
 * After an impulse in the table applied its effect: writes the self-flagged sustaining record. `until` is the end of the kineticist's
 * next turn. False (and nothing written) for no entry or no created effect. Never throws.
 */
export async function recordImpulseUse(actor, combat, combatant, item, entry, effectItem) {
  try {
    if (!entry || !effectItem?.id || !combat?.id || !combatant?.id) return false;
    const slug = item?.slug ?? item?.system?.slug ?? entry.key;
    return await recordSustaining(actor, slug, {
      self: true, abilityName: item?.name ?? entry.name, actionName: "Sustain", abilitySlug: slug, itemId: item?.id ?? null,
      combatId: combat.id, sourceCombatantId: combatant.id, targets: [], roundsSustained: 0, maxRounds: entry.maxRounds,
      effectId: effectItem.id, until: endOfTargetsNextTurn(combat, combatant.id), usedAtWorldTime: globalThis.game?.time?.worldTime ?? 0,
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2490: could not record the impulse use:`, err?.message ?? err);
    return false;
  }
}
