/**
 * #3671: a single-creature forced move (Warding Shift: "The knight moves an adjacent willing ally 5 feet in any direction and can Step into the space the
 * ally vacated", pf2e 8.7.2). A pure leaf: no Foundry, no dungeon-combat imports; every read comes through `deps`, which the combat core builds from the
 * scene's walls, footprints, terrain and hazard Regions (`forcedMoveDepsFor` in combat-leaves-3.mjs).
 *  - `chooseForcedCell`: the AI's pick among the ally's 8 neighbour squares (owner-approved specifier calls): a free square, no wall between, passable
 *    terrain, not a hazard or damaging Region cell, not lava; best by the fewest foes able to reach the ally there, then the cell nearest another ally, then
 *    the first in row-major order from the north-west (so the result is repeatable).
 *  - `stepInto`: the user Steps into the vacated square unless it is a hazard or leaves the user in reach of more foes than it stands in reach of now.
 *  - `moveCreatureTo`: the scripted placement (`token.move({ action: "displace" })` where v14 has it, else an `update` with `{ teleport: true }`; never a
 *    wall-constrained update, #141). It runs no reaction: nothing here calls the module's move-reaction path, and a Step inside the ability is exempt from
 *    reactions triggered by move actions anyway.
 * Never throws; an unreadable read fails closed (no cell, no Step, false).
 */
const ROWS = Object.freeze([-1, 0, 1]);
const NAMES = Object.freeze({ "-1,-1": "north-west", "0,-1": "north", "1,-1": "north-east", "-1,0": "west", "1,0": "east", "-1,1": "south-west", "0,1": "south", "1,1": "south-east" });

/** The 8 squares around `cell` in row-major order from the north-west (gy ascending, then gx ascending). */
export function neighbourCells(cell) {
  const out = [];
  for (const dy of ROWS) for (const dx of ROWS) if (dx !== 0 || dy !== 0) out.push({ gx: cell.gx + dx, gy: cell.gy + dy });
  return out;
}

/** The compass name of the one-square offset from `from` to `to` (north is gy - 1). */
export const directionName = (from, to) => NAMES[`${Math.sign(to.gx - from.gx)},${Math.sign(to.gy - from.gy)}`] ?? "away";

const cellOfToken = (token, gridSize) => ({ gx: Math.round((token?.x ?? 0) / gridSize), gy: Math.round((token?.y ?? 0) / gridSize) });

/**
 * `{ from, cell, direction }` (`from` = the ally's own square, the one the user may Step into) for the best legal square to move `ally` to, or null when none is legal. `deps`: `gridSize`, `isFree(cell, creature)` (every square
 * of the creature's footprint anchored there is free and on the scene), `wallBetween(fromCell, toCell)`, `isHazard(cell, creature)`, `isLava(cell, creature)`, optional `isBarred(cell, creature)` (terrain a walker cannot stand on: chasm, deep water, a forbidden zone),
 * `foesReaching(cell, creature, foes): number`, `nearestAllyDistance(cell, creature, allies): number` (Infinity with none).
 */
export function chooseForcedCell({ ally, user, foes, allies, deps }) {
  try {
    if (!ally?.token || !deps || !(deps.gridSize > 0)) return null;
    const from = cellOfToken(ally.token, deps.gridSize);
    let best = null;
    for (const cell of neighbourCells(from)) {
      if (deps.isFree(cell, ally) !== true) continue;
      if (deps.wallBetween(from, cell) === true) continue;
      if (deps.isHazard(cell, ally) === true || deps.isLava(cell, ally) === true || deps.isBarred?.(cell, ally) === true) continue;
      const exposure = Number(deps.foesReaching(cell, ally, foes ?? []));
      const near = Number(deps.nearestAllyDistance(cell, ally, allies ?? []));
      if (!Number.isFinite(exposure) || Number.isNaN(near)) continue;
      if (!best || exposure < best.exposure || (exposure === best.exposure && near < best.near)) best = { cell, exposure, near };
    }
    return best ? { from, cell: best.cell, direction: directionName(from, best.cell) } : null;
  } catch {
    return null;
  }
}

/**
 * `{ step }`: whether `user` Steps into `vacated`. `deps`: `foes`, `userCell` (where the user stands now), `isHazard(cell, creature)`,
 * `foesReaching(cell, creature, foes)`. The exposure rule: never into a hazard, never into reach of more foes than now.
 */
export function stepInto(user, vacated, deps) {
  try {
    if (deps.isHazard(vacated, user) === true) return { step: false };
    const there = Number(deps.foesReaching(vacated, user, deps.foes ?? []));
    const here = Number(deps.foesReaching(deps.userCell, user, deps.foes ?? []));
    return { step: Number.isFinite(there) && Number.isFinite(here) && there <= here };
  } catch {
    return { step: false };
  }
}

async function scriptedPlacement(token, x, y) {
  if (typeof token.move === "function") await token.move({ x, y, action: "displace" });
  else await token.update({ x, y }, { teleport: true });
}

/** Puts `token` on `cell` (pixels = cell x grid size) through the scripted write (`deps.move(token, x, y)` overrides it in tests); false when it throws. */
export async function moveCreatureTo(token, cell, gridSize, deps = {}) {
  try {
    if (!token || !cell || !(gridSize > 0)) return false;
    await (deps.move ?? scriptedPlacement)(token, cell.gx * gridSize, cell.gy * gridSize);
    return true;
  } catch (err) {
    console.warn(`pf2e-dungeon-crawl | #3671: the scripted move failed:`, err?.message ?? err);
    return false;
  }
}
