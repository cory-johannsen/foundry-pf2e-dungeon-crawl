/**
 * #1733: the optional `Encounter:` block of a journal entry. A GM writes
 *
 *   Encounter:
 *   Traits: undead
 *   Creatures: Ghoul x2, Troll
 *   Loot: Healing Potion x2; 50 gp
 *
 * and "Generate encounter" opens the builder pre-filled from it. The reader keeps line breaks (ProseMirror HTML,
 * markdown or plain text all read the same), the parser splits the closed key list, `blockToSuggestion` validates
 * through #1719's `mapSuggestion`, and the resolvers look creatures and items up by exact name with an injected `api`.
 */
import { mapSuggestion } from "./journal-suggestion-map.mjs";
import { MAX_PINS_PER_FORCE, normalizePins } from "./encounter-pins.mjs";
import { addLootItem, lootRowFromDrop, normalizeLoot } from "./encounter-loot.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const BLOCK_REASON = "from the entry";
const LOOT_PACKS = ["pf2e.equipment-srd"];

const KEYS = {
  traits: "traits",
  exclude: "exclude",
  environment: "environment",
  boss: "boss",
  difficulty: "difficulty",
  creatures: "creatures",
  loot: "loot",
  "pay npc gear": "payNpcGear",
};
const LIST_SEPARATOR = { creatures: ", ", loot: "; " };

const ENTITIES = { "&nbsp;": " ", "&#160;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'" };

/**
 * Text lines of an entry page: block tags (`</p>`, `<br>`, `</li>`, `</div>`, headings, table rows) become line breaks, other
 * tags are dropped, entities decoded, whitespace collapsed per line, empty lines dropped. Markdown and plain text pass through.
 */
export function htmlToLines(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|ul|ol|tr|h[1-6]|blockquote|section)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:nbsp|#160|amp|lt|gt|quot|#39|apos);/g, (m) => ENTITIES[m])
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const KEY_LINE = /^([A-Za-z]+(?: [A-Za-z]+){0,2})\s*:\s*(.*)$/;
const MARKER = /^encounter\s*:$/i;

/**
 * The `Key: value` lines after the first `Encounter:` line, stopping at the first line that is not one. Null when the entry
 * has no marker; an empty array when it has one with nothing readable after it.
 */
export function findEncounterBlock(lines) {
  const list = Array.isArray(lines) ? lines : [];
  const at = list.findIndex((l) => MARKER.test(String(l).trim()));
  if (at < 0) return null;
  const block = [];
  for (const line of list.slice(at + 1)) {
    if (!KEY_LINE.test(line)) break;
    block.push(line);
  }
  return block;
}

/**
 * Raw strings by key (repeated list keys are joined), and the unknown keys as written. `keys` is the key table (#2406: a
 * `Force:` section passes its own); the default is the top block's and is unchanged.
 */
export function parseEncounterBlock(blockLines, keys = KEYS) {
  const fields = {};
  const unknownKeys = [];
  for (const line of Array.isArray(blockLines) ? blockLines : []) {
    const m = KEY_LINE.exec(line);
    if (!m) continue;
    const field = keys[m[1].toLowerCase().replace(/\s+/g, " ")];
    if (!field) {
      unknownKeys.push(m[1]);
      continue;
    }
    const value = m[2].trim();
    if (!value) continue;
    fields[field] = fields[field] ? `${fields[field]}${LIST_SEPARATOR[field] ?? ", "}${value}` : value;
  }
  return { fields, unknownKeys };
}

/** `Troll x2`, `Troll 2x`, `2x Troll`, `x2 Troll` -> count; a bare name is count 1. The marker needs whitespace around it. */
export function parseCountedName(text) {
  const t = String(text ?? "").trim();
  let m;
  if ((m = /^(\d+)\s*x\s+(.+)$/i.exec(t))) return { name: m[2].trim(), count: Number(m[1]) };
  if ((m = /^x\s*(\d+)\s+(.+)$/i.exec(t))) return { name: m[2].trim(), count: Number(m[1]) };
  if ((m = /^(.+?)\s+x\s*(\d+)$/i.exec(t))) return { name: m[1].trim(), count: Number(m[2]) };
  if ((m = /^(.+?)\s+(\d+)\s*x$/i.exec(t))) return { name: m[1].trim(), count: Number(m[2]) };
  return { name: t, count: 1 };
}

/** `Ghoul x2, Troll` -> `[{ name, count }]` (comma separated, so a name cannot contain a comma). */
export function parseCreatures(text) {
  return String(text ?? "")
    .split(",")
    .map((p) => parseCountedName(p))
    .filter((c) => c.name);
}

/** `Healing Potion x2; 50 gp; 3 sp` -> items with quantities and coins. A number without a known coin word is part of an item name. */
export function parseLoot(text) {
  const items = [];
  const coins = { pp: 0, gp: 0, sp: 0, cp: 0 };
  for (const part of String(text ?? "").split(";")) {
    const t = part.trim();
    if (!t) continue;
    const coin = /^(\d+)\s*(pp|gp|sp|cp)$/i.exec(t);
    if (coin) {
      coins[coin[2].toLowerCase()] += Number(coin[1]);
      continue;
    }
    const { name, count } = parseCountedName(t);
    if (name) items.push({ name, quantity: count });
  }
  return { items, coins };
}

const splitList = (s) => String(s ?? "").split(",").map((v) => v.trim()).filter(Boolean);
const YES = /^(yes|true|y)$/i;
const NO = /^(no|false|n)$/i;

/**
 * The block's parameters validated like #1719's service suggestion (`mapSuggestion`): traits and excluded traits against the
 * compendia's, environments against the known list, difficulty trivial to extreme, boss yes or no. An unknown value is dropped
 * and listed; a trait in both lists is dropped from both. Every kept value carries `reasonText`.
 */
export function blockToSuggestion(fields, { knownTraits = [], environments, reasonText = BLOCK_REASON } = {}) {
  const f = fields ?? {};
  const reasoned = (s) => splitList(s).map((value) => ({ value, reason: reasonText }));
  const preDropped = [];
  const response = {
    traits: reasoned(f.traits),
    excludeTraits: reasoned(f.exclude),
    environments: reasoned(f.environment),
    difficulty: f.difficulty ? { value: String(f.difficulty), reason: reasonText } : null,
    boss: null,
  };
  if (f.boss) {
    const b = String(f.boss).trim();
    if (YES.test(b)) response.boss = { value: true, reason: reasonText };
    else if (NO.test(b)) response.boss = { value: false, reason: reasonText };
    else preDropped.push(b);
  }
  const mapped = mapSuggestion(response, { knownTraits, ...(environments ? { environments } : {}) });
  return { prefill: mapped.prefill, reasons: mapped.reasons, dropped: [...mapped.dropped, ...preDropped] };
}

/** True only when the block's own validated values set traits, an environment, boss and difficulty (the service is then skipped). */
export function blockSetsAllParameters(suggestion) {
  const p = suggestion?.prefill;
  return !!p && p.traits?.length > 0 && p.environments?.length > 0 && p.boss !== null && p.boss !== undefined && !!p.difficulty;
}

/**
 * The service's suggestion under the block's: a field the block set replaces the service's for that field (its reasons too);
 * a field the block left unset keeps the service's. A trait on both sides' opposite lists is dropped from the service's side.
 */
export function mergePrefill(block, service) {
  const b = block?.prefill ?? {};
  const s = service?.prefill ?? {};
  const set = {
    traits: b.traits?.length > 0,
    excludeTraits: b.excludeTraits?.length > 0,
    environments: b.environments?.length > 0,
    difficulty: !!b.difficulty,
    boss: b.boss !== null && b.boss !== undefined,
  };
  const pick = (field) => (set[field] ? b[field] : s[field]);
  const prefill = {
    ...b,
    traits: pick("traits") ?? [],
    excludeTraits: pick("excludeTraits") ?? [],
    environments: pick("environments") ?? [],
    difficulty: pick("difficulty") ?? null,
    boss: set.boss ? b.boss : (s.boss ?? null),
  };
  const dropped = [...(block?.dropped ?? []), ...(service?.dropped ?? [])];
  for (const [mine, theirs, mineSet] of [["traits", "excludeTraits", set.traits], ["excludeTraits", "traits", set.excludeTraits]]) {
    if (!mineSet) continue;
    const clash = new Set(prefill[mine]);
    if (!set[theirs]) {
      const kept = prefill[theirs].filter((v) => !clash.has(v));
      for (const v of prefill[theirs]) if (clash.has(v)) dropped.push(v);
      prefill[theirs] = kept;
    }
  }
  const reasons = [
    ...(block?.reasons ?? []),
    ...(service?.reasons ?? []).filter((r) => !set[r.field] && (r.field !== "excludeTraits" || prefill.excludeTraits.includes(r.value)) && (r.field !== "traits" || prefill.traits.includes(r.value))),
  ];
  return { prefill, reasons, dropped };
}

/* ------------------------------------------------------------------------------------- resolvers (Task 2) */

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first index entry whose name is `name` (case-insensitive), through `lookup({ namePattern })`; null when none or the call throws. */
async function firstByName(lookup, name, extra = {}) {
  try {
    const found = await lookup({ namePattern: `^${escapeRegex(name)}$`, ...extra });
    return (Array.isArray(found) ? found : []).find((e) => String(e?.name ?? "").toLowerCase() === name.toLowerCase()) ?? null;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1733: looking up "${name}" failed:`, err?.message);
    return null;
  }
}

/**
 * Creatures by exact name (first match in compendium order). `pins` are normalized (counts summed per creature, at most
 * MAX_PINS_PER_FORCE distinct); a name not found goes to `missing`, names beyond the cap to `overCap`. Never throws.
 */
export async function resolveCreatures(list, api) {
  const resolved = [];
  const missing = [];
  for (const { name, count } of Array.isArray(list) ? list : []) {
    const hit = await firstByName((q) => api.findCreatures(q), name);
    if (!hit) {
      missing.push(name);
      continue;
    }
    resolved.push({ pack: hit.pack, id: hit.id, name: hit.name, level: hit.level, count });
  }
  const distinct = [];
  for (const r of resolved) if (!distinct.some((d) => d.pack === r.pack && d.id === r.id)) distinct.push(r);
  const overCap = distinct.slice(MAX_PINS_PER_FORCE).map((d) => d.name);
  return { pins: normalizePins(resolved), missing, overCap };
}

/**
 * The Loot section's record from parsed loot: items by exact name through `lootRowFromDrop` (the same row shape as a hand
 * drop), coins, and the "pay NPC gear" tick. A missing or unresolvable item goes to `missing`. Never throws.
 */
export async function resolveLoot(parsed, { api, resolveUuid, payNpcGear = false } = {}) {
  let loot = normalizeLoot({ coins: parsed?.coins, includeNpcGear: payNpcGear === true });
  const missing = [];
  for (const { name, quantity } of parsed?.items ?? []) {
    const hit = await firstByName((q) => api.findItems({ ...q, packs: LOOT_PACKS }), name);
    const row = hit ? await lootRowFromDrop({ type: "Item", uuid: `Compendium.${hit.pack}.Item.${hit.id}` }, resolveUuid) : null;
    if (!row) {
      missing.push(name);
      continue;
    }
    loot = addLootItem(loot, row.source, quantity);
  }
  return { loot, missing };
}
