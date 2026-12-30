/**
 * #2220: landing rules for a carried creature released in the air (pf2e GM screen, "Falling").
 *
 * - "If you fall into water or a soft substance, calculate damage as though the fall were 20 feet shorter,
 *   30 if you intentionally dove in (up to the depth of the substance)." Only water is modelled (it is the one
 *   Terrain kind that is a soft landing); a released creature does not dive, so the 20 ft figure applies, and
 *   with no water depth in the module every water Region counts as at least 20 ft deep. No module fall path lets a creature choose
 *   to jump, so 20 ft applies everywhere (pinned by tests/water-landing-no-dive.test.mjs, #4238); an intentional dive would carry an
 *   explicit `dove: true` for 30 ft and needs a spec.
 * - "Falling on a Creature": the creature must attempt a DC 15 Reflex save; critical success no damage, success
 *   bludgeoning damage equal to one-quarter the falling damage taken, failure half, critical failure the same.
 *   Rounded down (pf2e rounds down unless a rule says otherwise).
 *
 * Pure except `landOnCreature`, which takes its save and damage appliers so this file does not import combat code.
 */
import { terrainAt } from "./terrain.mjs";
import { footprint, overlaps } from "./placement.mjs";

export const WATER_SOFT_LANDING_FEET = 20;
export const LANDING_SAVE_DC = 15;
/** The occupant must be within this many feet of the landing elevation (one grid square of height). */
export const LANDING_ELEVATION_TOLERANCE = 5;

/** Fall reduction (feet) for the Terrain `kinds` (a Set live, or an Array) of the landing square. */
export function softLandingReduction(kinds) {
  if (!kinds || typeof kinds === "string" || typeof kinds.has !== "function" && !Array.isArray(kinds)) return 0;
  const has = Array.isArray(kinds) ? kinds.includes("water") : kinds.has("water");
  return has ? WATER_SOFT_LANDING_FEET : 0;
}

/** Terrain kinds (a Set) at the centre of `token`'s footprint at `elevation`; empty when unreadable. */
export function landingKinds(scene, token, elevation) {
  try {
    const grid = scene?.grid?.size ?? 100;
    const fp = footprint(token, grid);
    const point = { x: fp.gx * grid + (fp.gw * grid) / 2, y: fp.gy * grid + (fp.gh * grid) / 2, elevation };
    return terrainAt(scene, point).kinds;
  } catch {
    return new Set();
  }
}

/** #4243: Terrain kinds (a Set) at the centre of grid cell `cell` ({ gx, gy }) at `elevation`; empty when unreadable. */
export function landingKindsAtCell(scene, cell, elevation) {
  try {
    const grid = scene?.grid?.size ?? 100;
    if (!Number.isFinite(cell?.gx) || !Number.isFinite(cell?.gy)) return new Set();
    return terrainAt(scene, { x: cell.gx * grid + grid / 2, y: cell.gy * grid + grid / 2, elevation }).kinds;
  } catch {
    return new Set();
  }
}

/** The living combatant (not the faller or the carrier) sharing the faller's landing square within 5 ft of
 * `elevation`, or null. */
export function landingOccupant(combat, faller, carrierId, elevation) {
  try {
    const grid = combat?.scene?.grid?.size;
    if (!grid || !faller?.token || !Number.isFinite(elevation)) return null;
    const here = footprint(faller.token, grid);
    for (const c of Array.from(combat.combatants ?? [])) {
      if (!c?.token || c.id === faller.id || c.id === carrierId || c.isDefeated) continue;
      const level = c.token.elevation;
      if (!Number.isFinite(level) || Math.abs(level - elevation) > LANDING_ELEVATION_TOLERANCE) continue;
      if (overlaps(here, footprint(c.token, grid))) return c;
    }
  } catch {
    /* unreadable: nobody is landed on */
  }
  return null;
}

/** The occupant's damage for a save `outcome` of a `damage` fall, or null for an unknown outcome. */
export function landingDamage(outcome, damage) {
  if (!Number.isFinite(damage)) return null;
  switch (outcome) {
    case "criticalSuccess": return 0;
    case "success": return Math.floor(damage / 4);
    case "failure": return Math.floor(damage / 2);
    case "criticalFailure": return damage;
    default: return null;
  }
}

/**
 * Runs the DC 15 Reflex save for `occupant` and applies the by-degree bludgeoning damage (no Prone).
 * `deps.rollSave(combat, faller, occupant, "reflex", 15)` -> outcome string | null; `deps.applyDamage(combat,
 * occupant, fall)` applies a `fallDamage`-shaped object. Throws on a missing save so the caller notes it.
 */
export async function landOnCreature(combat, faller, occupant, fall, deps) {
  if (!(fall?.damage > 0)) return;
  const outcome = await deps.rollSave(combat, faller, occupant, "reflex", LANDING_SAVE_DC);
  const damage = landingDamage(outcome, fall.damage);
  if (damage === null) throw new Error(`no usable Reflex save result for ${occupant?.name ?? "the creature landed on"}`);
  if (damage > 0) await deps.applyDamage(combat, occupant, { formula: String(damage), damage, damageType: "bludgeoning", prone: false }); // dmg-reaction: environment a creature landing on another; supplied by its caller
}
