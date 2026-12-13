/**
 * #1774: which obscuring clouds (Ink Cloud) cover a point. A cloud is a #984
 * zone Region whose zone flag carries `obscuring: { blocksSight }` (see
 * prose-zones.mjs). It only works in water, so a point counts only while the
 * terrain there is water. light-adapter.mjs feeds the result into
 * `visibilityBetween`; the rule that turns it into "hidden" is
 * `obscuringVisibility` in light-model.mjs.
 */
import { terrainAt as defaultTerrainAt } from "./terrain.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);
const zoneFlag = (region) => region?.getFlag?.(MODULE_ID, "zone") ?? region?.flags?.[MODULE_ID]?.zone ?? null;

/**
 * `[{ regionId, blocksSight }]` for every cloud Region containing `point`
 * (`{x, y, elevation}`) while the point is on water terrain. Unreadable
 * Regions are skipped; never throws.
 */
export function obscuringCloudsAt(scene, point, { terrainAt = defaultTerrainAt } = {}) {
  try {
    const clouds = [];
    for (const region of listOf(scene?.regions)) {
      try {
        const obscuring = zoneFlag(region)?.obscuring;
        if (!obscuring || !region.testPoint(point)) continue;
        clouds.push({ regionId: region.id, blocksSight: obscuring.blocksSight === true });
      } catch {
        // an unreadable Region is skipped
      }
    }
    if (!clouds.length) return [];
    return terrainAt(scene, point).kinds.has("water") ? clouds : [];
  } catch {
    return [];
  }
}

/**
 * #1965: `[{ regionId }]` for every zone Region containing `point` whose zone
 * flag has `concealsWithin === true` (Sanguine Rain). Unlike a cloud there is
 * no terrain test. Unreadable Regions are skipped; never throws.
 */
export function concealingZonesAt(scene, point) {
  try {
    const zones = [];
    for (const region of listOf(scene?.regions)) {
      try {
        if (zoneFlag(region)?.concealsWithin !== true || !region.testPoint(point)) continue;
        zones.push({ regionId: region.id });
      } catch {
        // an unreadable Region is skipped
      }
    }
    return zones;
  } catch {
    return [];
  }
}
