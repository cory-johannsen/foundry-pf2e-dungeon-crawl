/**
 * #1935: pure logic for the "Scene marker" Region behavior -- a GM-drawn Region
 * labelled with a kebab-case slug (`wax-cauldron`, `cradle-of-lamashtu`) that an
 * NPC ability's `inMarker` requirement looks for. Its only Foundry surface is
 * `region.testPoint({x, y, elevation})` (the object form, like terrain.mjs).
 */

export const SCENE_MARKER_BEHAVIOR_TYPE = "pf2e-dungeon-crawl.sceneMarker";
export const SCENE_MARKER_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);

/** Slugs of the region's enabled scene marker behaviors; unreadable gives []. */
export function markerSlugsOf(region) {
  try {
    const slugs = [];
    for (const b of listOf(region?.behaviors)) {
      if (b?.disabled || b?.type !== SCENE_MARKER_BEHAVIOR_TYPE) continue;
      const slug = b.system?.slug;
      if (typeof slug === "string" && slug) slugs.push(slug);
    }
    return slugs;
  } catch {
    return [];
  }
}

/** The scene's Regions carrying the slug. */
export function markerRegionsOf(scene, slug) {
  try {
    return listOf(scene?.regions).filter((r) => markerSlugsOf(r).includes(slug));
  } catch {
    return [];
  }
}

/**
 * True when any cell of the token's footprint (centre point of each square) is
 * inside a Region carrying `slug`; with `adjacent` also any cell of the ring one
 * square out. Never guesses: a missing token, grid size or testPoint, or a throw, is false.
 */
export function tokenInMarker(token, regions, slug, { adjacent = false, gridSize } = {}) {
  try {
    if (!token || !(gridSize > 0)) return false;
    const candidates = listOf(regions).filter((r) => markerSlugsOf(r).includes(slug));
    if (!candidates.length) return false;
    const w = Math.max(1, Math.round(Number(token.width) || 1));
    const h = Math.max(1, Math.round(Number(token.height) || 1));
    const x0 = Number(token.x);
    const y0 = Number(token.y);
    if (!Number.isFinite(x0) || !Number.isFinite(y0)) return false;
    const elevation = Number(token.elevation) || 0;
    const pad = adjacent ? 1 : 0;
    for (let i = -pad; i < w + pad; i++) {
      for (let j = -pad; j < h + pad; j++) {
        const point = { x: x0 + (i + 0.5) * gridSize, y: y0 + (j + 0.5) * gridSize, elevation };
        for (const r of candidates) {
          if (typeof r.testPoint !== "function") continue;
          if (r.testPoint(point)) return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

const NOTED = new Set();

/** Test seam: forgets which (scene, slug) pairs were already reported. */
export function resetMarkerNotes() {
  NOTED.clear();
}

/**
 * The `inMarker` requirement: `{ slug, adjacent? }` holds when `token` stands in (or, with `adjacent`, beside)
 * a Region of `scene` carrying the slug. A scene with no such Region, or an unreadable scene or token, is false
 * (never a guessed location); the first time per scene and slug that no Region exists, `note({ slug, sceneId })`
 * is called so the GM learns which marker the ability needs. `note` never throws into the caller.
 */
export function inMarkerHolds(predicate, { scene, token, note } = {}) {
  try {
    const slug = predicate?.slug;
    if (typeof slug !== "string" || !slug || !scene) return false;
    const regions = markerRegionsOf(scene, slug);
    if (!regions.length) {
      const id = scene.id ?? scene.uuid ?? "scene";
      const key = `${id}|${slug}`;
      if (!NOTED.has(key)) {
        NOTED.add(key);
        try {
          note?.({ slug, sceneId: id, sceneName: scene.name ?? null });
        } catch {
          /* a failed note never blocks the check */
        }
      }
      return false;
    }
    return tokenInMarker(token, regions, slug, { adjacent: predicate.adjacent === true, gridSize: scene.grid?.size });
  } catch {
    return false;
  }
}
