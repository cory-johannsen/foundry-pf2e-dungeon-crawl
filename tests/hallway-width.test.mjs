// #4351 Task 2: the pure hallway-width leaf. Segment shape is the live one: { gx, gy, gw, gh } with gh >= gw meaning vertical (corridorTilesForSegments); a fractional door
// anchor is floored ONCE. The leaf returns CELLS, never wide segments.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { corridorTilesForSegments } from '../scripts/dungeon-scene.mjs';
import { hallwayWideningEnabled, targetWidth, widenableRows, planHallway, hallwaySideChecker } from '../scripts/hallway-width.mjs';

const vert = (gx, gy, len) => ({ gx, gy, gw: 1, gh: len });
const horiz = (gx, gy, len) => ({ gx, gy, gw: len, gh: 1 });
const plan = (segments, over = {}) => planHallway({ seed: 's', edgeId: 'a->b', segments, transitCells: [], blockedCells: new Set(), enabled: true, forceWidth: 3, ...over });
const keys = (cells) => cells.map((c) => `${c.gx},${c.gy}`);

describe('targetWidth', () => {
  it('is deterministic per (seed, edge id) and spreads over 1..3 (each width >= 20% of 300 ids)', () => {
    expect(targetWidth('s', 'a->b')).toBe(targetWidth('s', 'a->b'));
    const n = { 1: 0, 2: 0, 3: 0 };
    for (let i = 0; i < 300; i += 1) n[targetWidth('seed-x', `r${i}->r${i + 1}`)] += 1;
    for (const w of [1, 2, 3]) expect(n[w]).toBeGreaterThanOrEqual(60);
  });
  it('the constant is off', () => { expect(hallwayWideningEnabled()).toBe(false); });
});

describe('widenableRows', () => {
  it('a 3-cell run never widens; a 4-cell run offers rows 1 and 2 only', () => {
    expect(widenableRows([vert(5, 0, 3)])).toEqual([]);
    const rows = widenableRows([vert(5, 0, 4)]);
    expect(rows).toHaveLength(1);
    expect(keys(rows[0].cells)).toEqual(['5,1', '5,2']);
    expect(rows[0].axis).toBe('v');
  });
  it('the first and last cell of a run are never offered, in either orientation', () => {
    expect(keys(widenableRows([horiz(2, 7, 10)])[0].cells)).toEqual(['3,7', '4,7', '5,7', '6,7', '7,7', '8,7', '9,7', '10,7']);
    expect(widenableRows([horiz(2, 7, 10)])[0].axis).toBe('h');
  });
  it('a fractional start floors once, the same cells corridorTilesForSegments tiles', () => {
    const seg = { gx: 5.5, gy: 2.5, gw: 1, gh: 8 };
    const tiled = corridorTilesForSegments([seg]).cells;
    const rows = widenableRows([seg]);
    expect(keys(rows[0].cells)).toEqual(keys(tiled.slice(1, 7)));
  });
  it('a bend (a cell shared with another segment) and a transit crossing cell are excluded, and the rows beside them keep a one-cell neck', () => {
    const segs = [vert(5, 0, 8), horiz(5, 4, 6)]; // the second segment crosses (5,4)
    const rows = widenableRows(segs);
    const first = { cells: rows.filter((r) => r.segmentIndex === 0).flatMap((r) => r.cells) };
    expect(keys(first.cells)).toEqual(['5,1', '5,2', '5,6']); // (5,4) is the bend; the rows beside it keep a one-cell neck
  });
  it('a transit crossing cell in the run is excluded', () => {
    const rows = widenableRows([vert(5, 0, 10)], { transitCells: [{ gx: 5, gy: 5 }] });
    const k = keys(rows[0].cells);
    expect(k).not.toContain('5,5');
  });
});

describe('planHallway', () => {
  it('a 10-cell run at width 3 adds 2 extra cells per interior row (8 rows, 16 cells), near side first', () => {
    const p = plan([vert(5, 0, 10)]);
    expect(p.width).toBe(3);
    expect(p.extraCells).toHaveLength(16);
    expect(keys(p.extraCells).slice(0, 2)).toEqual(['4,1', '6,1']);
    expect(p.wideRows).toHaveLength(8);
  });
  it('a 4-cell run widens rows 1 and 2 only; the end cells and a 3-cell run get nothing', () => {
    const p = plan([vert(5, 0, 4)]);
    expect(keys(p.wideRows)).toEqual(['5,1', '5,2']);
    expect(p.extraCells.every((c) => c.gy === 1 || c.gy === 2)).toBe(true);
    expect(plan([vert(5, 0, 3)]).extraCells).toEqual([]);
  });
  it('width 2 adds one cell per row on ONE side', () => {
    const p = plan([vert(5, 0, 10)], { forceWidth: 2 });
    expect(p.width).toBe(2);
    expect(p.extraCells).toHaveLength(8);
    expect(new Set(p.extraCells.map((c) => c.gx)).size).toBe(1);
  });
  it('a blocked cell beside the run drops width 3 to 2 on the free side; blocked both sides drops to 1', () => {
    const left = plan([vert(5, 0, 10)], { blockedCells: new Set(['4,4']) });
    expect(left.width).toBe(2);
    expect(left.extraCells.every((c) => c.gx === 6)).toBe(true);
    const both = plan([vert(5, 0, 10)], { blockedCells: new Set(['4,4', '6,6']) });
    expect(both).toEqual({ width: 1, extraCells: [], wideRows: [] });
  });
  it('width 2 tries the seeded side first and then the other', () => {
    const a = plan([vert(5, 0, 10)], { forceWidth: 2 });
    const blockedSide = new Set([`${a.extraCells[0].gx},4`]);
    const b = plan([vert(5, 0, 10)], { forceWidth: 2, blockedCells: blockedSide });
    expect(b.width).toBe(2);
    expect(b.extraCells[0].gx).not.toBe(a.extraCells[0].gx);
  });
  it('enabled false or a target of 1 returns the plain plan', () => {
    expect(plan([vert(5, 0, 10)], { enabled: false })).toEqual({ width: 1, extraCells: [], wideRows: [] });
    expect(plan([vert(5, 0, 10)], { forceWidth: 1 })).toEqual({ width: 1, extraCells: [], wideRows: [] });
  });
  it('without forceWidth the seeded target is used (deterministic)', () => {
    const p1 = planHallway({ seed: 's', edgeId: 'a->b', segments: [vert(5, 0, 10)], blockedCells: new Set(), enabled: true });
    const p2 = planHallway({ seed: 's', edgeId: 'a->b', segments: [vert(5, 0, 10)], blockedCells: new Set(), enabled: true });
    expect(p1).toEqual(p2);
    expect(p1.width).toBeLessThanOrEqual(targetWidth('s', 'a->b'));
  });
  it('the side checker can refuse a side (the flank is not in the walls or the cell boundary is in the way)', () => {
    const sideOk = (segIndex, side) => side > 0;
    const p = plan([vert(5, 0, 10)], { sideOk });
    expect(p.width).toBe(2);
    expect(p.extraCells.every((c) => c.gx === 6)).toBe(true);
    expect(plan([vert(5, 0, 10)], { sideOk: () => false }).extraCells).toEqual([]);
  });
  it('a horizontal run widens on the north/south sides', () => {
    const p = plan([horiz(2, 7, 10)]);
    expect(new Set(p.extraCells.map((c) => c.gy))).toEqual(new Set([6, 8]));
  });
});

describe('more planHallway rules (added late: mutants 9, 11, 13, 14, 24 survived)', () => {
  it('a wide (#555) bridge segment never widens', () => {
    expect(widenableRows([{ gx: 5, gy: 0, gw: 3, gh: 10 }])).toEqual([]);
  });
  it('width 2 picks both sides across edge ids, and a blocked preferred side falls to the other', () => {
    const sides = new Set();
    for (let i = 0; i < 40; i += 1) {
      const p = planHallway({ seed: 's', edgeId: `e${i}`, segments: [vert(5, 0, 10)], blockedCells: new Set(), enabled: true, forceWidth: 2 });
      sides.add(p.extraCells[0].gx);
    }
    expect(sides).toEqual(new Set([4, 6]));
  });
  it("a strip never lands on a cell of the edge's own other run, nor twice on one cell", () => {
    const own = plan([vert(5, 0, 10), vert(6, 2, 10)]);
    expect(own.extraCells.some((c) => c.gx === 6 && c.gy >= 2 && c.gy <= 8 && own.wideRows.some((w) => w.gx === 5))).toBe(false);
    const twoRuns = plan([vert(5, 0, 10), vert(7, 0, 10)]);
    const k = keys(twoRuns.extraCells);
    expect(new Set(k).size).toBe(k.length);
  });
});

describe('hallwaySideChecker: the walls and the layout cell', () => {
  const cellIdOf = (gx, gy) => `${Math.floor(gx / 20)},${Math.floor(gy / 20)}`;
  const flank = (x, y1, y2) => ({ x1: x, y1, x2: x, y2 });
  it('accepts a side whose flank is whole in plainWalls and whose strip and ring share one layout cell', () => {
    const seg = vert(5, 0, 10);
    const ok = hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: [flank(5, 0, 10), flank(6, 0, 10)] });
    expect(ok(seg, 1, widenableRows([seg])[0].cells)).toBe(true);
    expect(ok(seg, -1, widenableRows([seg])[0].cells)).toBe(true);
  });
  it('refuses a side with no flank wall, a partial flank, a ring in another layout cell and a ring in a room', () => {
    const seg = vert(5, 0, 10);
    const cells = widenableRows([seg])[0].cells;
    expect(hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: [flank(6, 0, 10)] })(seg, -1, cells)).toBe(false);
    expect(hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: [flank(5, 0, 4), flank(6, 0, 10)] })(seg, -1, cells)).toBe(false);
    const edgeSeg = vert(19, 0, 10); // the east strip (20) and ring (21) are in the next layout cell
    expect(hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: [flank(19, 0, 10), flank(20, 0, 10)] })(edgeSeg, 1, widenableRows([edgeSeg])[0].cells)).toBe(false);
    expect(hallwaySideChecker({ cellIdOf, roomCells: new Set(['3,4']), plainWalls: [flank(5, 0, 10), flank(6, 0, 10)] })(seg, -1, cells)).toBe(false);
  });
  it('reads the flank line of the side asked for, and a ring cell in another layout cell refuses even when the strip is inside (added late)', () => {
    const seg = vert(5, 0, 10);
    const cells = widenableRows([seg])[0].cells;
    expect(hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: [flank(5, 0, 10)] })(seg, 1, cells)).toBe(false);
    const nearEdge = vert(18, 0, 10); // strip 19 is inside cell 0, the ring 20 is in cell 1
    expect(hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: [flank(19, 0, 10)] })(nearEdge, 1, widenableRows([nearEdge])[0].cells)).toBe(false);
  });
  it('a horizontal run reads the horizontal flank lines', () => {
    const seg = horiz(2, 7, 10);
    const h = (y, x1, x2) => ({ x1, y1: y, x2, y2: y });
    const ok = hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: [h(7, 2, 12), h(8, 2, 12)] });
    expect(ok(seg, -1, widenableRows([seg])[0].cells)).toBe(true);
    expect(ok(seg, 1, widenableRows([seg])[0].cells)).toBe(true);
  });
});

describe('the leaf is Foundry-free and imports only the prng', () => {
  it('source', () => {
    const src = readFileSync(new URL('../scripts/hallway-width.mjs', import.meta.url), 'utf8');
    const imports = [...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
    expect(imports).toEqual(['./prng.mjs']);
    expect(src).not.toMatch(/\bgame\.|globalThis|foundry/);
  });
});
