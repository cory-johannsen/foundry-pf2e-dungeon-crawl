/**
 * #2965: the adapter that feeds the controlled-creature turn code (controlled-creature.mjs, a leaf) the module's own movement
 * facts: a thrall's Stride candidates are posture-based (no destination at candidate time), so each one is planned with the same
 * walk planner the executor uses (`planPostureWalk`) and the destination is checked against the terrain kinds the module already
 * treats as hazards (`SCUTTLE_HAZARD_KINDS`: uneven, lava, chasm, water). A route the planner cannot make has no destination and the
 * candidate stays (the executor's own routing, which treats lava/chasm/water as impassable on land, applies). Imports no
 * dungeon-combat code; dungeon-combat.mjs calls `withThrallOrders` from its candidate chain.
 */
import { thrallCandidateFilter, controllerOf } from "./controlled-creature.mjs";
import { planPostureWalk } from "./combat-leaves-4.mjs";
import { moverSpeedsOf } from "./combat-leaves.mjs";
import { SCUTTLE_HAZARD_KINDS, combatantById } from "./combat-primitives.mjs";
import { makeTerrainContext } from "./terrain.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** `{ destinationOf, isHazardCell }` for `thrall`; `impl` swaps the module functions (tests). */
export function thrallOrdersDeps(combat, thrall, impl = {}) {
  const plan = impl.planPostureWalk ?? planPostureWalk;
  const speedsOf = impl.moverSpeedsOf ?? moverSpeedsOf;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const terrain = (impl.terrainContext ?? makeTerrainContext)(combat.scene, gridSize);
  return {
    destinationOf: (candidate) => {
      if (!candidate?.targetId || !["approach", "retreat"].includes(candidate.posture)) return null;
      const target = (impl.combatantById ?? combatantById)(combat, candidate.targetId);
      const land = Number(speedsOf(thrall.actor)?.land) || 0;
      const squares = Math.floor(land / gridDistanceFt);
      if (!target?.token || !(squares >= 1)) return null;
      const walk = plan(combat, thrall, candidate.posture, target, squares);
      const steps = walk?.status === "ok" ? walk.waypoint?.steps : null;
      return Array.isArray(steps) && steps.length ? steps[steps.length - 1] : null;
    },
    isHazardCell: (cell) => (terrain ? [...terrain.at(cell, 0, "land").kinds].some((k) => SCUTTLE_HAZARD_KINDS.has(k)) : false),
  };
}

/** The candidate chain's thrall step: unchanged for a creature that is not a thrall; never throws. */
export function withThrallOrders(list, combat, combatant) {
  try {
    if (!controllerOf(combat, combatant)) return list;
    return thrallCandidateFilter(combat, combatant, list, thrallOrdersDeps(combat, combatant));
  } catch (err) {
    console.error(`${MODULE_ID} | #2965: narrowing a thrall's candidates failed:`, err?.message ?? err);
    return list;
  }
}
