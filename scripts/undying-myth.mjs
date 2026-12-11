/**
 * #1675: Undying Myth. This pure module holds the NPC Mythic Point helpers
 * and the reviewed heal table (data/npc-undying-myth.json, each entry pinned
 * to its item text by `descriptionHash`; a changed text disables that entry). It does not
 * loosen `mythic-points.mjs`: that module's helpers are character-only and its
 * existing callers rely on that.
 *
 * NPC Mythic Point store. pf2e 8.7.2 (`pf2e.mjs` ~line 37858) derives an NPC's
 * `system.resources.mythicPoints` as `{ value: stored ?? 3, max: 3 if the actor
 * has the "mythic" trait else 0 }`. There is no NPCSystemData schema class and
 * `template.json` does not declare `mythicPoints`, so an NPC's `system` is a
 * free-form object and a stored `value` should persist. That was NOT verified
 * against a live world when this was written (the live persistence check is
 * left to the verifier). So `spendAllNpcMythic` writes the field, then re-reads
 * the actor; if the value did not stick it records the spend in the module flag
 * `flags.pf2e-dungeon-crawl.mythicSpent`, which `npcMythicPoints` subtracts
 * from the derived value and `resetNpcMythicSpent(combat)` clears at combat
 * end. Callers never see which store was used.
 */

import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const PATH = "system.resources.mythicPoints.value";
const FLAG_PATH = `flags.${MODULE_ID}.mythicSpent`;
const FLAG_UNSET_PATH = `flags.${MODULE_ID}.-=mythicSpent`;

function spentFlag(actor) {
  const n = Number(actor?.flags?.[MODULE_ID]?.mythicSpent);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * `{ value, max }` for an NPC with a Mythic Point pool (max > 0): the derived
 * value clamped to 0..max, minus any `mythicSpent` flag. Null for a character
 * (those keep `mythic-points.mjs`), a non-mythic NPC and anything else.
 */
export function npcMythicPoints(actor) {
  if (actor?.type !== "npc") return null;
  const res = actor.system?.resources?.mythicPoints;
  const max = Number(res?.max);
  if (!Number.isFinite(max) || max <= 0) return null;
  const raw = Number(res?.value);
  const stored = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), max) : 0;
  return { value: Math.max(0, stored - spentFlag(actor)), max };
}

/** Whether `actor` is a mythic NPC holding at least 1 point. */
export function canSpendAllNpcMythic(actor) {
  const pts = npcMythicPoints(actor);
  return !!pts && pts.value >= 1;
}

/**
 * Spends every point. Resolves `{ before, after: 0 }`, or null when the actor
 * has none (no write). A failed write rejects and nothing was spent. Writes the
 * system field first and re-reads; if the points did not drop to 0 (the derived
 * value snapped back) the rest is recorded in the `mythicSpent` flag.
 */
export async function spendAllNpcMythic(actor) {
  const pts = npcMythicPoints(actor);
  if (!pts || pts.value < 1) return null;
  const before = pts.value;
  await actor.update({ [PATH]: 0 });
  const left = npcMythicPoints(actor)?.value ?? 0;
  if (left > 0) await actor.update({ [FLAG_PATH]: spentFlag(actor) + left });
  return { before, after: 0 };
}

/** Clears the fallback `mythicSpent` flag on every combatant actor that has one. Never throws. */
export async function resetNpcMythicSpent(combat) {
  for (const c of Array.from(combat?.combatants ?? [])) {
    const actor = c?.actor;
    if (!actor || !spentFlag(actor)) continue;
    try {
      await actor.update({ [FLAG_UNSET_PATH]: null });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1675: could not reset mythicSpent on ${actor.name ?? actor.id}:`, err?.message ?? err);
    }
  }
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!/^undying-myth\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be undying-myth|<creature-slug>");
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (typeof e.reviewer !== "string" || !e.reviewer) p.push("reviewer required");
  const h = e.heal;
  if (!isObj(h)) p.push("heal required");
  else if (h.shape === "fixed") {
    if (!(Number.isInteger(h.amount) && h.amount > 0)) p.push("heal.amount must be a positive integer for shape fixed");
  } else if (h.shape === "halfMax") {
    if (h.amount !== undefined) p.push("heal.amount is not allowed for shape halfMax");
  } else p.push("heal.shape must be fixed or halfMax");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate
 * entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateUndyingMythTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no
 * entries (no Undying Myth is offered); failures are not cached. */
export async function loadUndyingMythTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-undying-myth.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateUndyingMythTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1675: skipping undying-myth table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1675: undying-myth table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadUndyingMythTable` has resolved. */
export function getUndyingMythTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setUndyingMythTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry whose name and description hash match `item`, or null. */
export function undyingMythEntryFor(item, table) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * The HP an entry recovers for `actor`: `fixed` the amount; `halfMax`
 * `floor(max HP / 2)`. Null when it cannot be resolved (no positive max HP, a
 * zero result, an unknown shape), so the entry is not offered.
 */
export function undyingMythHeal(entry, actor) {
  const h = entry?.heal;
  if (h?.shape === "fixed") return Number.isInteger(h.amount) && h.amount > 0 ? h.amount : null;
  if (h?.shape === "halfMax") {
    const max = Number(actor?.system?.attributes?.hp?.max);
    if (!Number.isFinite(max) || max <= 0) return null;
    const half = Math.floor(max / 2);
    return half >= 1 ? half : null;
  }
  return null;
}

/** Item names that are Undying Myth: the plain name and Yig's "(Mythic) Undying Myth". */
export const UNDYING_MYTH_NAME = /^(?:\(Mythic\) )?Undying Myth\b/i;

/** Undying Myth is a FREE action, so `reactionItemsFor` (reaction items only)
 * never returns it; it is located here by name. */
function undyingMythItems(actor) {
  return Array.from(actor?.items ?? []).filter((i) => i?.type === "action" && UNDYING_MYTH_NAME.test(i.name ?? ""));
}

/** Whether `actor` carries any Undying Myth item (before the table is needed). */
export function hasUndyingMythItem(actor) {
  return undyingMythItems(actor).length > 0;
}

/**
 * The Undying Myth `actor` could use right now, or null: a mythic NPC with at
 * least 1 point, an item whose reviewed table entry resolves, and a resolvable
 * heal against a positive max HP. Pure: no writes.
 */
export function undyingMythOffer(actor, table = getUndyingMythTable()) {
  if (!actor || actor.type !== "npc" || !canSpendAllNpcMythic(actor)) return null;
  const maxHp = Number(actor.system?.attributes?.hp?.max);
  if (!Number.isFinite(maxHp) || maxHp <= 0) return null;
  for (const item of undyingMythItems(actor)) {
    const entry = undyingMythEntryFor(item, table);
    if (!entry) continue;
    const amount = undyingMythHeal(entry, actor);
    if (amount != null) return { item, entry, amount, maxHp };
  }
  return null;
}

/**
 * Uses Undying Myth: spends all Mythic Points, raises HP to
 * `min(max, current + amount)` and posts one chat line. Resolves
 * `{ cancelled: true }`, or `{ cancelled: false }` when not offered or on any
 * failure (the creature then dies normally). Never throws. Does not touch the
 * creature's reaction.
 */
export async function useUndyingMyth(actor, name) {
  try {
    const offer = undyingMythOffer(actor);
    if (!offer) return { cancelled: false };
    const spent = await spendAllNpcMythic(actor);
    if (!spent) return { cancelled: false };
    const current = Math.max(0, Number(actor.system?.attributes?.hp?.value) || 0);
    await actor.update({ "system.attributes.hp.value": Math.min(offer.maxHp, current + offer.amount) });
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    await ChatMessage.create({ content: game.i18n.format("PF2EDC.Dungeon.Combat.UndyingMythChat", { name: esc(name ?? actor.name) }) });
    return { cancelled: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #1675: Undying Myth failed:`, err?.message ?? err);
    return { cancelled: false };
  }
}
