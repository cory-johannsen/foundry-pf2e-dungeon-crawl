/**
 * #4351: hallway width. A hallway may swell to 2 or 3 cells in the middle of a long straight run and stays one cell at both ends of the run, at every bend and crossing, and at
 * every door. Pure and Foundry-free (imports only the prng); scene and layout code feeds it geometry and uses the CELLS it returns (never wide segments: corridorTilesForSegments
 * reads `gh >= gw` as vertical, so a 3x2 block would be misread as horizontal).
 *
 *  - `hallwayWideningEnabled()`: the one gate, a constant. Off, every output elsewhere is byte-identical to before.
 *  - `targetWidth(seed, edgeId)`: the seeded ceiling 1..3 for an edge (a stream keyed on the edge id, so no existing seed's layout moves).
 *  - `widenableRows(segments, { transitCells })`: per straight segment of >= 4 cells, the interior cells (not the first or last), minus any cell another segment of the edge shares
 *    (a bend) and any transit crossing cell, trimmed so a one-cell neck stays beside every excluded cell.
 *  - `hallwaySideChecker({ cellIdOf, roomCells, plainWalls, otherWalls })`: whether a run may take a strip on one side: the flank wall is whole in the edge's own plainWalls (the strip's
 *    walls replace it), the strip and the cell beyond it lie in ONE layout cell and in no room, and NO other wall touches a strip cell: another corridor's or a stub's wall (`otherWalls`) never may,
 *    and a room's margin wall (`cuttableWalls`, the passage caps that run along the flank) only on the flank line itself, where the room build cuts it (hallwayCutWalls).
 *  - `planHallway({...})`: the extra cells. The target falls back one width at a time (3 -> 2 -> 1) per run; width 2 tries the seeded side first, then the other.
 */
import { splitmix32, seedFromString } from './prng.mjs';

const HALLWAY_WIDENING_ENABLED = true; // #4351: the two new floor pieces were accepted by the owner (2026-12-31) and the routed sweep is green
export const hallwayWideningEnabled = () => HALLWAY_WIDENING_ENABLED;

// #4357: full-width hallways (the seeded width door to door, one wide door). OFF until the owner accepts the two-cell door art; with it off nothing outside this file changes.
const FULL_WIDTH_HALLWAYS_ENABLED = false;
export const fullWidthHallwaysEnabled = () => FULL_WIDTH_HALLWAYS_ENABLED;

export const MIN_WIDENABLE_RUN = 4;
const key = (c) => `${c.gx},${c.gy}`;

function drawFor(seed, edgeId) {
  const rand = splitmix32(seedFromString(`${seed}-hallway-width-${edgeId}`));
  const width = 1 + Math.floor(rand() * 3);
  const side = rand() < 0.5 ? -1 : 1;
  return { width, side };
}

/** #4357: the edge's seeded draw `{ width: 1|2|3, side: -1|1 }` (the stream `targetWidth` reads; side -1 is west/north, 1 east/south). */
export const hallwayDraw = drawFor;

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
export function hallwaySideChecker({ cellIdOf, roomCells = new Set(), plainWalls = [], otherWalls = [], cuttableWalls = [] }) {
  const build = (walls) => {
  const vLines = new Map();
  const hLines = new Map();
  const odd = [];
  for (const w of walls) {
    const v = w.x1 === w.x2;
    const h = w.y1 === w.y2;
    if (!v && !h) { odd.push(w); continue; }
    const line = v ? w.x1 : w.y1;
    if (!Number.isInteger(line)) { odd.push(w); continue; }
    const map = v ? vLines : hLines;
    if (!map.has(line)) map.set(line, []);
    map.get(line).push(w);
  }
  /** Whether any wall of the set touches the closed cell square with a positive-length overlap (a bare corner touch does not count); `onlyOffLine` ignores walls lying ON that vertical/horizontal line. */
  return (gx, gy, ignoreLine = null) => {
    const overlap = (a, b, lo) => Math.min(Math.max(a, b), lo + 1) - Math.max(Math.min(a, b), lo) > 0;
    for (const x of [gx, gx + 1]) if (!(ignoreLine?.v === x)) for (const w of vLines.get(x) ?? []) if (overlap(w.y1, w.y2, gy)) return true;
    for (const y of [gy, gy + 1]) if (!(ignoreLine?.h === y)) for (const w of hLines.get(y) ?? []) if (overlap(w.x1, w.x2, gx)) return true;
    return odd.some((w) => {
      const xs = [Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)];
      const ys = [Math.min(w.y1, w.y2), Math.max(w.y1, w.y2)];
      return xs[1] >= gx && xs[0] <= gx + 1 && ys[1] >= gy && ys[0] <= gy + 1 && (xs[1] - xs[0] > 0 || ys[1] - ys[0] > 0) && Math.min(xs[1], gx + 1) - Math.max(xs[0], gx) >= 0 && Math.min(ys[1], gy + 1) - Math.max(ys[0], gy) >= 0;
    });
  };
  };
  const touchedOther = build(otherWalls);
  const touchedCuttable = build(cuttableWalls);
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
      if (touchedOther(strip.gx, strip.gy)) return false;
      // a cuttable wall (a room's margin passage cap) may lie ON the flank line only: the room build cuts it there
      if (touchedCuttable(strip.gx, strip.gy, vertical ? { v: line } : { h: line })) return false;
    }
    return true;
  };
}


/**
 * `{ width, extraCells, wideRows, runs }`: the strip cells to add to the edge's main cell set and the main cells they flank. `blockedCells` is a Set of "gx,gy" (every room cell and every
 * other edge's main and transit cell). `forceWidth` replaces the seeded target (tests); `sideOk(segment, side, cells)` is an optional extra per-side check (hallwaySideChecker).
 * Extra cells are listed in run order, the -1 side first. `enabled` false returns the plain plan.
 */
export function planHallway({ seed, edgeId, segments, transitCells = [], blockedCells = new Set(), enabled = hallwayWideningEnabled(), forceWidth, sideOk }) {
  if (!enabled) return { width: 1, extraCells: [], wideRows: [], runs: [] };
  const draw = drawFor(seed, edgeId);
  const target = forceWidth ?? draw.width;
  if (target < 2) return { width: 1, extraCells: [], wideRows: [], runs: [] };
  const own = new Set(transitKeys(transitCells));
  for (const s of segments ?? []) for (const c of segmentCells(s).cells) own.add(key(c));
  const taken = new Set();
  const extraCells = [];
  const wideRows = [];
  const runs = [];
  let width = 1;
  for (const run of widenableRows(segments, { transitCells })) {
    const segment = segments[run.segmentIndex];
    const free = (side) => run.cells.every((c) => {
      const strip = stripCell(c, run.axis, side);
      const k = key(strip);
      if (blockedCells.has(k) || own.has(k) || taken.has(k)) return false;
      // a strip cell beside another cell of THIS edge (the leg after a bend) would open a joint onto it: refused
      const outer = stripCell(c, run.axis, side, 2);
      const alongBack = run.axis === 'v' ? { gx: strip.gx, gy: strip.gy - 1 } : { gx: strip.gx - 1, gy: strip.gy };
      const alongFwd = run.axis === 'v' ? { gx: strip.gx, gy: strip.gy + 1 } : { gx: strip.gx + 1, gy: strip.gy };
      return ![outer, alongBack, alongFwd].some((n) => own.has(key(n)));
    }) && (!sideOk || sideOk(segment, side, run.cells));
    const sides = target >= 3 && free(-1) && free(1) ? [-1, 1] : (() => {
      const order = draw.side < 0 ? [-1, 1] : [1, -1];
      const one = order.find((s) => free(s));
      return one === undefined ? [] : [one];
    })();
    if (!sides.length) continue;
    width = Math.max(width, sides.length + 1);
    runs.push({ segmentIndex: run.segmentIndex, axis: run.axis, cells: run.cells, sides });
    for (const c of run.cells) {
      wideRows.push(c);
      for (const side of sides) {
        const cell = stripCell(c, run.axis, side);
        taken.add(key(cell));
        extraCells.push(cell);
      }
    }
  }
  return width === 1 ? { width: 1, extraCells: [], wideRows: [], runs: [] } : { width, extraCells, wideRows, runs };
}

/**
 * The edge's `plainWalls` with each swelling run's one-cell flank on a strip side replaced by the strip's own perimeter: the flank is cut out of the collinear wall over the run's rows,
 * and the strip's outer line plus the two short cross lines at the swelling's ends are added (the necks keep their flank). Pure; `plan.runs` comes from planHallway. A plan with no
 * runs returns `plainWalls` itself.
 */
export function hallwayWalls(plainWalls, segments, plan) {
  return hallwayCut(plainWalls, segments, plan, true);
}

/** Only the cut half of hallwayWalls: `walls` with each swelling run's flank removed over the run's rows (a room's margin passage caps), nothing added. */
export function hallwayCutWalls(walls, segments, plan) {
  return hallwayCut(walls, segments, plan, false);
}

function hallwayCut(sourceWalls, segments, plan, addStrip) {
  if (!plan?.runs?.length) return sourceWalls;
  let walls = sourceWalls.map((w) => ({ ...w }));
  const added = [];
  for (const run of plan.runs) {
    const segment = segments[run.segmentIndex];
    const vertical = segment.gh >= segment.gw;
    const base = vertical ? Math.floor(segment.gx) : Math.floor(segment.gy);
    const lo = vertical ? run.cells[0].gy : run.cells[0].gx;
    const hi = (vertical ? run.cells[run.cells.length - 1].gy : run.cells[run.cells.length - 1].gx) + 1;
    for (const side of run.sides) {
      const flank = base + (side > 0 ? 1 : 0);
      const outer = flank + side;
      const next = [];
      for (const w of walls) {
        const onLine = vertical ? w.x1 === flank && w.x2 === flank : w.y1 === flank && w.y2 === flank;
        if (!onLine) { next.push(w); continue; }
        const a = vertical ? Math.min(w.y1, w.y2) : Math.min(w.x1, w.x2);
        const b = vertical ? Math.max(w.y1, w.y2) : Math.max(w.x1, w.x2);
        if (b <= lo || a >= hi) { next.push(w); continue; }
        const piece = (from, to) => (vertical ? { ...w, x1: flank, x2: flank, y1: from, y2: to } : { ...w, y1: flank, y2: flank, x1: from, x2: to });
        if (a < lo) next.push(piece(a, lo));
        if (b > hi) next.push(piece(hi, b));
      }
      walls = next;
      const line = (from, to, at) => (vertical ? { x1: at, y1: from, x2: at, y2: to } : { x1: from, y1: at, x2: to, y2: at });
      const cross = (at) => (vertical ? { x1: Math.min(flank, outer), y1: at, x2: Math.max(flank, outer), y2: at } : { x1: at, y1: Math.min(flank, outer), x2: at, y2: Math.max(flank, outer) });
      if (addStrip) added.push(line(lo, hi, outer), cross(lo), cross(hi));
    }
  }
  return [...walls, ...added];
}

/** #4357: the door of a hallway is `min(width, 2)` cells: one wide opening, never wider than 2 or than the hallway. */
export const doorWidthFor = (width) => Math.min(width, 2);

/**
 * #4357: the full-width footprint of a hallway: `segments` plus its `transitCells` (the edge's own spine, one cell wide) inflated to `width` cells. Returns CELLS (never wide
 * segments, corridorTilesForSegments would misread them): the spine cells first in spine order (floored once), then the strip cells, de-duplicated. A strip cell lies on `side` of each
 * spine cell across its run (width 2) or on both sides (width 3); a bend (a cell on a horizontal and a vertical run) also takes the diagonal cells, which closes the outer corner.
 * A wider (#555) bridge segment adds nothing. Width 1 is the spine.
 */
export function footprintCells(segments, transitCells, { width, side }) {
  const all = [...(segments ?? [])];
  for (const t of transitCells ?? []) {
    if (Array.isArray(t?.corridorSegments)) all.push(...t.corridorSegments);
    else if (Number.isFinite(t?.gx) && Number.isFinite(t?.gy)) all.push({ gx: Math.floor(t.gx), gy: Math.floor(t.gy), gw: 1, gh: 1 });
  }
  const spine = [];
  const axes = new Map();
  for (const segment of all) {
    const { vertical, cells } = segmentCells(segment);
    for (const c of cells) {
      const k = key(c);
      if (!axes.has(k)) { axes.set(k, { cell: c, h: false, v: false, lone: false }); spine.push(c); }
      // a single-cell segment has no direction of its own: it only decides the axis when no run covers the cell
      const entry = axes.get(k);
      if (cells.length > 1) entry[vertical ? 'v' : 'h'] = true;
      else entry.lone = true;
    }
  }
  if (width <= 1) return spine;
  const offsets = width >= 3 ? [-1, 1] : [side];
  const out = new Set(spine.map(key));
  const strip = [];
  const add = (gx, gy) => {
    const k = `${gx},${gy}`;
    if (!out.has(k)) { out.add(k); strip.push({ gx, gy }); }
  };
  for (const c of spine) {
    const a = axes.get(key(c));
    const h = a.h;
    const v = a.v || (!a.h && a.lone);
    for (const o of offsets) {
      if (h) add(c.gx, c.gy + o);
      if (v) add(c.gx + o, c.gy);
    }
    if (h && v) for (const ox of offsets) for (const oy of offsets) add(c.gx + ox, c.gy + oy);
  }
  return [...spine, ...strip];
}

/**
 * #4357: the door's cells on the room face for a hallway whose spine enters at `spineDoorCell`. `inwardAxis` is the axis the hallway runs along at the door ('v' enters a horizontal face,
 * so the second cell lies on gx; 'h' the other way). The spine cell alone at width 1; at widths 2 and 3 also its `side` neighbour (the third cell of a 3-wide hallway is not a door cell).
 */
export function doorCellsAt(spineDoorCell, inwardAxis, { width, side }) {
  const cells = [{ gx: spineDoorCell.gx, gy: spineDoorCell.gy }];
  if (width >= 2) cells.push(inwardAxis === 'v' ? { gx: spineDoorCell.gx + side, gy: spineDoorCell.gy } : { gx: spineDoorCell.gx, gy: spineDoorCell.gy + side });
  return cells;
}

/**
 * #4357: whether a footprint may be built. No cell is in `blockedCells` (a Set of "gx,gy": every room cell and every other edge's cell), and every strip cell (a cell of `cells` that is not
 * in `spine`) lies in the same layout cell (`cellIdOf(gx, gy)`) as a spine cell beside it, the #4351 rule that keeps a strip from reaching across a cell boundary's walls.
 */
export function footprintFits({ cells, spine = [], blockedCells = new Set(), cellIdOf }) {
  if (cells.some((c) => blockedCells.has(key(c)))) return false;
  if (!cellIdOf) return true;
  const spineKeys = new Set(spine.map(key));
  for (const c of cells) {
    if (spineKeys.has(key(c))) continue;
    const id = cellIdOf(c.gx, c.gy);
    const beside = spine.some((s) => Math.abs(s.gx - c.gx) <= 1 && Math.abs(s.gy - c.gy) <= 1 && cellIdOf(s.gx, s.gy) === id);
    if (!beside) return false;
  }
  return true;
}

/**
 * #4357: the outline of a footprint: every unit edge between a footprint cell and a cell outside it, merged into maximal collinear walls `{ x1, y1, x2, y2 }` (grid units, lower end first),
 * sorted. The walls a full-width hallway brings with it; an edge that lies on a room face is the caller's to drop (the room's own enclosure walls it).
 */
export function footprintPerimeter(cells) {
  const set = new Set(cells.map(key));
  const horizontal = new Map(); // y -> sorted x list of unit walls from (x, y) to (x + 1, y)
  const vertical = new Map(); // x -> y list of unit walls from (x, y) to (x, y + 1)
  const push = (map, line, at) => { if (!map.has(line)) map.set(line, []); map.get(line).push(at); };
  for (const c of cells) {
    if (!set.has(`${c.gx},${c.gy - 1}`)) push(horizontal, c.gy, c.gx);
    if (!set.has(`${c.gx},${c.gy + 1}`)) push(horizontal, c.gy + 1, c.gx);
    if (!set.has(`${c.gx - 1},${c.gy}`)) push(vertical, c.gx, c.gy);
    if (!set.has(`${c.gx + 1},${c.gy}`)) push(vertical, c.gx + 1, c.gy);
  }
  const out = [];
  const merge = (map, make) => {
    for (const [line, list] of map) {
      const sorted = [...list].sort((a, b) => a - b);
      let start = sorted[0];
      let prev = sorted[0];
      for (let i = 1; i <= sorted.length; i += 1) {
        if (i < sorted.length && sorted[i] === prev + 1) { prev = sorted[i]; continue; }
        out.push(make(line, start, prev + 1));
        start = sorted[i];
        prev = sorted[i];
      }
    }
  };
  merge(horizontal, (y, x1, x2) => ({ x1, y1: y, x2, y2: y }));
  merge(vertical, (x, y1, y2) => ({ x1: x, y1, x2: x, y2 }));
  return out.sort((a, b) => (a.x1 - b.x1) || (a.y1 - b.y1) || (a.x2 - b.x2) || (a.y2 - b.y2));
}

/**
 * #4357: `walls` with every unit of wall that lies on an edge BETWEEN two footprint cells removed (a wall across the inside of the hallway: a layout-cell containment wall the hallway crosses, a
 * room's margin cap along its flank). The rest of each wall is kept, split where a piece was cut; other fields are carried. Walls that are not axis-aligned are kept as they are.
 */
export function cutInnerEdges(walls, cells) {
  if (!cells.length || !walls.length) return walls;
  const set = new Set(cells.map(key));
  const inner = (w, at) => (w.y1 === w.y2
    ? set.has(`${at},${w.y1 - 1}`) && set.has(`${at},${w.y1}`)
    : set.has(`${w.x1 - 1},${at}`) && set.has(`${w.x1},${at}`));
  const out = [];
  for (const w of walls) {
    const horizontal = w.y1 === w.y2;
    if (!horizontal && w.x1 !== w.x2) { out.push(w); continue; }
    const a = horizontal ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2);
    const b = horizontal ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2);
    if (!Number.isInteger(a) || !Number.isInteger(b)) { out.push(w); continue; }
    let start = null;
    const flush = (end) => {
      if (start === null) return;
      out.push(horizontal ? { ...w, x1: start, x2: end } : { ...w, y1: start, y2: end });
      start = null;
    };
    let touched = false;
    for (let at = a; at < b; at += 1) {
      if (inner(w, at)) { touched = true; flush(at); } else if (start === null) start = at;
    }
    if (!touched) { out.push(w); continue; }
    flush(b);
  }
  return out;
}
