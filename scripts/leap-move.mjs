/**
 * #1880: the Leap, shared by Hit the Dirt! and Nightwave Springing Reload. Pure: no Foundry globals.
 *
 * The rule (pf2e 8.7.2 `actions/basic/leap.json`): "Jump up to 10 feet horizontally if your Speed is at least 15 feet,
 * or up to 15 feet horizontally if your speed is at least 30 feet ... You can't make a horizontal Leap if your Speed is
 * less than 15 feet." The planner in dungeon-combat.mjs enumerates the legal cells (walls, occupancy, forbidden
 * zones); this file holds the numbers and the choice between them.
 */

/** The longest horizontal Leap in feet for a land Speed: 0 below 15, 10 from 15, 15 from 30 (an unreadable Speed is 0). */
export function leapReachFeet(speedFeet) {
  if (typeof speedFeet !== "number" || !Number.isFinite(speedFeet) || speedFeet < 15) return 0;
  return speedFeet >= 30 ? 15 : 10;
}

/** PF2e's grid distance for a (dx, dy) offset in squares: the longer axis plus half the shorter (diagonals count 5, 10, 5, 10 ...). */
export function leapDistanceFeet(dx, dy, gridDistanceFt = 5) {
  const a = Math.abs(dx);
  const b = Math.abs(dy);
  return (Math.max(a, b) + Math.floor(Math.min(a, b) / 2)) * gridDistanceFt;
}

/**
 * The best of `cells` (`{ gx, gy }`, already legal) to Leap from `origin`: with `awayFrom`, the cell farthest from that
 * point and strictly farther than `origin` is; with `toward`, the nearest and strictly nearer. Ties break on the
 * shorter jump, then the straighter jump (less sideways), then the true (straight-line) distance from the point (farther
 * for away, nearer for toward), then grid position, so the choice is deterministic.
 * Null when nothing improves on staying put (or neither `awayFrom` nor `toward` is given).
 */
export function pickLeapCell(cells, { origin, awayFrom = null, toward = null, gridDistanceFt = 5 } = {}) {
  const anchor = awayFrom ?? toward;
  if (!origin || !anchor || !Array.isArray(cells)) return null;
  const from = (cell) => leapDistanceFeet(cell.gx - anchor.gx, cell.gy - anchor.gy, gridDistanceFt);
  const now = from(origin);
  const scored = [];
  for (const cell of cells) {
    const d = from(cell);
    if (awayFrom ? d <= now : d >= now) continue;
    const jump = leapDistanceFeet(cell.gx - origin.gx, cell.gy - origin.gy, gridDistanceFt);
    const dx = cell.gx - origin.gx;
    const dy = cell.gy - origin.gy;
    const ax = cell.gx - anchor.gx;
    const ay = cell.gy - anchor.gy;
    const euclid = ax * ax + ay * ay; // the true distance breaks a tie in grid distance: farther for away, nearer for toward
    const sideways = Math.min(Math.abs(dx), Math.abs(dy)); // a straight jump (along a row or column) before a diagonal one
    scored.push({ cell, key: [awayFrom ? -d : d, jump, sideways, awayFrom ? -euclid : euclid, cell.gy, cell.gx] });
  }
  scored.sort((a, b) => {
    for (let i = 0; i < a.key.length; i += 1) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
    return 0;
  });
  return scored[0]?.cell ?? null;
}
