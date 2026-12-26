/**
 * #2758: the live half of Shadow Chain's teleport (shadow-chain.mjs holds the choice): the occupancy, bounds, forbidden-zone and placement
 * pieces read from the combat and scene. `teleportAdjacentLive` is what `strikeSaveCore` in dungeon-combat.mjs hands the executor.
 */
import { teleportAdjacent } from "./shadow-chain.mjs";
import { footprint } from "./placement.mjs";
import { cellOccupied, sceneBounds, npcMeleeReachFeet, sameSideAs } from "./combat-primitives.mjs";
import { livingCoverFootprints } from "./combat-leaves-2.mjs";
import { forbiddenCellChecker } from "./combat-leaves.mjs";
import { placeToken } from "./scripted-move.mjs"; // #3820

/** The deps shadow-chain.mjs's `teleportAdjacent` takes, read from the live `combat`. */
export function liveShadowChainDeps(combat) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat?.scene?.grid?.distance ?? 5;
  const fp = (c) => footprint(c.token, gridSize);
  const all = Array.from(combat.combatants ?? []);
  const bounds = sceneBounds(combat, gridSize);
  return {
    footprintOf: fp,
    reachSquares: (giant) => Math.max(1, Math.round(npcMeleeReachFeet(giant.actor) / gridDistanceFt)),
    sidesOf: (giant) => all.filter((c) => c.token && !c.isDefeated && sameSideAs(combat, giant, c)).map((c) => ({ ...fp(c), reach: c.id === giant.id ? Math.max(1, Math.round(npcMeleeReachFeet(giant.actor) / gridDistanceFt)) : 1 })),
    isFree: (cell, size, target) => {
      if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx + size.gw - 1 > bounds.gx1 || cell.gy + size.gh - 1 > bounds.gy1)) return false;
      const taken = [...all.filter((c) => c.token && !c.isDefeated && c.id !== target.id).map(fp), ...livingCoverFootprints(combat, gridSize)];
      if (cellOccupied(cell, taken, size)) return false;
      return !forbiddenCellChecker(combat, target.token)?.(cell, size);
    },
    // A scripted placement, like every one (#141).
    place: (target, cell) => placeToken(target.token, { x: cell.gx * gridSize, y: cell.gy * gridSize }),
  };
}

export const teleportAdjacentLive = (combat, giant, target) => teleportAdjacent(combat, giant, target, liveShadowChainDeps(combat));
