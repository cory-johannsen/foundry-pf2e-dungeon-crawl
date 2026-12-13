/**
 * #2312: where the Long-horned Bison Beheaded's Toss puts its target: "another space within reach of its horns". Pure: the caller
 * (dungeon-combat.mjs) supplies the squares in reach and says which are free (not occupied, not walled off, not forbidden).
 * Cells are `{ gx, gy }` grid squares.
 */

/** Every square within `reach` squares of `reactor` (Chebyshev), less the reactor's own and the target's. */
export function tossCellsInReach(reactor, target, reach) {
  const out = [];
  if (!(reach >= 1)) return out;
  for (let gy = reactor.gy - reach; gy <= reactor.gy + reach; gy += 1) {
    for (let gx = reactor.gx - reach; gx <= reactor.gx + reach; gx += 1) {
      if (gx === reactor.gx && gy === reactor.gy) continue;
      if (gx === target.gx && gy === target.gy) continue;
      out.push({ gx, gy });
    }
  }
  return out;
}

const byRowThenColumn = (a, b) => a.gy - b.gy || a.gx - b.gx;

/** Whether an ally adjacent to `cell` sits on the opposite side of it from `reactor` (so a creature there is flanked). */
function flankedBy(cell, reactor, allies) {
  const dx = reactor.gx - cell.gx;
  const dy = reactor.gy - cell.gy;
  return (allies ?? []).some((a) => {
    const ax = a.gx - cell.gx;
    const ay = a.gy - cell.gy;
    if (Math.max(Math.abs(ax), Math.abs(ay)) !== 1) return false; // flanking needs the ally next to the creature
    return dx * ay - dy * ax === 0 && dx * ax + dy * ay < 0; // collinear and on opposite sides
  });
}

/**
 * The cell to toss the target to, or null. `cells` are the free squares within reach; a cell flanked by one of the reactor's allies is
 * preferred, then the first in row-then-column order. The reactor's and the target's own squares are never chosen.
 */
export function pickTossCell(cells, { reactor, target, allies = [] } = {}) {
  const free = (cells ?? []).filter((c) => !(c.gx === reactor?.gx && c.gy === reactor?.gy) && !(c.gx === target?.gx && c.gy === target?.gy));
  if (!free.length) return null;
  const ordered = [...free].sort(byRowThenColumn);
  return ordered.find((c) => flankedBy(c, reactor, allies)) ?? ordered[0];
}
