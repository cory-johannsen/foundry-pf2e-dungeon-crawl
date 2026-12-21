/**
 * #3512: a troop's other segments follow the segment that moved. Rules as written (pf2e `TroopMovement`, NPC Core pg 231): "Whenever a troop
 * moves, you move one of its segments and the other segments follow behind it ... provided none of them moves farther than the moving segment."
 * Troop Defenses: segments are 10-foot squares that must stay contiguous (5 ft of shared edge; diagonal adjacency does not count).
 *
 * This file is the planner (pure, no Foundry import, never throws) plus the active-GM `updateToken` handler, the GM-only reshape toggle and the
 * registration function module.mjs calls through safeRegister. It imports nothing from dungeon-combat.mjs (frozen, #2388): the combat
 * predicate, the GM check and the Foundry reads come in as `deps`.
 */
import { troopTokens } from "./troop-segments.mjs";
import { combatantForToken, troopIdOf } from "./troop-combatants.mjs";
import { sceneWallBlockedEdges, sceneBounds, isActiveGmClient } from "./combat-primitives.mjs";
import { noteArrival, positionOf } from "./token-destination.mjs";
import { footprint, overlaps } from "./placement.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Bound on the re-seat search (a troop is a handful of segments; a pathological layout gives up as "no layout" instead of hanging). */
const MAX_SEARCH_NODES = 200000;

const num = (v) => (Number.isFinite(v) ? v : 0);

/** The squares along the shared border of two footprints: true when they share at least one full grid edge (corner contact does not count). */
function sharesEdge(a, b) {
  const xOverlap = Math.min(a.gx + a.gw, b.gx + b.gw) - Math.max(a.gx, b.gx);
  const yOverlap = Math.min(a.gy + a.gh, b.gy + b.gh) - Math.max(a.gy, b.gy);
  const touchX = a.gx + a.gw === b.gx || b.gx + b.gw === a.gx;
  const touchY = a.gy + a.gh === b.gy || b.gy + b.gh === a.gy;
  return (touchX && yOverlap > 0) || (touchY && xOverlap > 0);
}

/**
 * True when the footprints form ONE group whose neighbours share at least one full grid edge (4-neighbour; corner contact does not join).
 * An empty list or a single footprint is contiguous.
 */
export function isContiguous(cells) {
  try {
    const list = Array.from(cells ?? []);
    if (list.length <= 1) return true;
    const seen = new Set([0]);
    const queue = [0];
    while (queue.length) {
      const i = queue.pop();
      for (let j = 0; j < list.length; j += 1) {
        if (!seen.has(j) && sharesEdge(list[i], list[j])) {
          seen.add(j);
          queue.push(j);
        }
      }
    }
    return seen.size === list.length;
  } catch {
    return false;
  }
}

const NO_LAYOUT = () => ({ ok: false, moves: [], reason: "noLayout" });

/**
 * The follow plan. Every non-mover segment gets the mover's displacement `to - from`, so the formation translates (contiguity preserved, nobody
 * moves farther than the mover). A translated footprint that is `blocked(cell, id)` or that lands on another placed segment is re-seated by a
 * bounded search: a free footprint within the mover's Chebyshev distance of the segment's origin, minimising the total movement, with the whole
 * result contiguous whenever the formation was contiguous to begin with (a troop that was already split is not made to join by this move).
 * Ties break by lowest id, then row-major. `{ ok: false, moves: [], reason: "noLayout" }` when nothing legal exists; zero displacement is `{ ok: true, moves: [] }`.
 * `moves` lists only the segments that change square.
 */
export function planFollow({ segments, moverId, from, to, blocked } = {}) {
  try {
    const list = Array.from(segments ?? []);
    const mover = list.find((s) => s.id === moverId);
    if (!mover || !from || !to || !Number.isFinite(from.gx) || !Number.isFinite(to.gx)) return NO_LAYOUT();
    const dx = num(to.gx) - num(from.gx);
    const dy = num(to.gy) - num(from.gy);
    if (dx === 0 && dy === 0) return { ok: true, moves: [] };
    const reach = Math.max(Math.abs(dx), Math.abs(dy));
    const isBlocked = typeof blocked === "function" ? blocked : () => false;
    const others = list.filter((s) => s.id !== moverId).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const moverAt = { ...mover, gx: mover.gx + dx, gy: mover.gy + dy };
    const translated = others.map((s) => ({ ...s, gx: s.gx + dx, gy: s.gy + dy }));
    const needContiguity = isContiguous(list);

    const free = (cell, id, placed) => !isBlocked(cell, id) && !placed.some((p) => overlaps(cell, p));
    const fixed = [moverAt];
    const needSeat = [];
    others.forEach((s, i) => {
      const t = translated[i];
      if (free(t, s.id, fixed)) fixed.push(t);
      else needSeat.push(s);
    });
    const finish = (placedExtra) => {
      const all = [...fixed, ...placedExtra];
      if (needSeat.length && needContiguity && !isContiguous(all)) return null;
      return all;
    };
    const toMoves = (all) => others
      .map((s) => ({ s, p: all.find((p) => p.id === s.id) }))
      .filter(({ s, p }) => p && (p.gx !== s.gx || p.gy !== s.gy))
      .map(({ p }) => ({ id: p.id, gx: p.gx, gy: p.gy }));

    if (!needSeat.length) return { ok: true, moves: toMoves(fixed) };

    // Candidate footprints per blocked segment: within `reach` squares of its origin, cheapest first, then row-major.
    const candidates = needSeat.map((s) => {
      const out = [];
      for (let oy = -reach; oy <= reach; oy += 1) {
        for (let ox = -reach; ox <= reach; ox += 1) {
          const cell = { ...s, gx: s.gx + ox, gy: s.gy + oy };
          if (!isBlocked(cell, s.id)) out.push({ cell, cost: Math.max(Math.abs(ox), Math.abs(oy)) });
        }
      }
      return out.sort((a, b) => a.cost - b.cost || a.cell.gy - b.cell.gy || a.cell.gx - b.cell.gx);
    });

    let best = null;
    let nodes = 0;
    const search = (i, placed, cost) => {
      if (nodes > MAX_SEARCH_NODES) return;
      if (best && cost >= best.cost) return;
      if (i === needSeat.length) {
        const all = finish(placed);
        if (all) best = { cost, placed: all };
        return;
      }
      for (const cand of candidates[i]) {
        nodes += 1;
        if (nodes > MAX_SEARCH_NODES) return;
        if (best && cost + cand.cost >= best.cost) break; // candidates are sorted by cost
        if (fixed.concat(placed).some((p) => overlaps(cand.cell, p))) continue;
        search(i + 1, [...placed, cand.cell], cost + cand.cost);
      }
    };
    search(0, [], 0);
    if (!best) return NO_LAYOUT();
    return { ok: true, moves: toMoves(best.placed) };
  } catch {
    return NO_LAYOUT();
  }
}
