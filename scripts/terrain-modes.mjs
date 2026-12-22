/**
 * #973: the closed per-mode passability/cost table -- pure, reads only the
 * plain `{kinds, difficulty, zones}` shape terrainAt produces. A cost is a
 * number of movement units (1 normally, more for difficult terrain) or
 * `Infinity` when the mode cannot enter the cell.
 */

import { walksOnWater, walksOnLiquid } from "./water-walking.mjs";

/** Per mode: the kinds that bar entry, and whether generic difficult terrain
 * (PF2e environmentFeature / native modifyMovementCost / rubble / uneven)
 * costs extra. `swim` is special-cased: only water is enterable. */
export const MODE_RULES = Object.freeze({
  // #1843: `forbidden` (a GM-drawn solid art-only area) bars every mode; see forbiddenRegionIds.
  land: { blockedBy: ["water", "lava", "chasm", "climbable", "forbidden"], difficult: true },
  climb: { blockedBy: ["water", "lava", "chasm", "forbidden"], difficult: true, enterableIf: "climbable" },
  fly: { blockedBy: ["ceiling", "forbidden"], difficult: false },
  swim: { blockedBy: ["forbidden"], difficult: false, onlyIn: "water" },
  burrow: { blockedBy: ["stone", "forbidden"], difficult: false },
});

const TERRAIN_FEATURES_ON_GROUND = new Set(["land", "climb"]);

/** The real pf2e shape is `system.movement.terrain.difficult.ignored` /
 * `.greater.ignored`: arrays of `{environment, feature}` where
 * `all`/`all` means "ignores every difficult terrain". A bare `true` is
 * accepted too. */
function ignoresAll(ignored) {
  if (ignored === true) return true;
  return Array.isArray(ignored) && ignored.some((e) => e?.environment === "all" && e?.feature === "all");
}

function actorIgnores(actor, severity) {
  const terrain = actor?.system?.movement?.terrain;
  const normal = ignoresAll(terrain?.difficult?.ignored);
  const greater = ignoresAll(terrain?.greater?.ignored);
  return { normal, greater, severity };
}

/** Extra movement units a difficulty level costs this actor (PF2e: greater
 * difficult terrain costs 2 extra; an actor that ignores difficult terrain
 * but not greater treats greater as plain difficult). */
function difficultExtra(actor, level) {
  if (!(level > 0)) return 0;
  const { normal, greater } = actorIgnores(actor);
  if (level >= 2) {
    if (greater) return 0;
    return normal ? 1 : 2;
  }
  return normal || greater ? 0 : 1;
}

/** #1762: does `actor` really have a Speed of `type` (`land` is `speed.value`,
 * the rest are `speed.otherSpeeds[].type`)? */
function hasRealSpeed(actor, type) {
  const speed = actor?.system?.attributes?.speed;
  if (type === "land") return Number(speed?.value) > 0;
  return Array.isArray(speed?.otherSpeeds) && speed.otherSpeeds.some((s) => s?.type === type);
}

/** #1843: ids of the forbidden Regions covering any square of the `footprint` at `cell` (empty with no cell). */
function forbiddenRegionsUnder(terrainContext, cell, footprint, elevation, mode = null) {
  const ids = new Set();
  if (!cell) return ids;
  for (let fx = 0; fx < footprint.gw; fx += 1) {
    for (let fy = 0; fy < footprint.gh; fy += 1) {
      try {
        for (const zone of terrainContext.at({ gx: cell.gx + fx, gy: cell.gy + fy }, elevation, mode).zones ?? []) {
          if (zone.kind === "forbidden" && zone.regionId) ids.add(zone.regionId);
        }
      } catch { /* a failed read leaves nothing exempt */ }
    }
  }
  return ids;
}

/**
 * #1843: `(cell, fp?) => boolean`, true when any square of the footprint at `cell` lies in a forbidden
 * zone. A placement site (teleport, summon, carry, swallow exit) calls it bare; a forced move passes
 * `startCell` so the zone(s) the creature already stands in do not bar it. A failed read is not forbidden.
 */
export function forbiddenZoneCheck(terrainContext, elevation = 0, { startCell = null, footprint = { gw: 1, gh: 1 } } = {}) {
  const startZones = forbiddenRegionsUnder(terrainContext, startCell, footprint, elevation);
  return (cell, fp = footprint) => {
    for (let fx = 0; fx < fp.gw; fx += 1) {
      for (let fy = 0; fy < fp.gh; fy += 1) {
        try {
          for (const zone of terrainContext.at({ gx: cell.gx + fx, gy: cell.gy + fy }, elevation).zones ?? []) {
            if (zone.kind === "forbidden" && !(zone.regionId && startZones.has(zone.regionId))) return true;
          }
        } catch { /* a failed read is not forbidden */ }
      }
    }
    return false;
  };
}

/**
 * `(cell) => cost` for a mover in `mode` at `elevation`. `terrainContext` is
 * makeTerrainContext's result (never null here -- callers pass nothing in a
 * terrain-free scene). `options.tokenId` identifies the mover so a zone can
 * exclude its own source; `options.footprint` ({gw, gh}) makes a large
 * mover pay the worst cost under any square it occupies. A terrain read
 * that throws yields plain floor (cost 1). #1702: `options.isEnemyOf(tokenId)` says whether the
 * mover is an enemy of that token; a zone with `enemyOnlyOfTokenId` is skipped for a mover that is
 * not (and applies to everyone when `isEnemyOf` is not supplied).
 */
export function buildCellCost(terrainContext, mode, actor, elevation, { tokenId = actor?.tokenId ?? null, footprint = { gw: 1, gh: 1 }, isEnemyOf = null, startCell = null } = {}) {
  const rules = MODE_RULES[mode] ?? MODE_RULES.land;
  const startZones = forbiddenRegionsUnder(terrainContext, startCell, footprint, elevation, mode);
  // #3258: a creature that walks on water treats `water` as ordinary ground in a land move; lava, chasms and the rest stay barred, and a
  // difficult zone over the water still costs its extra (the difficulty comes from the zone, never from the water kind).
  // #3472: a creature that walks on liquids in general (Water Walk, "water or other liquids") also crosses lava; a water-only walker stays barred.
  const blockedBy = mode === "land" && walksOnWater(actor) ? rules.blockedBy.filter((k) => k !== "water" && !(k === "lava" && walksOnLiquid(actor))) : rules.blockedBy;
  const costOfCell = (cell) => {
    let terrain;
    try {
      terrain = terrainContext.at(cell, elevation, mode);
    } catch {
      return 1;
    }
    const kinds = new Set();
    let scopedExtra = 0;
    let uneven = false;
    for (const zone of terrain.zones ?? [...terrain.kinds].map((kind) => ({ kind }))) {
      if (zone.kind === "forbidden") {
        // #1843: first, and ignoring appliesToModes/levels/exclusions: a barrier is never a mere cost.
        if (!(zone.regionId && startZones.has(zone.regionId))) return Infinity;
        continue;
      }
      if (zone.excludeSourceTokenId && zone.excludeSourceTokenId === tokenId) continue;
      if (zone.enemyOnlyOfTokenId && typeof isEnemyOf === "function" && !isEnemyOf(zone.enemyOnlyOfTokenId)) continue; // #1702
      if (zone.levels) {
        // #1762: a per-mode difficulty level is a pure cost zone like appliesToModes
        // (a mode with no entry pays nothing; a creature with the exempt Speed pays nothing).
        if (zone.exemptIfSpeed && hasRealSpeed(actor, zone.exemptIfSpeed)) continue;
        scopedExtra = Math.max(scopedExtra, difficultExtra(actor, zone.levels[mode]));
        continue;
      }
      if (zone.appliesToModes) {
        // A mode-scoped zone is a pure cost zone for exactly the listed modes
        // (a flyer pays for Conjure Storm although it ignores plain rubble).
        if (zone.appliesToModes.includes(mode)) scopedExtra = Math.max(scopedExtra, difficultExtra(actor, 1));
        continue;
      }
      if (zone.kind === "uneven") uneven = true;
      kinds.add(zone.kind);
    }
    if (blockedBy.some((k) => kinds.has(k)) && !(rules.enterableIf && kinds.has(rules.enterableIf))) return Infinity;
    if (rules.onlyIn && !kinds.has(rules.onlyIn)) return Infinity;
    let extra = scopedExtra;
    if (rules.difficult) {
      let level = terrain.difficulty ?? 0;
      if (kinds.has("rubble") || (uneven && TERRAIN_FEATURES_ON_GROUND.has(mode))) level = Math.max(level, 1);
      extra = Math.max(extra, difficultExtra(actor, level));
    }
    return 1 + extra;
  };
  return (cell) => {
    if (footprint.gw === 1 && footprint.gh === 1) return costOfCell(cell);
    let worst = 1;
    for (let fx = 0; fx < footprint.gw; fx += 1) {
      for (let fy = 0; fy < footprint.gh; fy += 1) {
        worst = Math.max(worst, costOfCell({ gx: cell.gx + fx, gy: cell.gy + fy }));
      }
    }
    return worst;
  };
}
