/**
 * #2758: Shadow Chain's teleport (Shadow Giant, Gruasha). "If this hits, the target must succeed at a Will save or be teleported to an
 * empty space within the shadow giant's normal reach." The rules let the giant choose the space; the module chooses: the free square in
 * that reach that gives the giant's side the most flanking positions on the target (an ally, or the giant, directly opposite another),
 * tie-broken by the nearest to the giant, then in reading order. A leaf: no combat-module imports; the live pieces (occupancy, walls,
 * placement) arrive in `deps` from shadow-chain-runtime.mjs. Never throws.
 *
 * Footprints are `{ gx, gy, gw, gh }` in grid squares (top-left anchored).
 */
const TAG = "pf2e-dungeon-crawl | #2758:";

/** Squares between two footprints: 1 when they touch (edge or corner), 0 or less when they overlap. */
export function gapSquares(a, b) {
  const gx = Math.max(a.gx - (b.gx + b.gw - 1), b.gx - (a.gx + a.gw - 1));
  const gy = Math.max(a.gy - (b.gy + b.gh - 1), b.gy - (a.gy + a.gh - 1));
  return Math.max(gx, gy);
}

/** Which side of `t` the footprint `a` lies on, per axis: -1 before it, 1 after it, 0 overlapping its rows or columns. */
function sideOf(a, t) {
  const axis = (g, w, tg, tw) => (g + w - 1 < tg ? -1 : g > tg + tw - 1 ? 1 : 0);
  return { x: axis(a.gx, a.gw, t.gx, t.gw), y: axis(a.gy, a.gh, t.gy, t.gh) };
}

/**
 * How many of `sides` (footprints of the giant's side, the giant included; an optional `reach` in squares, default 1) can flank `at`: each
 * has another on the exactly opposite side of it, both within their reach (PF2e flanking: two enemies on opposite sides or corners).
 */
export function flankCount(at, sides) {
  const near = sides.filter((f) => gapSquares(f, at) >= 1 && gapSquares(f, at) <= (f.reach ?? 1)).map((f) => sideOf(f, at));
  return near.filter((v, i) => near.some((w, j) => j !== i && w.x === -v.x && w.y === -v.y)).length;
}

/**
 * The target's new top-left square, or null when none is free. `giant` and `targetSize` ({ gw, gh }) are footprints/sizes;
 * `reachSquares` the giant's normal reach; `sides` the footprints of the giant's side (the giant included); `isFree(cell, size)` is true
 * for an empty, in-bounds, reachable square the target's size fits in.
 */
export function teleportSquare(giant, targetSize, reachSquares, sides, isFree) {
  const candidates = [];
  for (let gx = giant.gx - reachSquares - targetSize.gw; gx <= giant.gx + giant.gw + reachSquares; gx += 1) {
    for (let gy = giant.gy - reachSquares - targetSize.gh; gy <= giant.gy + giant.gh + reachSquares; gy += 1) {
      const at = { gx, gy, gw: targetSize.gw, gh: targetSize.gh };
      const gap = gapSquares(at, giant);
      if (gap < 1 || gap > reachSquares) continue;
      if (!isFree({ gx, gy }, targetSize)) continue;
      candidates.push({ at, gap, flank: flankCount(at, sides) });
    }
  }
  candidates.sort((a, b) => b.flank - a.flank || a.gap - b.gap || a.at.gy - b.at.gy || a.at.gx - b.at.gx);
  return candidates.length ? { gx: candidates[0].at.gx, gy: candidates[0].at.gy } : null;
}

/**
 * Teleports `target` to the chosen square. `deps`: { footprintOf(combatant), sidesOf(giant) -> footprints incl. the giant, reachSquares(giant),
 * isFree(cell, size, target), place(target, cell) }. Returns `{ moved, note }`; a full ring leaves the target where it is.
 */
export async function teleportAdjacent(combat, giant, target, deps) {
  try {
    const giantFp = deps.footprintOf(giant);
    const targetFp = deps.footprintOf(target);
    const size = { gw: targetFp.gw, gh: targetFp.gh };
    const cell = teleportSquare(giantFp, size, deps.reachSquares(giant), deps.sidesOf(giant), (c, s) => deps.isFree(c, s, target));
    if (!cell) return { moved: false, note: `no empty space within ${giant.name ?? giant.id}'s reach: ${target.name ?? target.id} stays where it is` };
    await deps.place(target, cell);
    return { moved: true, note: `${target.name ?? target.id} is teleported beside ${giant.name ?? giant.id}` };
  } catch (err) {
    console.error(`${TAG} the Shadow Chain teleport failed:`, err?.message ?? err);
    return { moved: false, note: `the teleport failed (${err?.message ?? err}) -- move ${target?.name ?? target?.id} beside the giant by hand` };
  }
}
