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
import { originRank, flaggedDarknessLightsAt } from "./light-adapter.mjs";

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);

/** `fromUuidSync` at call time (a Foundry global; tests stub it). */
function resolveSync(uuid) {
  try {
    return typeof globalThis.fromUuidSync === "function" && uuid ? (globalThis.fromUuidSync(uuid) ?? null) : null;
  } catch {
    return null;
  }
}

function spellDcOf(item) {
  const dc = item?.spellcasting?.statistic?.dc?.value;
  return Number.isFinite(dc) ? dc : null;
}

/**
 * #1594: the rank and caster DC of the spell that placed `region` (its
 * `flags.pf2e.origin`, shared by darkness and fire spell areas), as `{ name,
 * rank, dc }`; `null` when the Region carries no origin. `rank` and `dc` are
 * null when a step cannot be resolved. The trait and type filters stay with
 * the caller.
 */
export function resolveSpellOrigin(region) {
  const origin = region?.flags?.pf2e?.origin;
  if (!origin || typeof origin !== "object") return null;
  const actor = resolveSync(origin.actor);
  const item = actor ? resolveSync(origin.uuid) ?? actor.items?.get?.(String(origin.uuid ?? "").split(".").pop()) ?? null : null;
  const rank = originRank(origin, item);
  return { name: origin.name ?? region.name ?? null, rank, dc: rank == null ? null : spellDcOf(item) };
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
      const resolved = resolveSpellOrigin(region);
      const rank = resolved?.rank ?? null;
      const dc = resolved?.dc ?? null;
      found.push({
        id: region.id ?? region.name ?? null,
        name: resolved?.name ?? "magical darkness",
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
 * The magical darkness at `point`, or `null`: `{ name, rank, dc, remove }`.
 * A darkness-trait spell area wins (with several overlapping the first whose
 * DC resolves, else the first); failing that (#1424) a GM-placed native
 * ambient light flagged Magical with negative luminosity counts, with `dc:
 * null` (no spell DC, so Overwhelming Light is not offered) and a `remove`
 * that deletes the light document. `remove()` rejects on failure so the
 * executor can tell the GM.
 */
export function findMagicalDarknessAt(scene, point) {
  const areas = findMagicalDarknessAreasAt(scene, point);
  const pick = areas.find((a) => a.dc != null) ?? areas[0];
  if (pick) {
    const { name, rank, dc, remove } = pick;
    return { name, rank, dc, remove };
  }
  try {
    const light = flaggedDarknessLightsAt(scene, point)[0];
    if (!light) return null;
    return {
      name: "magical darkness",
      rank: light.rank ?? 0,
      dc: null,
      remove: async () => light.ref.delete(),
    };
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #1424: ignoring an unreadable darkness light:", err?.message ?? err);
    return null;
  }
}
