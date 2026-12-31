/**
 * #4459: the in-memory store of a scratch FORCED ROUTE and the planner seam that reads it. `module.api.testing.forceRoute(combatId, combatantId, cells)`
 * (scratch-forced-route-api.mjs, guarded) puts a route here; `planNpcMove`'s plain-move walk then walks the GIVEN cells instead of the pathfinder's
 * choice, through the same executor and riders, so the ops-verifier can cross both segments of one troop (#4432). With no route here the seam returns null
 * and `planNpcMove` is unchanged.
 *
 * An import-free leaf (imported by combat-leaves-4.mjs; every production helper arrives through `deps`, so there is no cycle with the combat leaves). A
 * rule is held in memory only, keyed by combat id then combatant id, never a flag. Legality is the planner's, reused: the findPath step test
 * (`stepLegal`), the mover's own `isBlocked` (so a mover that may not pass a Large segment is still refused, RAW kept), the terrain cost within the
 * move budget, and a last cell that is not occupied. Cells are `{ gx, gy }` (canvas-origin squares of the footprint's top-left). Nothing here throws or writes.
 */

/** combatId -> Map(combatantId -> { cells, seen }) */
const rules = new Map();

/** `seen` is true when the mover is ALREADY the current combatant (a route set during its own turn ends with that turn; `noteForcedRouteTurn` never sees the turn begin). */
export function setRoute(combatId, combatantId, cells, { seen = false } = {}) {
  const m = rules.get(combatId) ?? new Map();
  m.set(combatantId, { cells: cells.map((c) => ({ gx: c.gx, gy: c.gy })), seen: seen === true });
  rules.set(combatId, m);
}

export function clearRoute(combatId, combatantId) {
  const m = rules.get(combatId);
  const had = m?.delete(combatantId) === true;
  if (m && m.size === 0) rules.delete(combatId);
  return had;
}

export function clearRoutesOfCombat(combatId) {
  rules.delete(combatId);
}

export function routeFor(combatId, combatantId) {
  return rules.get(combatId)?.get(combatantId)?.cells ?? null;
}

/**
 * The mover's turn bookkeeping (the `updateCombat` hook): a rule is marked seen while its mover is the combat's current combatant and deleted once the
 * current combatant is anyone else after that, so a route set before the mover's turn survives until that turn ends. Never throws.
 */
export function noteForcedRouteTurn(combat) {
  try {
    const m = rules.get(combat?.id);
    if (!m) return;
    const currentId = combat?.combatant?.id ?? null;
    for (const [combatantId, rule] of [...m]) {
      if (currentId === combatantId) rule.seen = true;
      else if (rule.seen) m.delete(combatantId);
    }
    if (m.size === 0) rules.delete(combat.id);
  } catch { /* a bookkeeping failure never breaks the turn change */ }
}

/**
 * The planner's walk for the forced route of `combatant`, or null when it has none. `deps` = { tokenCell, footprint, sceneBounds, movementBlockedEdges,
 * buildMoverCellCost, otherCombatantFootprints, cellOccupied, stepLegal, stepCostOf }. Returns the `planPostureWalk` shape (`status` "ok" with
 * `waypoint: { cell, steps }`, or "no-route" with `path`/`waypoint` null and a `forcedReason`); `forced: true` marks it so later route choices leave it alone.
 */
export function forcedWalkFor(combat, combatant, { budget, passThroughHostiles = false, deps }) {
  const cells = routeFor(combat?.id, combatant?.id);
  if (!cells) return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const start = deps.tokenCell(combatant.token, gridSize);
  const last = cells.at(-1);
  const moverFootprint = deps.footprint(combatant.token, gridSize);
  const bounds = deps.sceneBounds(combat, gridSize);
  const isBlocked = deps.movementBlockedEdges(combat, combatant, null, { passThroughHostiles });
  const cellCost = deps.buildMoverCellCost(combat, combatant, budget?.mode);
  const occupants = deps.otherCombatantFootprints(combat, combatant, gridSize);
  const base = { start, targetCell: last, stopWithin: 0, occupants, cellCost, forced: true };
  const refuseWith = (forcedReason) => ({ ...base, status: "no-route", path: null, waypoint: null, forcedReason });
  try {
    let at = start;
    let spent = 0;
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (Math.max(Math.abs(cell.gx - at.gx), Math.abs(cell.gy - at.gy)) !== 1) {
        return refuseWith(i === 0 ? "the first cell is not adjacent to the mover" : `cell ${i + 1} is not adjacent to cell ${i}`);
      }
      if (!deps.stepLegal(at, cell, isBlocked, bounds, moverFootprint)) return refuseWith(`the step to cell ${i + 1} is blocked (wall, corner, creature it may not pass, or off the scene)`);
      const cost = cellCost ? deps.stepCostOf(cellCost, cell) : 1;
      if (cost === Infinity) return refuseWith(`cell ${i + 1} is impassable terrain`);
      spent += cost;
      if (spent > (budget?.squares ?? 0)) return refuseWith(`the route costs more than the move budget (${budget?.squares ?? 0})`);
      at = cell;
    }
    if (deps.cellOccupied(last, occupants, moverFootprint)) return refuseWith("the last cell is occupied by another creature");
    return { ...base, status: "ok", path: [start, ...cells], waypoint: { cell: last, steps: cells.map((c) => ({ ...c })) } };
  } catch (err) {
    return refuseWith(`the route could not be checked (${err?.message ?? err})`);
  }
}
