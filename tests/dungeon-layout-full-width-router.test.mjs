// #4357 Task 3a: the lane placer and the router reserve a hallway's full-width FOOTPRINT (the spine inflated on the seeded side, both sides at width 3) and fall back one width at a time.
// With no `width` on a chain and no `widthFor` the outputs are today's (the existing router tests and tests/dungeon-layout-default-identical.test.mjs run unmodified).
import { describe, it, expect } from 'vitest';
import {
  makeLanePlacer, makeRoutingFor, routeEdgesTopologyAware, cellBounds, transitCellCrossing, COLUMN_STRIDE,
} from '../scripts/dungeon-layout.mjs';
import { footprintCells, doorWidthFor, hallwayDraw } from '../scripts/hallway-width.mjs';
import { buildSweepLayout } from './helpers/layout-sweep.mjs';
import { routerInputsFor, fixtureInputs } from './helpers/router-layout.mjs';

const cell = cellBounds(1, 0);
const straight = (id, x, extra = {}) => ({
  id, seed: 'fw', cells: [{ rank: 1, col: 0, entrySide: 'north', exitSide: 'south' }], c0: x, cn: x, baseline: [x], ...extra,
});
const cellsOf = (placer, id) => placer.placed.get(id);

describe('makeLanePlacer: the footprint, not the spine, is what may not overlap', () => {
  it('a width-1 chain behaves as today (explicit width 1 equals no width)', () => {
    const a = makeLanePlacer();
    const b = makeLanePlacer();
    const xs = [cell.gx + 3, cell.gx + 4, cell.gx + 6];
    const ra = xs.map((x, i) => a.tryPlace(straight(`e${i}`, x)));
    const rb = xs.map((x, i) => b.tryPlace(straight(`e${i}`, x, { width: 1, side: 1 })));
    expect(ra).toEqual([true, true, true]);
    expect(rb).toEqual(ra);
    expect([...b.placedByCell]).toEqual([...a.placedByCell]);
  });
  it('a width-2 chain on side +1 refuses a neighbour one cell east but not one cell west', () => {
    const p = makeLanePlacer();
    expect(p.tryPlace(straight('wide', cell.gx + 5, { width: 2, side: 1 }))).toBe(true);
    expect(p.tryPlace(straight('east', cell.gx + 6))).toBe(false);
    expect(p.tryPlace(straight('west', cell.gx + 4))).toBe(true);
    expect(p.tryPlace(straight('clear', cell.gx + 7))).toBe(true);
  });
  it('a width-2 chain on side -1 refuses a neighbour one cell west', () => {
    const p = makeLanePlacer();
    expect(p.tryPlace(straight('wide', cell.gx + 5, { width: 2, side: -1 }))).toBe(true);
    expect(p.tryPlace(straight('west', cell.gx + 4))).toBe(false);
    expect(p.tryPlace(straight('east', cell.gx + 6))).toBe(true);
  });
  it('a width-3 chain refuses a neighbour on either side', () => {
    const p = makeLanePlacer();
    expect(p.tryPlace(straight('wide', cell.gx + 5, { width: 3, side: 1 }))).toBe(true);
    expect(p.tryPlace(straight('west', cell.gx + 4))).toBe(false);
    expect(p.tryPlace(straight('east', cell.gx + 6))).toBe(false);
  });
  it('a width-3 chain hugging an already placed floor is refused', () => {
    const p = makeLanePlacer();
    expect(p.tryPlace(straight('narrow', cell.gx + 4))).toBe(true);
    expect(p.tryPlace(straight('wide', cell.gx + 5, { width: 3, side: 1 }))).toBe(false);
    expect(p.tryPlace(straight('wide2', cell.gx + 5, { width: 2, side: 1 }))).toBe(true);
  });
  it('a footprint that would leave the layout cell is refused (the strip must stay in the spine cell\'s layout cell)', () => {
    const p = makeLanePlacer();
    expect(p.tryPlace(straight('edge', cell.gx + COLUMN_STRIDE - 1, { width: 2, side: 1 }))).toBe(false);
    expect(p.tryPlace(straight('edge-ok', cell.gx + COLUMN_STRIDE - 1, { width: 2, side: -1 }))).toBe(true);
    expect(p.tryPlace(straight('west-edge', cell.gx, { width: 3, side: 1 }))).toBe(false);
  });
  it('a footprint over an avoid rect is refused at width 2 and up, and the spine alone is not judged against it', () => {
    const avoid = [{ gx: cell.gx + 6, gy: cell.gy + 2, gw: 1, gh: 1 }];
    expect(makeLanePlacer().tryPlace(straight('a', cell.gx + 5, { width: 2, side: 1, avoid }))).toBe(false);
    expect(makeLanePlacer().tryPlace(straight('b', cell.gx + 5, { width: 2, side: -1, avoid }))).toBe(true);
    expect(makeLanePlacer().tryPlace(straight('c', cell.gx + 5, { avoid }))).toBe(true);
  });
  it('the coordinates are unchanged by a width (a straight chain keeps its pinned coordinate)', () => {
    const p = makeLanePlacer();
    p.tryPlace(straight('wide', cell.gx + 5, { width: 3, side: 1 }));
    expect(cellsOf(p, 'wide')).toEqual([cell.gx + 5, cell.gx + 5]);
  });
});

const footprintOf = (seed, edgeId, lanes, { width, side }) => {
  const floors = [];
  for (const [key, l] of lanes) {
    const [rank, col] = key.split(',').map(Number);
    floors.push(...transitCellCrossing(seed, rank, col, l.entrySide, l.exitSide, edgeId, { forcedEntryPoint: l.entryPoint, forcedExitPoint: l.exitPoint }).corridorSegments);
  }
  return footprintCells(floors, [], { width, side }).map((c) => `${c.gx},${c.gy}`);
};

describe('routeEdgesTopologyAware with widthFor', () => {
  const layouts = Array.from({ length: 60 }, (_, i) => buildSweepLayout(i, { layoutVersion: 3 }));
  const wideFor = (seed, width) => (id) => ({ width, side: hallwayDraw(seed, id).side });
  it('no widthFor, or width 1 everywhere, gives today\'s result and an empty widthByEdge', () => {
    for (const layout of layouts) {
      const inputs = routerInputsFor(layout);
      const base = routeEdgesTopologyAware(inputs);
      const ones = routeEdgesTopologyAware({ ...inputs, widthFor: () => ({ width: 1, side: 1 }) });
      expect(ones.lanes).toEqual(base.lanes);
      expect(ones.unresolvable).toEqual(base.unresolvable);
      expect(ones.blockedByEdge).toEqual(base.blockedByEdge);
      expect(base.widthByEdge.size).toBe(0);
      expect(ones.widthByEdge.size).toBe(0);
    }
  });
  it('every reported width is 2 or 3 with its side and door width, and no two placed footprints share a cell', () => {
    let wideEdges = 0;
    for (const layout of layouts) {
      const inputs = routerInputsFor(layout);
      const r = routeEdgesTopologyAware({ ...inputs, widthFor: wideFor(inputs.seed, 3) });
      const owner = new Map();
      for (const [edgeId, lanes] of r.lanes) {
        const w = r.widthByEdge.get(edgeId) ?? { width: 1, side: 1 };
        if (r.widthByEdge.has(edgeId)) {
          wideEdges += 1;
          expect([2, 3]).toContain(w.width);
          expect(w.side).toBe(hallwayDraw(inputs.seed, edgeId).side);
          expect(w.doorWidth).toBe(doorWidthFor(w.width));
        }
        for (const k of footprintOf(inputs.seed, edgeId, lanes, w)) {
          expect(owner.has(k), `${edgeId} and ${owner.get(k)} share ${k}`).toBe(false);
          owner.set(k, edgeId);
        }
      }
    }
    expect(wideEdges).toBeGreaterThan(0);
  });
  it('no footprint enters any room rect', () => {
    for (const layout of layouts) {
      const inputs = routerInputsFor(layout);
      const r = routeEdgesTopologyAware({ ...inputs, widthFor: wideFor(inputs.seed, 3) });
      const rects = Object.entries(inputs.positionByRoomId).map(([id, p]) => [id, layout.rect?.[id]]).filter(([, rc]) => rc);
      for (const [edgeId, lanes] of r.lanes) {
        const w = r.widthByEdge.get(edgeId);
        if (!w) continue;
        for (const k of footprintOf(inputs.seed, edgeId, lanes, w)) {
          const [gx, gy] = k.split(',').map(Number);
          for (const [id, rc] of rects) expect(gx >= rc.gx && gx < rc.gx + rc.gw && gy >= rc.gy && gy < rc.gy + rc.gh, `${edgeId} ${k} in ${id}`).toBe(false);
        }
      }
    }
  });
  it('a narrower width is taken instead of losing the edge: nothing unresolvable at width 3 was resolvable at width 1', () => {
    for (const layout of layouts) {
      const inputs = routerInputsFor(layout);
      const narrow = new Set(routeEdgesTopologyAware(inputs).unresolvable);
      const r = routeEdgesTopologyAware({ ...inputs, widthFor: wideFor(inputs.seed, 3) });
      for (const id of r.unresolvable) expect(narrow.has(id), `${id} lost to the width`).toBe(true);
    }
  });
});

describe('routeEdgesTopologyAware on hand-built grids', () => {
  const room = (rank, col) => ({ rank, col });
  it('a straight run through free cells takes the full width 3 on either side, with its door width 2', () => {
    const inputs = fixtureInputs({ a: room(0, 0), b: room(5, 0) }, { a: ['b'] });
    for (const side of [-1, 1]) {
      const r = routeEdgesTopologyAware({ ...inputs, widthFor: () => ({ width: 3, side }) });
      expect(r.unresolvable).toEqual([]);
      expect(r.widthByEdge.get('a->b')).toEqual({ width: 3, side, doorWidth: 2 });
    }
  });
  it('a width-2 request is never widened to 3, and width 1 stays absent', () => {
    const inputs = fixtureInputs({ a: room(0, 0), b: room(5, 0) }, { a: ['b'] });
    expect(routeEdgesTopologyAware({ ...inputs, widthFor: () => ({ width: 2, side: 1 }) }).widthByEdge.get('a->b').width).toBe(2);
    expect(routeEdgesTopologyAware({ ...inputs, widthFor: () => ({ width: 1, side: 1 }) }).widthByEdge.size).toBe(0);
  });
  it('two parents of one merge room: both placed, footprints disjoint, the second narrows when the first took the room', () => {
    const inputs = fixtureInputs({ p1: room(0, 0), p2: room(0, 1), m: room(4, 0) }, { p1: ['m'], p2: ['m'] });
    const r = routeEdgesTopologyAware({ ...inputs, widthFor: () => ({ width: 3, side: -1 }) });
    expect(r.unresolvable).toEqual([]);
    expect(r.lanes.size).toBe(2);
    expect(r.widthByEdge.get('p1->m').width).toBe(3);
    expect(r.widthByEdge.get('p2->m').width).toBe(2);
  });
});

describe('makeRoutingFor carries the width', () => {
  const lanes = new Map([['a->b', new Map()], ['c->d', new Map()]]);
  it('an edge in widthByEdge gets width, side and doorWidth; others get none', () => {
    const routingFor = makeRoutingFor({ lanes, blockedByEdge: new Map(), unresolvable: [], widthByEdge: new Map([['a->b', { width: 3, side: -1, doorWidth: 2 }]]) });
    expect(routingFor('a->b')).toMatchObject({ width: 3, side: -1, doorWidth: 2 });
    expect(routingFor('c->d')).toEqual({ blockedCells: undefined, lanes: new Map() });
  });
  it('without widthByEdge the result is today\'s', () => {
    const routingFor = makeRoutingFor({ lanes, blockedByEdge: new Map(), unresolvable: [] });
    expect(routingFor('a->b')).toEqual({ blockedCells: undefined, lanes: new Map() });
  });
});
