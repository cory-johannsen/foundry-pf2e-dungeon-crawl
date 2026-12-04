/**
 * #1422: recognizing a magical-darkness SPELL AREA at a point, the minimum
 * Overwhelming Light needs ("enters an area of magical darkness or begins its
 * turn in an area of magical darkness"; Monster Core, shining child). #1424
 * extends this (GM-placed darkness Regions, light levels, vision); keep the
 * `findMagicalDarknessAt(scene, point) -> { name, rank, dc, remove } | null`
 * contract stable.
 *
 * What a placed spell area looks like (captured live for #1422, see
 * docs/superpowers/notes/2026-12-02-darkness-area-origin-flags.md): a Region
 * (not a MeasuredTemplate) with no Template behavior and
 * `flags.pf2e.origin = { name, slug, traits[], actor (actor UUID string),
 * uuid (item UUID string), type, castRank, rollOptions[] }`. So:
 *  - darkness: `origin.traits` contains "darkness" (Darkness, Deeper Darkness
 *    and anything else with the trait), and `origin.type` is "spell";
 *  - rank: `origin.castRank`, else the `origin:item:rank:N` roll option, else
 *    the spell item's level (a spell's counteract rank is its rank, which is
 *    its level -- NOT half the level, that is for non-spell effects);
 *  - DC: the caster's spellcasting-entry statistic DC for that spell:
 *    actor UUID -> spell item -> `item.spellcasting.statistic.dc.value`. It is
 *    not on the Region. NOT exercised live (the capture actor had no
 *    spellcasting entry): needs live verification on a real caster. Any
 *    unresolved step gives `dc: null` and the caller does nothing.
 */
import { counteractRank } from "./counteract.mjs";

const RANK_OPTION = /^origin:item:rank:(\d+)$/;

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);

/** `fromUuidSync` at call time (a Foundry global; tests stub it). */
function resolveSync(uuid) {
  try {
    return typeof globalThis.fromUuidSync === "function" && uuid ? (globalThis.fromUuidSync(uuid) ?? null) : null;
  } catch {
    return null;
  }
}

function rankOf(origin, item) {
  if (Number.isFinite(origin.castRank)) return counteractRank({ rank: origin.castRank });
  for (const option of origin.rollOptions ?? []) {
    const m = RANK_OPTION.exec(option);
    if (m) return counteractRank({ rank: Number(m[1]) });
  }
  const level = item?.system?.level?.value ?? item?.level;
  return Number.isFinite(level) ? counteractRank({ rank: level }) : null;
}

function spellDcOf(item) {
  const dc = item?.spellcasting?.statistic?.dc?.value;
  return Number.isFinite(dc) ? dc : null;
}

/**
 * Every darkness-trait spell area whose shape contains `point` (`{x, y,
 * elevation?}` in scene pixels), as `{ id, name, rank, dc, remove }` in scene
 * order. `id` lets a caller tell one area from another (entered vs. already
 * inside); `findMagicalDarknessAt` drops it.
 */
export function findMagicalDarknessAreasAt(scene, point) {
  const found = [];
  for (const region of listOf(scene?.regions)) {
    try {
      const origin = region?.flags?.pf2e?.origin;
      if (!origin || !Array.isArray(origin.traits) || !origin.traits.includes("darkness")) continue;
      if (origin.type !== undefined && origin.type !== "spell") continue;
      if (!region.testPoint?.(point)) continue;
      const actor = resolveSync(origin.actor);
      const item = actor ? resolveSync(origin.uuid) ?? actor.items?.get?.(String(origin.uuid ?? "").split(".").pop()) ?? null : null;
      const rank = rankOf(origin, item);
      const dc = rank == null ? null : spellDcOf(item);
      found.push({
        id: region.id ?? region.name ?? null,
        name: origin.name ?? region.name ?? "magical darkness",
        rank: rank ?? 0,
        dc,
        remove: async () => region.delete(),
      });
    } catch (err) {
      console.warn("pf2e-dungeon-crawl | #1422: ignoring an unreadable spell area:", err?.message ?? err);
    }
  }
  return found;
}

/**
 * The magical-darkness spell area at `point`, or `null`: `{ name, rank, dc,
 * remove }`. With several overlapping areas the first whose DC resolves wins
 * (else the first). `remove()` deletes the area (rejects on failure so the
 * executor can tell the GM).
 */
export function findMagicalDarknessAt(scene, point) {
  const areas = findMagicalDarknessAreasAt(scene, point);
  const pick = areas.find((a) => a.dc != null) ?? areas[0];
  if (!pick) return null;
  const { name, rank, dc, remove } = pick;
  return { name, rank, dc, remove };
}
