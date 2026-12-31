/**
 * #4461: a move-and-save ability whose set is "path" (Choking Swoop: "Each breathing creature it passes through") saves every creature whose space the walk enters,
 * but the planner's shortest route to the goal is any one of many equal-length routes (a diagonal "V" is as short as the straight line), so it passed through whichever
 * creatures that arbitrary route happened to cross: often only the first, or none. This picks, among candidate walks of the same budget, the one that enters the MOST
 * creatures; a tie keeps the earlier (the planner's own) walk. Import-free and Foundry-free.
 */

/**
 * `walks`: candidate walks in preference order (each `{ status, waypoint }` as planPostureWalk returns). `countOf(walk)`: how many creatures the walk's path enters.
 * Returns the best walk with `status` "ok", or null when none is. A walk that cannot be counted (a throw) counts as 0 and never beats a counted one.
 */
export function routeThroughMost(walks, countOf) {
  let best = null;
  let bestCount = -1;
  for (const walk of walks) {
    if (!walk || walk.status !== "ok" || !walk.waypoint) continue;
    let n = 0;
    try { n = Number(countOf(walk)) || 0; } catch { n = 0; }
    if (n > bestCount) { best = walk; bestCount = n; }
  }
  return best;
}
