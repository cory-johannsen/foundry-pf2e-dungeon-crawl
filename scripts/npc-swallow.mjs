/**
 * #1421: Swallow Whole. The compendium items (pf2e 8.7.2) are only "Size,
 * @Damage[...], Rupture N" plus a glossary pointer, so `parseSwallowWhole`
 * reads exactly that clean shape (and nothing else: extra clauses such as Bog
 * Rot or a venom return null) and the reviewed table
 * data/npc-swallow-whole.json pins each variant to its text by
 * `descriptionHash`; a changed text disables only that entry. This pure module
 * also holds the rules helpers: size and capacity (`swallowDecision`,
 * `swallowFull`), Rupture (`ruptureFrees`) and which attacks a swallowed
 * creature may make (`swallowedAttackLegal`).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { sizeRank } from "./area-move.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const SIZES = Object.freeze(["tiny", "small", "medium", "large", "huge", "gargantuan"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

const DAMAGE_RE = "@Damage\\[((?:[^\\[\\]]|\\[[^\\[\\]]*\\])+)\\](?:\\{[^}]*\\})?(?: damage)?";
const CLEAN_RE = new RegExp(
  `^\\s*<p>(Tiny|Small|Medium|Large|Huge|Gargantuan), ${DAMAGE_RE}, Rupture (\\d+)</p>\\s*(?:<hr />)?\\s*<p>@Localize\\[PF2E\\.NPC\\.Abilities\\.Glossary\\.SwallowWhole\\]</p>\\s*$`,
);

/** The damage types named inside an @Damage formula ("(2d6+7)[bludgeoning],2d6[acid]"). */
function damageTypesOf(formula) {
  return [...String(formula).matchAll(/\[([a-z-]+)\]/g)].map((m) => m[1]);
}

/**
 * Reads a clean Swallow Whole item: `{ size, damage, damageTypes, rupture }`,
 * or null when the text has any clause beyond "Size, damage, Rupture N" and
 * the glossary pointer.
 */
export function parseSwallowWhole(item) {
  const html = item?.system?.description?.value;
  if (typeof html !== "string") return null;
  const m = CLEAN_RE.exec(html);
  if (!m) return null;
  const damageTypes = damageTypesOf(m[2]);
  if (!damageTypes.length) return null;
  return { size: m[1].toLowerCase(), damage: m[2], damageTypes, rupture: Number(m[3]) };
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!SIZES.includes(e.size)) p.push(`size must be one of ${SIZES.join("/")}`);
  if (typeof e.damage !== "string" || !e.damage) p.push("damage required");
  if (!Array.isArray(e.damageTypes) || !e.damageTypes.length || !e.damageTypes.every((t) => typeof t === "string" && t)) p.push("damageTypes must be a non-empty list");
  if (!(Number.isInteger(e.rupture) && e.rupture > 0)) p.push("rupture must be a positive integer");
  if (e.capacity !== undefined && !(Number.isInteger(e.capacity) && e.capacity >= 1)) p.push("capacity must be an integer of at least 1");
  if (!Array.isArray(e.heldBy) || !e.heldBy.every((h) => typeof h === "string")) p.push("heldBy must be a list of strings");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate
 * entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateSwallowTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const key = `${e.name}|${e.descriptionHash}`;
    if (seen.has(key)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no
 * entries (no Swallow Whole is offered); failures are not cached. */
export async function loadSwallowTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-swallow-whole.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSwallowTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1421: skipping swallow-table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: swallow table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadSwallowTable` has resolved. */
export function getSwallowTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSwallowTable(entries) {
  TABLE_CACHE = entries;
}

/** The first table entry whose item `actor` holds with a matching description
 * hash: `{ entry, item }`, or null. */
export function swallowEntryFor(actor, table) {
  if (!actor || !Array.isArray(table) || !table.length) return null;
  for (const item of Array.from(actor.items ?? [])) {
    const entry = table.find((e) => e.name === item?.name && e.descriptionHash === descriptionHash(item?.system?.description?.value));
    if (entry) return { entry, item };
  }
  return null;
}

/** Whether the swallower holds as many creatures as it can: at `capacity`
 * (default 1), or holding one of the listed maximum size. */
export function swallowFull({ swallowedSizes = [], size, capacity = 1 } = {}) {
  if (swallowedSizes.length >= capacity) return true;
  const max = sizeRank(size);
  return swallowedSizes.some((s) => sizeRank(s) >= max);
}

/** May a creature of `targetSize` be swallowed? `{ ok, reason? }`. */
export function swallowDecision({ size, targetSize, swallowedSizes = [], capacity = 1 } = {}) {
  if (!SIZES.includes(targetSize)) return { ok: false, reason: "the target's size is unreadable" };
  if (sizeRank(targetSize) > sizeRank(size)) return { ok: false, reason: `the target's size is over ${size}` };
  if (swallowFull({ swallowedSizes, size, capacity })) return { ok: false, reason: "the swallower cannot hold another creature" };
  return { ok: true };
}

/** Rupture: one hit (a single attack or spell) of piercing or slashing damage
 * totalling at least the Rupture value frees the swallowed creature. */
export function ruptureFrees({ damageTypes = [], amount, rupture } = {}) {
  if (!(Number(amount) > 0) || !(Number(rupture) > 0)) return false;
  if (!damageTypes.some((t) => t === "piercing" || t === "slashing")) return false;
  return Number(amount) >= Number(rupture);
}

/** A swallowed creature may attack only with unarmed attacks or weapons of
 * light Bulk or less (pf2e stores light Bulk as 0.1). */
export function swallowedAttackLegal(item) {
  if (!item) return false;
  if (item.type !== "weapon") return true;
  const bulk = Number(item.system?.bulk?.value ?? 0);
  return Number.isFinite(bulk) && bulk <= 0.1;
}
