/**
 * #973: queries Foundry scene Regions for terrain, merging THREE difficulty
 * sources -- PF2e's `environmentFeature` behavior (`system.terrain.difficult`
 * 0/1/2), Foundry core's native `modifyMovementCost` behavior (per-action
 * `difficulties: {walk, fly, swim, burrow, ...}` multipliers), and this
 * module's own kind-only Terrain behavior (passability categories a plain
 * multiplier cannot express, plus zone parameters from #984). Its only
 * Foundry surface is `region.testPoint`, called with the object form
 * `{x, y, elevation}` (passing elevation separately silently returns false,
 * see nearestHazardousRegionPoint).
 */

export const TERRAIN_BEHAVIOR_TYPE = "pf2e-dungeon-crawl.terrain";
export const TERRAIN_KINDS = Object.freeze(["water", "lava", "chasm", "rubble", "stone", "climbable", "ceiling", "uneven", "forest", "forbidden"]);

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);

/** Native modifyMovementCost `difficulties` use the mover's action names. */
const NATIVE_ACTION = { land: "walk", climb: "walk", walk: "walk", fly: "fly", swim: "swim", burrow: "burrow" };

function difficultyFromMultiplier(multiplier) {
  if (typeof multiplier !== "number" || !(multiplier > 1)) return 0;
  return Math.min(2, Math.ceil(multiplier - 1));
}

function pf2eDifficult(system) {
  const d = system?.terrain?.difficult;
  const n = typeof d === "number" ? d : d?.value;
  return typeof n === "number" ? Math.min(2, Math.max(0, n)) : 0;
}

const TERRAIN_BEHAVIOR_TYPES = new Set([TERRAIN_BEHAVIOR_TYPE, "environmentFeature", "modifyMovementCost"]);
const isTerrainBehavior = (b) => !b.disabled && TERRAIN_BEHAVIOR_TYPES.has(b.type);

/** Regions with at least one enabled terrain behavior that contain `point`. */
function regionsAffecting(scene, point) {
  return listOf(scene?.regions).filter((r) => {
    try {
      return listOf(r.behaviors).some(isTerrainBehavior) && r.testPoint(point);
    } catch {
      return false;
    }
  });
}

/**
 * Terrain at `point` (`{x, y, elevation}`): `{ kinds, difficulty, zones }`.
 * `kinds` is the union of module Terrain kinds; `difficulty` is the MAXIMUM
 * across the three sources (0 none, 1 difficult, 2 greater difficult);
 * `zones` lists each module Terrain behavior's own parameters
 * (`{kind, balanceDC, appliesToModes, excludeSourceTokenId, submerged}`) for
 * mode-scoped queries. `mode` (land/fly/swim/burrow/climb) selects which
 * native `modifyMovementCost` field applies; omitted, native difficulty is
 * not considered. A malformed (unknown-kind) module behavior is ignored.
 */
export function terrainAt(scene, point, mode = null) {
  const kinds = new Set();
  const zones = [];
  let difficulty = 0;
  for (const region of regionsAffecting(scene, point)) {
    for (const behavior of listOf(region.behaviors)) {
      if (behavior.disabled) continue;
      const system = behavior.system;
      if (behavior.type === TERRAIN_BEHAVIOR_TYPE) {
        if (!TERRAIN_KINDS.includes(system?.kind)) {
          console.warn(`pf2e-dungeon-crawl | #973: ignoring Terrain behavior with unknown kind "${system?.kind}"`);
          continue;
        }
        kinds.add(system.kind);
        zones.push({
          kind: system.kind,
          // #1843: which Region the zone came from, so a mover starting inside a forbidden zone may leave it.
          ...(region.id ? { regionId: region.id } : {}),
          balanceDC: system.balanceDC ?? null,
          appliesToModes: system.appliesToModes?.length ? [...system.appliesToModes] : null,
          excludeSourceTokenId: system.excludeSourceTokenId ?? null,
          // #1762: only present on a zone that carries them, so other zones read as before.
          ...(system.levels ? { levels: Object.fromEntries(Object.entries(system.levels).filter(([, v]) => typeof v === "number")) } : {}),
          ...(system.exemptIfSpeed ? { exemptIfSpeed: system.exemptIfSpeed } : {}),
          // #1702: only present on an enemy-only zone.
          ...(system.enemyOnlyOfTokenId ? { enemyOnlyOfTokenId: system.enemyOnlyOfTokenId } : {}),
          // #1201: only a water zone can be submerged.
          submerged: system.kind === "water" && system.submerged === true,
        });
        difficulty = Math.max(difficulty, typeof system.difficult === "number" ? system.difficult : 0);
      } else if (behavior.type === "environmentFeature") {
        difficulty = Math.max(difficulty, pf2eDifficult(system));
      } else if (behavior.type === "modifyMovementCost" && mode) {
        difficulty = Math.max(difficulty, difficultyFromMultiplier(system?.difficulties?.[NATIVE_ACTION[mode] ?? mode]));
      }
    }
  }
  return { kinds, difficulty, zones };
}

/**
 * `null` when the scene has no Region carrying an enabled terrain behavior
 * (module Terrain, PF2e environmentFeature, native modifyMovementCost) -- the
 * fast path every caller must treat as "no terrain, pathing unchanged".
 * Otherwise `{ at(cell, elevation, mode) }` for a `{gx, gy}` cell, cached per
 * (cell, elevation, mode) for the life of the context (one planning pass).
 */
export function makeTerrainContext(scene, gridSize) {
  let hasAny = false;
  try {
    hasAny = listOf(scene?.regions).some((r) => listOf(r.behaviors).some(isTerrainBehavior));
  } catch {
    return null;
  }
  if (!hasAny) return null;
  const cache = new Map();
  return {
    at(cell, elevation = 0, mode = null) {
      const k = `${cell.gx},${cell.gy},${elevation},${mode}`;
      let hit = cache.get(k);
      if (!hit) {
        const point = { x: cell.gx * gridSize + gridSize / 2, y: cell.gy * gridSize + gridSize / 2, elevation };
        hit = terrainAt(scene, point, mode);
        cache.set(k, hit);
      }
      return hit;
    },
  };
}
