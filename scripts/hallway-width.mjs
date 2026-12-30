/**
 * #4351: hallway width. A hallway may swell to 2 or 3 cells in the middle of a long straight run and stays one cell at both ends of the run, at every bend and crossing, and at
 * every door. Pure and Foundry-free (imports only the prng); scene and layout code feeds it geometry and uses the CELLS it returns (never wide segments: corridorTilesForSegments
 * reads `gh >= gw` as vertical, so a 3x2 block would be misread as horizontal).
 *
 *  - `hallwayWideningEnabled()`: the one gate, a constant. Off, every output elsewhere is byte-identical to before.
 *  - `targetWidth(seed, edgeId)`: the seeded ceiling 1..3 for an edge (a stream keyed on the edge id, so no existing seed's layout moves).
 *  - `widenableRows(segments, { transitCells })`: per straight segment of >= 4 cells, the interior cells (not the first or last), minus any cell another segment of the edge shares
 *    (a bend) and any transit crossing cell, trimmed so a one-cell neck stays beside every excluded cell.
 *  - `hallwaySideChecker({ cellIdOf, roomCells, plainWalls })`: whether a run may take a strip on one side: the flank wall is whole in the edge's own plainWalls (the strip's walls
 *    replace it) and the strip and the cell beyond it lie in ONE layout cell (no margin or buffer wall inside) and in no room.
 *  - `planHallway({...})`: the extra cells. The target falls back one width at a time (3 -> 2 -> 1) per run; width 2 tries the seeded side first, then the other.
 */
import { splitmix32, seedFromString } from './prng.mjs';

const HALLWAY_WIDENING_ENABLED = false; // flipped only when the two new floor pieces are accepted and the routed sweep is green (#4351)
export const hallwayWideningEnabled = () => HALLWAY_WIDENING_ENABLED;

export const MIN_WIDENABLE_RUN = 4;
const key = (c) => `${c.gx},${c.gy}`;

function drawFor(seed, edgeId) {
  const rand = splitmix32(seedFromString(`${seed}-hallway-width-${edgeId}`));
  const width = 1 + Math.floor(rand() * 3);
  const side = rand() < 0.5 ? -1 : 1;
  return { width, side };
}

/** The seeded width ceiling (1, 2 or 3) for an edge. */
export const targetWidth = (seed, edgeId) => drawFor(seed, edgeId).width;

/** The cells of one 1-wide straight segment, floored once like corridorTilesForSegments; null for a wider (#555) bridge. */
function segmentCells(segment) {
  const vertical = segment.gh >= segment.gw;
  const length = Math.ceil(vertical ? segment.gh : segment.gw);
  const cross = Math.max(1, Math.round(vertical ? segment.gw : segment.gh));
  if (cross > 1) return { vertical, cells: [], wide: true };
  const baseGx = Math.floor(segment.gx);
  const baseGy = Math.floor(segment.gy);
  const cells = [];
  for (let i = 0; i < length; i += 1) cells.push({ gx: baseGx + (vertical ? 0 : i), gy: baseGy + (vertical ? i : 0) });
  return { vertical, cells, wide: false };
}

const transitKeys = (transitCells) => {
  const out = new Set();
  for (const t of transitCells ?? []) {
    if (Array.isArray(t?.corridorSegments)) for (const s of t.corridorSegments) for (const c of segmentCells(s).cells) out.add(key(c));
    else if (Number.isFinite(t?.gx) && Number.isFinite(t?.gy)) out.add(key({ gx: Math.floor(t.gx), gy: Math.floor(t.gy) }));
  }
  return out;
};

/** `[{ segmentIndex, cells, axis: 'h' | 'v' }]`: the interior cells of each straight run of >= 4 cells that may swell. */
export function widenableRows(segments, { transitCells = [] } = {}) {
  const parsed = (segments ?? []).map(segmentCells);
  const count = new Map();
  for (const p of parsed) for (const c of p.cells) count.set(key(c), (count.get(key(c)) ?? 0) + 1);
  const transit = transitKeys(transitCells);
  const out = [];
  parsed.forEach((p, segmentIndex) => {
    if (p.wide || p.cells.length < MIN_WIDENABLE_RUN) return;
    const last = p.cells.length - 1;
    const ineligible = (i) => i <= 0 || i >= last || count.get(key(p.cells[i])) > 1 || transit.has(key(p.cells[i]));
    let group = [];
    const flush = () => {
      if (group.length) {
        // a group end beside an excluded INTERIOR cell loses that end row so a one-cell neck remains
        const lo = group[0], hi = group[group.length - 1];
        let a = lo, b = hi;
        if (lo - 1 > 0 && ineligible(lo - 1)) a += 1;
        if (hi + 1 < last && ineligible(hi + 1)) b -= 1;
        const cells = [];
        for (let i = a; i <= b; i += 1) cells.push(p.cells[i]);
        if (cells.length) out.push({ segmentIndex, cells, axis: p.vertical ? 'v' : 'h' });
      }
      group = [];
    };
    for (let i = 1; i < last; i += 1) {
      if (ineligible(i)) flush();
      else group.push(i);
    }
    flush();
  });
  return out;
}

const stripCell = (cell, axis, side, step = 1) => ({ gx: cell.gx + (axis === 'v' ? side * step : 0), gy: cell.gy + (axis === 'h' ? side * step : 0) });

/**
 * `ok(segment, side, cells)`: true when every cell of the run rows may take a strip on `side` (-1 west/north, +1 east/south). The flank line at the cell's side must be covered
 * by one plain wall for every row, and the cell, its strip cell and the cell beyond must lie in one layout cell (`cellIdOf(gx, gy)`) and in no room (`roomCells`, "gx,gy" keys).
 */
export function hallwaySideChecker({ cellIdOf, roomCells = new Set(), plainWalls = [] }) {
  return (segment, side, cells) => {
    if (!cells?.length) return false;
    const vertical = segment.gh >= segment.gw;
    const base = vertical ? Math.floor(segment.gx) : Math.floor(segment.gy);
    const line = base + (side > 0 ? 1 : 0);
    for (const c of cells) {
      const lo = vertical ? c.gy : c.gx;
      const hi = lo + 1;
      const covered = plainWalls.some((w) => (vertical
        ? w.x1 === line && w.x2 === line && Math.min(w.y1, w.y2) <= lo && Math.max(w.y1, w.y2) >= hi
        : w.y1 === line && w.y2 === line && Math.min(w.x1, w.x2) <= lo && Math.max(w.x1, w.x2) >= hi));
      if (!covered) return false;
      const axis = vertical ? 'v' : 'h';
      const strip = stripCell(c, axis, side);
      const ring = stripCell(c, axis, side, 2);
      if (roomCells.has(key(strip)) || roomCells.has(key(ring))) return false;
      const id = cellIdOf(c.gx, c.gy);
      if (cellIdOf(strip.gx, strip.gy) !== id || cellIdOf(ring.gx, ring.gy) !== id) return false;
    }
    return true;
  };
}

const PLAIN = Object.freeze({ width: 1, extraCells: [], wideRows: [] });

/**
 * `{ width, extraCells, wideRows }`: the strip cells to add to the edge's main cell set and the main cells they flank. `blockedCells` is a Set of "gx,gy" (every room cell and every
 * other edge's main and transit cell). `forceWidth` replaces the seeded target (tests); `sideOk(segment, side, cells)` is an optional extra per-side check (hallwaySideChecker).
 * Extra cells are listed in run order, the -1 side first. `enabled` false returns the plain plan.
 */
export function planHallway({ seed, edgeId, segments, transitCells = [], blockedCells = new Set(), enabled = hallwayWideningEnabled(), forceWidth, sideOk }) {
  if (!enabled) return { ...PLAIN, extraCells: [], wideRows: [] };
  const draw = drawFor(seed, edgeId);
  const target = forceWidth ?? draw.width;
  if (target < 2) return { ...PLAIN, extraCells: [], wideRows: [] };
  const own = new Set();
  for (const s of segments ?? []) for (const c of segmentCells(s).cells) own.add(key(c));
  const taken = new Set();
  const extraCells = [];
  const wideRows = [];
  let width = 1;
  for (const run of widenableRows(segments, { transitCells })) {
    const segment = segments[run.segmentIndex];
    const free = (side) => run.cells.every((c) => {
      const k = key(stripCell(c, run.axis, side));
      return !blockedCells.has(k) && !own.has(k) && !taken.has(k);
    }) && (!sideOk || sideOk(segment, side, run.cells));
    const sides = target >= 3 && free(-1) && free(1) ? [-1, 1] : (() => {
      const order = draw.side < 0 ? [-1, 1] : [1, -1];
      const one = order.find((s) => free(s));
      return one === undefined ? [] : [one];
    })();
    if (!sides.length) continue;
    width = Math.max(width, sides.length + 1);
    for (const c of run.cells) {
      wideRows.push(c);
      for (const side of sides) {
        const cell = stripCell(c, run.axis, side);
        taken.add(key(cell));
        extraCells.push(cell);
      }
    }
  }
  return width === 1 ? { width: 1, extraCells: [], wideRows: [] } : { width, extraCells, wideRows };
}
