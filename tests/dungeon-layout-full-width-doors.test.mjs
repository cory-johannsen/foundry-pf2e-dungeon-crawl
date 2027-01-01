// #4357 Task 3b: a wide hallway's door. buildEdgeCorridor widens its source door wall and target entry wall to `routing.doorWidth` cells toward the seeded `side`, inside the slot each door owns,
// and cuts the plain walls that would have covered the new cells. The spine (corridorSegments, exitPoint) never changes, and an edge with no `doorWidth` is built exactly as today.
import { describe, it, expect } from 'vitest';
import {
  buildEdgeCorridor, routeEdgesTopologyAware, makeRoutingFor, roomRect, outgoingMarginOffset, widenDoorWall, cutWallsOver,
} from '../scripts/dungeon-layout.mjs';
import { fixtureInputs } from './helpers/router-layout.mjs';

const room = (rank, col) => ({ rank, col });
const lengthOf = (w) => Math.abs(w.x2 - w.x1) + Math.abs(w.y2 - w.y1);
const lo = (w) => (w.y1 === w.y2 ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2));
const hi = (w) => (w.y1 === w.y2 ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2));
const overlap = (a, b) => (a.y1 === a.y2 && b.y1 === b.y2 && a.y1 === b.y1 && Math.min(hi(a), hi(b)) - Math.max(lo(a), lo(b)) > 0)
  || (a.x1 === a.x2 && b.x1 === b.x2 && a.x1 === b.x1 && Math.min(hi(a), hi(b)) - Math.max(lo(a), lo(b)) > 0);

function build(pos, edges, id, { width, side, slotOverride, planOverride, faces } = {}) {
  const inputs = fixtureInputs(pos, edges, faces ? { faces } : {});
  // the scene overlays the accepted width on the router's own lane (the lanes are the width-1 ones)
  const lanes = makeRoutingFor(routeEdgesTopologyAware(inputs));
  const routingFor = (edgeId) => (width ? { ...lanes(edgeId), width, side, doorWidth: Math.min(width, 2) } : lanes(edgeId));
  const [src, to] = id.split('->');
  const slot = slotOverride ?? inputs.slotsForRoom(to).find((s) => s.sourceId === src).slot;
  const plan = planOverride ? planOverride(inputs.planFor(src).get(to)) : inputs.planFor(src).get(to);
  const args = [inputs.seed, src, to, roomRect(inputs.seed, src, pos[src].rank, pos[src].col), roomRect(inputs.seed, to, pos[to].rank, pos[to].col),
    pos[src], pos[to], plan.face, slot, inputs.occupiedCells, inputs.incomingFaceByRoomId[to], plan];
  return { res: buildEdgeCorridor(...args, routingFor(id)), base: buildEdgeCorridor(...args, undefined), routing: routingFor(id), slot, plan, inputs, args, routingFor };
}

describe('buildEdgeCorridor with routing.doorWidth', () => {
  const pos = { a: room(0, 0), b: room(5, 0) };
  const edges = { a: ['b'] };
  it('an edge with no width is built exactly as today', () => {
    const { res, base, routing } = build(pos, edges, 'a->b');
    expect(routing.doorWidth).toBeUndefined();
    expect(res).toEqual(base);
  });
  it('a 2-cell door: both door walls are two cells long, inside their slots, on the seeded side of the spine door cell', () => {
    for (const side of [-1, 1]) {
      for (const width of [2, 3]) {
        const { res, base, routing, slot } = build(pos, edges, 'a->b', { width, side });
        expect(routing.doorWidth).toBe(2);
        expect(lengthOf(res.doorWall)).toBe(2);
        expect(lengthOf(res.revealDoorWall)).toBe(2);
        expect(lo(res.revealDoorWall)).toBeGreaterThanOrEqual(slot.x1);
        expect(hi(res.revealDoorWall)).toBeLessThanOrEqual(slot.x2);
        // the spine door cell is one of the two, and the second is on the side
        const spine = base.doorWall;
        expect(side > 0 ? lo(res.doorWall) : hi(res.doorWall)).toBe(side > 0 ? lo(spine) : hi(spine));
        expect(res.corridorSegments).toEqual(base.corridorSegments);
        expect(res.transitCells).toEqual(base.transitCells);
      }
    }
  });
  it('no plain wall covers a widened door wall', () => {
    const { res } = build(pos, edges, 'a->b', { width: 2, side: 1 });
    for (const w of res.plainWalls) {
      expect(overlap(w, res.doorWall), 'source door').toBe(false);
      expect(overlap(w, res.revealDoorWall), 'entry door').toBe(false);
    }
  });
  it('the plain walls lose exactly the cell the wide door took (their other pieces stay)', () => {
    const lineLen = (walls, door) => walls.filter((w) => (door.y1 === door.y2 ? w.y1 === w.y2 && w.y1 === door.y1 : w.x1 === w.x2 && w.x1 === door.x1))
      .reduce((n, w) => n + hi(w) - lo(w), 0);
    for (const side of [-1, 1]) {
      const { res, base } = build(pos, edges, 'a->b', { width: 2, side });
      const before = lineLen(base.plainWalls, base.revealDoorWall);
      expect(before).toBeGreaterThan(0);
      expect(lineLen(res.plainWalls, res.revealDoorWall)).toBe(before - 1);
    }
  });
  it('a slot exactly two cells long holds the wide door on the side that stays inside it and not on the other', () => {
    const inputs = fixtureInputs(pos, edges);
    const slot = inputs.slotsForRoom('b')[0].slot;
    const exact = { ...slot, x2: slot.x1 + 2 };
    expect(lengthOf(build(pos, edges, 'a->b', { width: 2, side: 1, slotOverride: exact }).res.revealDoorWall)).toBe(2);
    expect(lengthOf(build(pos, edges, 'a->b', { width: 2, side: -1, slotOverride: exact }).res.revealDoorWall)).toBe(1);
  });
  it('a slot that cannot hold two cells keeps a one-cell door at that end only (the hallway keeps its width)', () => {
    const inputs = fixtureInputs(pos, edges);
    const narrow = inputs.slotsForRoom('b')[0].slot;
    const { res, base } = build(pos, edges, 'a->b', { width: 2, side: 1, slotOverride: { ...narrow, x2: narrow.x1 + 1 } });
    expect(lengthOf(res.revealDoorWall)).toBe(1);
    expect(res.revealDoorWall).toEqual(base.revealDoorWall);
    expect(lengthOf(res.doorWall)).toBe(2);
  });
  it('two doors of two parents on one face never overlap and stay inside their own slots', () => {
    const two = { p1: room(0, 0), p2: room(0, 1), m: room(4, 0) };
    const twoEdges = { p1: ['m'], p2: ['m'] };
    for (const side of [-1, 1]) {
      const a = build(two, twoEdges, 'p1->m', { width: 2, side });
      const b = build(two, twoEdges, 'p2->m', { width: 2, side });
      expect(overlap(a.res.revealDoorWall, b.res.revealDoorWall)).toBe(false);
      for (const r of [a, b]) {
        expect(lo(r.res.revealDoorWall)).toBeGreaterThanOrEqual(r.slot.x1);
        expect(hi(r.res.revealDoorWall)).toBeLessThanOrEqual(r.slot.x2);
      }
    }
  });
});

describe('the door walls in the other orientations and slots', () => {
  it('a west-facing entry gets a vertical two-cell entry wall inside its slot', () => {
    const pos = { a: room(0, 0), b: room(2, 2) };
    for (const side of [-1]) { // side +1 does not widen on this layout (the router keeps width 1 there)
      const { res, slot, routing } = build(pos, { a: ['b'] }, 'a->b', { width: 2, side, faces: { b: 'west' } });
      expect(routing.doorWidth).toBe(2);
      expect(res.revealDoorWall.x1).toBe(res.revealDoorWall.x2);
      expect(lengthOf(res.revealDoorWall)).toBe(2);
      expect(lo(res.revealDoorWall)).toBeGreaterThanOrEqual(slot.y1);
      expect(hi(res.revealDoorWall)).toBeLessThanOrEqual(slot.y2);
    }
  });
  it('a planned source slot that is one cell keeps a one-cell source door while the entry stays two cells', () => {
    const narrow = (plan) => ({ ...plan, exitPoint: plan.exitPoint ?? { x: plan.slot.x1 + 3, y: plan.slot.y1 }, slot: { ...plan.slot, x2: (plan.exitPoint?.x ?? plan.slot.x1 + 3) + 1, x1: plan.exitPoint?.x ?? plan.slot.x1 + 3 } });
    const { res } = build({ a: room(0, 0), b: room(5, 0) }, { a: ['b'] }, 'a->b', { width: 2, side: 1, planOverride: narrow });
    expect(lengthOf(res.doorWall)).toBe(1);
    expect(lengthOf(res.revealDoorWall)).toBe(2);
  });
});

describe('widenDoorWall and cutWallsOver', () => {
  const wall = { x1: 10, y1: 4, x2: 11, y2: 4 };
  it('widens toward the side inside the range; a range that cannot hold it gives null', () => {
    expect(widenDoorWall(wall, { doorWidth: 2, side: 1 }, [10, 12])).toEqual({ x1: 10, y1: 4, x2: 12, y2: 4 });
    expect(widenDoorWall(wall, { doorWidth: 2, side: -1 }, [9, 11])).toEqual({ x1: 9, y1: 4, x2: 11, y2: 4 });
    expect(widenDoorWall(wall, { doorWidth: 2, side: -1 }, [10, 12])).toBeNull();
    expect(widenDoorWall(wall, { doorWidth: 2, side: 1 }, [10, 11])).toBeNull();
    expect(widenDoorWall({ x1: 3, y1: 7, x2: 3, y2: 8, tag: 't' }, { doorWidth: 2, side: 1 }, [7, 9])).toEqual({ x1: 3, y1: 7, x2: 3, y2: 9, tag: 't' });
  });
  it('cuts only collinear overlap: pieces outside stay, other lines and end-touching walls are untouched', () => {
    const span = { x1: 10, y1: 4, x2: 12, y2: 4 };
    const walls = [
      { x1: 8, y1: 4, x2: 14, y2: 4, tag: 'through' },
      { x1: 12, y1: 4, x2: 15, y2: 4, tag: 'touch-high' },
      { x1: 14, y1: 4, x2: 12, y2: 4, tag: 'touch-reversed' },
      { x1: 9, y1: 5, x2: 13, y2: 5, tag: 'other-line' },
      { x1: 11, y1: 0, x2: 11, y2: 9, tag: 'vertical' },
    ];
    const out = cutWallsOver(walls, span);
    expect(out.filter((w) => w.tag === 'through').map((w) => [w.x1, w.x2])).toEqual([[8, 10], [12, 14]]);
    expect(out.find((w) => w.tag === 'touch-high')).toEqual(walls[1]);
    expect(out.find((w) => w.tag === 'touch-reversed')).toEqual(walls[2]);
    expect(out.find((w) => w.tag === 'other-line')).toEqual(walls[3]);
    expect(out.find((w) => w.tag === 'vertical')).toEqual(walls[4]);
  });
});

describe('outgoingMarginOffset follows the source door', () => {
  const pos = { a: room(0, 0), b: room(5, 0) };
  it('the margin opening is as wide as the widened source door and starts where it starts', () => {
    for (const side of [-1, 1]) {
      const { res, inputs, args, routingFor } = build(pos, { a: ['b'] }, 'a->b', { width: 2, side });
      const [seed, src, to, fromRect, , fromPos, toPos, face, slot, occ, incFace, plan] = args;
      const m = outgoingMarginOffset(seed, src, to, face, fromRect, fromPos, toPos, occ, incFace, plan, slot, routingFor);
      expect(m.width).toBe(2);
      const w = res.doorWall;
      const start = w.y1 === w.y2 ? Math.min(w.x1, w.x2) - fromRect.gx : Math.min(w.y1, w.y2) - fromRect.gy;
      expect(m.offset).toBe(start);
    }
  });
  it('an edge with no width keeps today\'s opening', () => {
    const { inputs, args, routingFor } = build(pos, { a: ['b'] }, 'a->b');
    const [seed, src, to, fromRect, , fromPos, toPos, face, slot, occ, incFace, plan] = args;
    expect(outgoingMarginOffset(seed, src, to, face, fromRect, fromPos, toPos, occ, incFace, plan, slot, routingFor).width).toBe(1);
  });
});
