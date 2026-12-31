import { blockedEdgesFromWalls, wallBlocksMovement } from "./pathfinding.mjs";
import { footprint, overlaps } from "./placement.mjs";
import { troopTokens } from "./troop-segments.mjs"; // #4432

// #3447 capability D: the pure planner behind a hazard routine's `move` step (scripts/hazard-routine-move.mjs runs it). Nothing here touches
// Foundry or dungeon-combat.mjs (#2388): the scene, tokens and walls are data. Live shapes: a TokenDocument has numeric x/y in pixels
// (top-left) and width/height in squares; scene.walls is a Collection (`.contents`) of WallDocuments with `c: [x1, y1, x2, y2]`, `move`,
// `door` and `ds`; a plain array of `{ x1, y1, x2, y2 }` segments works too. Screen y grows downward, so north is y falling.
export const DIRECTIONS = Object.freeze(["north", "east", "south", "west"]);
const DELTA = Object.freeze({ north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] });
const FEET_PER_SQUARE = 5;

/**
 * The compass direction of a `[[/gmr 1d4 #Direction]]` roll. The pack text gives no mapping from the number to a direction, so 1 to 4 map onto
 * north, east, south, west in that order (a specifier call; any fixed mapping of four numbers to four directions is equally random).
 */
export function directionForRoll(n) {
  if (!Number.isInteger(n) || n < 1 || n > DIRECTIONS.length) throw new Error(`a 1d4 direction roll must be 1 to 4, got ${n}`);
  return DIRECTIONS[n - 1];
}

const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const tokenOf = (c) => c?.token ?? c; // a combatant carries its token; a bare token is its own

/** #4432: what a creature holds, one entry per token: a troop holds a square with EVERY segment token (not the lead alone), `segment` naming the token; anything else holds its own. */
const heldBy = (c, grid) => {
  const tokens = c?.token ? troopTokens(c) : [];
  const id = c.id ?? c.token?.id;
  return tokens.length > 1 ? tokens.map((t) => ({ id, segment: t.id, fp: footprint(t, grid) })) : [{ id, fp: footprint(tokenOf(c), grid) }];
};
/** Records that `under` (held entries) were crossed: ids once in path order, and the segment tokens of a troop in `segments` (`{ <id>: [token ids] }`). */
const noteCrossed = (under, crossed, segments) => {
  for (const c of under) {
    if (!crossed.includes(c.id)) crossed.push(c.id);
    if (c.segment != null && !(segments[c.id] ??= []).includes(c.segment)) segments[c.id].push(c.segment);
  }
};

/** The isBlocked(a, b) predicate for `scene`'s movement-blocking walls (an open door and a `move: NONE` wall do not block), as dungeon-follow.mjs reads them. */
function wallEdges(scene, walls, gridSize) {
  const segments = listOf(walls ?? scene?.walls)
    .filter((w) => (globalThis.CONST ? wallBlocksMovement(w) : true))
    .map((w) => (Array.isArray(w.c) ? { x1: w.c[0], y1: w.c[1], x2: w.c[2], y2: w.c[3] } : { x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 }));
  return blockedEdgesFromWalls(segments, gridSize);
}

/** Whether moving the footprint `fp` one square by (dx, dy) crosses a wall: every cell of its leading edge must be free to step across. */
function edgeBlocked(isBlocked, fp, dx, dy) {
  const cells = dx !== 0 ? fp.gh : fp.gw;
  for (let i = 0; i < cells; i += 1) {
    const from = dx > 0 ? { gx: fp.gx + fp.gw - 1, gy: fp.gy + i } : dx < 0 ? { gx: fp.gx, gy: fp.gy + i } : dy > 0 ? { gx: fp.gx + i, gy: fp.gy + fp.gh - 1 } : { gx: fp.gx + i, gy: fp.gy };
    if (isBlocked(from, { gx: from.gx + dx, gy: from.gy + dy })) return true;
  }
  return false;
}

/**
 * The squares a token may stand on, `{ gx0, gy0, gx1, gy1 }` (exclusive upper ends), from `scene.dimensions.sceneRect` (the playable rect, pixels, as a live
 * Scene carries it, padding excluded) else `scene.width`/`height` from the origin; null when the scene gives neither (nothing is then clipped).
 */
function sceneSquares(scene, grid) {
  const r = scene?.dimensions?.sceneRect ?? (scene?.width > 0 && scene?.height > 0 ? { x: 0, y: 0, width: scene.width, height: scene.height } : null);
  if (!r || !(r.width > 0) || !(r.height > 0)) return null;
  return { gx0: Math.ceil((r.x ?? 0) / grid), gy0: Math.ceil((r.y ?? 0) / grid), gx1: Math.floor(((r.x ?? 0) + r.width) / grid), gy1: Math.floor(((r.y ?? 0) + r.height) / grid) };
}
const insideScene = (b, fp) => !b || (fp.gx >= b.gx0 && fp.gy >= b.gy0 && fp.gx + fp.gw <= b.gx1 && fp.gy + fp.gh <= b.gy1);

/**
 * Plans a straight move of `feet` in `direction` for the hazard `token`, square by square. It stops before a wall edge and before a square a
 * `hazards` entry holds. A `creatures` entry (a combatant `{ id, token }` or a bare token with an `id`) blocks too, unless `throughCreatures`
 * is set (a hazard that damages "each creature in its path", Flensing Blades): then the hazard sweeps over it, the creature is reported once in
 * `crossed` in path order, and the hazard ends on the last square no creature holds. Returns `{ squares, final, crossed }`: the pixel top-left
 * of each square entered, where the hazard ends (its own place when it did not move), and the ids of the creatures crossed.
 */
export function planHazardMove(scene, token, { direction, feet, creatures = [], hazards = [], walls, throughCreatures = false } = {}) {
  const delta = DELTA[direction];
  if (!delta) throw new Error(`unknown move direction "${direction}"`);
  const grid = scene?.grid?.size ?? 100;
  const isBlocked = wallEdges(scene, walls, grid);
  const held = (list) => listOf(list).flatMap((c) => heldBy(c, grid));
  const holdingHazards = held(hazards);
  const holdingCreatures = held(creatures);
  const bounds = sceneSquares(scene, grid);
  const start = footprint(token, grid);
  const walked = [];
  const crossed = [];
  const crossedSegments = {};
  let at = start;
  for (let i = 0; i < Math.floor((Number(feet) || 0) / FEET_PER_SQUARE); i += 1) {
    if (edgeBlocked(isBlocked, at, delta[0], delta[1])) break;
    const next = { ...at, gx: at.gx + delta[0], gy: at.gy + delta[1] };
    if (!insideScene(bounds, next)) break; // a straight walk never leaves the scene (#3581)
    if (holdingHazards.some((h) => overlaps(next, h.fp))) break;
    const under = holdingCreatures.filter((c) => overlaps(next, c.fp));
    if (under.length && !throughCreatures) break;
    noteCrossed(under, crossed, crossedSegments);
    walked.push(next);
    at = next;
  }
  while (walked.length && holdingCreatures.some((c) => overlaps(walked[walked.length - 1], c.fp))) walked.pop(); // never end on a creature's square
  const px = (fp) => ({ x: fp.gx * grid, y: fp.gy * grid });
  return { squares: walked.map(px), final: px(walked.length ? walked[walked.length - 1] : start), crossed, ...(Object.keys(crossedSegments).length ? { crossedSegments } : {}) };
}

/**
 * The direction toward the nearest creature (Chebyshev distance between token centres, ties keep list order): the axis with the larger gap,
 * the vertical axis when the gaps are equal. Null with no creature, or when the nearest shares the hazard's centre. Flensing Blades' text names
 * no direction, so heading for the nearest creature is a specifier call; the GM redirects it by hand.
 */
export function nearestDirection(token, creatures = [], gridSize = 100) {
  const centre = (t) => ({ x: (t.x ?? 0) + ((t.width ?? 1) * gridSize) / 2, y: (t.y ?? 0) + ((t.height ?? 1) * gridSize) / 2 });
  const from = centre(token);
  let best = null;
  for (const c of listOf(creatures)) {
    const p = centre(tokenOf(c));
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    const dist = Math.max(Math.abs(dx), Math.abs(dy));
    if (!best || dist < best.dist) best = { dx, dy, dist };
  }
  if (!best || best.dist === 0) return null;
  if (Math.abs(best.dx) > Math.abs(best.dy)) return best.dx > 0 ? "east" : "west";
  return best.dy > 0 ? "south" : "north";
}

/**
 * #3581: a walk toward ONE designated `target` (a combatant `{ id, token }` or a bare token), square by square, for a cloud that need not be in line
 * with it. Each step is a cardinal square (5 ft, so the path is never longer in feet than RAW's); it takes the axis with the larger remaining gap
 * between footprint centres (ties: vertical, as nearestDirection). It stops when the mover's footprint is adjacent to the target's (Chebyshev gap of
 * 1 square or less), when `feet` is spent, at a wall edge, at the scene's edge, or when a hazard or another creature holds the square on BOTH axes
 * (a blocker on the preferred axis tries the other axis once, and only if a full square of gap remains on it). It never ends on a creature's square. Returns the
 * shape of planHazardMove, `{ squares, final, crossed }`. Named limit: a staircase uses 10 ft per diagonal move (two squares), conservative against
 * PF2e's 5/10/5 diagonal count, so a cloud may fall short of a RAW diagonal path.
 */
export function planHazardMoveToward(scene, token, target, { feet, creatures = [], hazards = [], walls, throughCreatures = false } = {}) {
  const grid = scene?.grid?.size ?? 100;
  const isBlocked = wallEdges(scene, walls, grid);
  const bounds = sceneSquares(scene, grid);
  const held = (list) => listOf(list).flatMap((c) => heldBy(c, grid));
  const holdingHazards = held(hazards);
  const targetId = target?.id ?? target?.token?.id;
  const holdingCreatures = held(creatures);
  const goal = footprint(tokenOf(target), grid);
  const start = footprint(token, grid);
  const walked = [];
  const crossed = [];
  const crossedSegments = {};
  const centre = (f) => ({ x: f.gx + f.gw / 2, y: f.gy + f.gh / 2 });
  const gap = (a, b) => Math.max(b.gx - (a.gx + a.gw - 1), a.gx - (b.gx + b.gw - 1), b.gy - (a.gy + a.gh - 1), a.gy - (b.gy + b.gh - 1));
  const tryStep = (at, delta) => {
    if (edgeBlocked(isBlocked, at, delta[0], delta[1])) return null;
    const next = { ...at, gx: at.gx + delta[0], gy: at.gy + delta[1] };
    if (!insideScene(bounds, next) || holdingHazards.some((h) => overlaps(next, h.fp))) return null;
    const under = holdingCreatures.filter((c) => overlaps(next, c.fp));
    if (under.length && !throughCreatures) return null;
    return { next, under };
  };
  let at = start;
  for (let i = 0; i < Math.floor((Number(feet) || 0) / FEET_PER_SQUARE); i += 1) {
    if (gap(at, goal) <= 1) break; // beside the designated creature
    const a = centre(at);
    const g = centre(goal);
    const dx = g.x - a.x;
    const dy = g.y - a.y;
    const horizontal = Math.abs(dx) > Math.abs(dy);
    const along = (isX) => (isX ? (Math.abs(dx) < 1 ? null : DELTA[dx > 0 ? "east" : "west"]) : Math.abs(dy) < 1 ? null : DELTA[dy > 0 ? "south" : "north"]); // a gap under one square on an axis is not worth a step (no wobble along a wall)
    let step = null;
    for (const isX of [horizontal, !horizontal]) {
      const d = along(isX);
      step = d ? tryStep(at, d) : null;
      if (step) break;
    }
    if (!step) break;
    noteCrossed(step.under.filter((c) => c.id !== targetId), crossed, crossedSegments);
    walked.push(step.next);
    at = step.next;
  }
  while (walked.length && holdingCreatures.some((c) => overlaps(walked[walked.length - 1], c.fp))) walked.pop();
  const px = (fp) => ({ x: fp.gx * grid, y: fp.gy * grid });
  return { squares: walked.map(px), final: px(walked.length ? walked[walked.length - 1] : start), crossed, ...(Object.keys(crossedSegments).length ? { crossedSegments } : {}) };
}
