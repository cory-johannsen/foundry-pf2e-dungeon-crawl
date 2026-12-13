/**
 * #2592: Cat Fall (pf2e 8.7.2 feats/skill/level-1/cat-fall.json, a general and skill feat, passive).
 * "Treat falls as 10 feet shorter. If you're an expert in Acrobatics, treat falls as 25 feet shorter and 50
 * feet if you're a master. If you're legendary in Acrobatics, you always land on your feet and don't take
 * damage, regardless of the distance of the fall."
 *
 * Foundry-light and import-free of the combat code: it reads the faller's feat and Acrobatics rank and returns
 * the argument `fallDamage(feet, opts)` (area-move.mjs) takes. The feat is pinned by slug and description hash;
 * a changed text disables the reduction and whispers the GM once.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const CAT_FALL = Object.freeze({ slug: "cat-fall", descriptionHash: "1f0d916ed87305" });

const NONE = Object.freeze({ reduction: 0, landsOnFeet: false });
/** Feet a fall is shortened by, per Acrobatics rank (prepared `skills.acrobatics.rank`, 0-4). */
const REDUCTION_BY_RANK = Object.freeze({ 1: 10, 2: 25, 3: 50 });
const LEGENDARY = 4;

const sluggify = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** The item's slug: a prepared pf2e item's `slug` getter, else `system.slug`, else its sluggified name (the pack shape). */
const slugOf = (item) => item?.slug ?? item?.system?.slug ?? sluggify(item?.name);

const isCatFallByName = (item) => item?.type === "feat" && slugOf(item) === CAT_FALL.slug;

/** Whether `item` is the Cat Fall feat with the reviewed text. */
export function isCatFall(item) {
  return isCatFallByName(item) && descriptionHash(item.system?.description?.value) === CAT_FALL.descriptionHash;
}

let driftWarned = false;
/** Test hook: forget that the drift warning was posted. */
export function resetCatFallDriftWarning() {
  driftWarned = false;
}

function warnDriftOnce() {
  if (driftWarned) return;
  driftWarned = true;
  const msg = "Cat Fall's text no longer matches the reviewed text, so the module ignores it for falls (#2592).";
  console.warn(`${MODULE_ID} | ${msg}`);
  try {
    const CM = globalThis.ChatMessage;
    CM?.create?.({ content: `<p>${msg}</p>`, whisper: CM.getWhisperRecipients?.("GM")?.map((u) => u.id) ?? [] })?.catch?.(() => {});
  } catch {
    /* the console warning stands */
  }
}

function itemsOf(actor) {
  try {
    return Array.from(actor?.items ?? []);
  } catch {
    return [];
  }
}

/**
 * The faller's Cat Fall adjustment: `{ reduction, landsOnFeet }` for `fallDamage`. All zero or false without
 * the feat, with a drifted text, with no actor or with an unreadable Acrobatics rank.
 */
export function catFallReduction(actor) {
  const feats = itemsOf(actor).filter(isCatFallByName);
  if (!feats.length) return NONE;
  if (!feats.some(isCatFall)) {
    warnDriftOnce();
    return NONE;
  }
  const rank = Number(actor?.skills?.acrobatics?.rank);
  if (!Number.isFinite(rank)) return NONE;
  if (rank >= LEGENDARY) return { reduction: 0, landsOnFeet: true };
  const reduction = REDUCTION_BY_RANK[Math.floor(rank)] ?? 0;
  return { reduction, landsOnFeet: false };
}
