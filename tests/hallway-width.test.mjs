// #4351 Task 2: the pure hallway-width leaf. Segment shape is the live one: { gx, gy, gw, gh } with gh >= gw meaning vertical (corridorTilesForSegments); a fractional door
// anchor is floored ONCE. The leaf returns CELLS, never wide segments.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { corridorTilesForSegments } from '../scripts/dungeon-scene.mjs';
import { hallwayWideningEnabled, targetWidth, widenableRows, planHallway, hallwaySideChecker, hallwayWalls } from '../scripts/hallway-width.mjs';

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
  it('the shipped constant is on (art accepted 2026-12-31)', () => { expect(hallwayWideningEnabled()).toBe(true); });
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
    expect(both).toEqual({ width: 1, extraCells: [], wideRows: [], runs: [] });
  });
  it('width 2 tries the seeded side first and then the other', () => {
    const a = plan([vert(5, 0, 10)], { forceWidth: 2 });
    const blockedSide = new Set([`${a.extraCells[0].gx},4`]);
    const b = plan([vert(5, 0, 10)], { forceWidth: 2, blockedCells: blockedSide });
    expect(b.width).toBe(2);
    expect(b.extraCells[0].gx).not.toBe(a.extraCells[0].gx);
  });
  it('enabled false or a target of 1 returns the plain plan', () => {
    expect(plan([vert(5, 0, 10)], { enabled: false })).toEqual({ width: 1, extraCells: [], wideRows: [], runs: [] });
    expect(plan([vert(5, 0, 10)], { forceWidth: 1 })).toEqual({ width: 1, extraCells: [], wideRows: [], runs: [] });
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

describe('a strip never opens a joint onto another leg of its own edge (added late: found by the routed sweep, sweep-83)', () => {
  it('a horizontal run ending at a bend whose next leg runs along the strip is refused on that side', () => {
    const segs = [horiz(300, 58, 7), vert(306, 58, 19)]; // the corner (306,58); the leg goes south along x=306
    const p = plan(segs);
    expect(p.extraCells.some((c) => c.gy === 59 && c.gx === 305)).toBe(false);
    expect(p.extraCells.some((c) => c.gy === 59 && c.gx <= 305)).toBe(false); // the south side would touch the leg on its last cell: the whole run refuses that side
    expect(p.extraCells.filter((c) => c.gx <= 305).every((c) => c.gy === 57)).toBe(true); // the north side is free
  });
  it('a transit crossing cell beside the strip refuses it too', () => {
    const p = plan([horiz(2, 7, 10)], { transitCells: [{ gx: 8, gy: 8 }] });
    expect(p.extraCells.some((c) => c.gy === 8)).toBe(false);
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
  it('refuses a side when another wall (a margin passage cap) lies on the flank line or crosses the strip (added late: found by the routed sweep, sweep-0)', () => {
    const seg = vert(5, 0, 10);
    const cells = widenableRows([seg])[0].cells;
    const base = [flank(5, 0, 10), flank(6, 0, 10)];
    const mk = (otherWalls) => hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: base, otherWalls })(seg, 1, cells);
    expect(mk([])).toBe(true);
    expect(mk([flank(6, 0, 7)])).toBe(false); // coincident with the flank (the live passage cap)
    expect(mk([{ x1: 6, y1: 4, x2: 8, y2: 4 }])).toBe(false); // crosses the strip
    expect(mk([flank(7, 2, 5)])).toBe(false); // on the strip's outer line
    expect(mk([flank(6.5, 2, 5)])).toBe(false); // a fractional line inside the strip
    expect(mk([flank(8, 0, 10)])).toBe(true); // beyond the ring
    expect(mk([flank(6, 9, 12)])).toBe(true); // only touches the neck row (row 9 is the last cell, never widened)
    expect(mk([{ x1: 6, y1: 0, x2: 6, y2: 1 }])).toBe(true); // a bare end-point touch of the first widened row is not an overlap
  });
  it('a margin (cuttable) wall may lie on the flank line, but not a perpendicular one whose number equals it, nor the outer line (added late: mutants L6 and L8)', () => {
    const seg = vert(5, 0, 10);
    const cells = widenableRows([seg])[0].cells;
    const base = [flank(5, 0, 10), flank(6, 0, 10)];
    const mk = (cuttableWalls) => hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: base, cuttableWalls })(seg, 1, cells);
    expect(mk([flank(6, 0, 10)])).toBe(true); // the passage cap on the flank: the room build cuts it
    expect(mk([{ x1: 6, y1: 6, x2: 8, y2: 6 }])).toBe(false); // a horizontal wall at y = 6 crosses the strip
    expect(mk([flank(7, 0, 10)])).toBe(false);
  });
  it('a horizontal run reads the horizontal flank lines', () => {
    const seg = horiz(2, 7, 10);
    const h = (y, x1, x2) => ({ x1, y1: y, x2, y2: y });
    const ok = hallwaySideChecker({ cellIdOf, roomCells: new Set(), plainWalls: [h(7, 2, 12), h(8, 2, 12)] });
    expect(ok(seg, -1, widenableRows([seg])[0].cells)).toBe(true);
    expect(ok(seg, 1, widenableRows([seg])[0].cells)).toBe(true);
  });
});

describe('hallwayWalls: the strip replaces the flank over the run only', () => {
  const seg = vert(5, 0, 10);
  const walls = () => [{ x1: 5, y1: 0, x2: 5, y2: 10 }, { x1: 6, y1: 0, x2: 6, y2: 10 }, { x1: 0, y1: 0, x2: 9, y2: 0 }];
  it('width 3 cuts both flanks over rows 1-8, adds the outer lines and the cross lines, and keeps the necks', () => {
    const p = plan([seg]);
    const out = hallwayWalls(walls(), [seg], p);
    const has = (w) => out.some((o) => o.x1 === w.x1 && o.y1 === w.y1 && o.x2 === w.x2 && o.y2 === w.y2);
    expect(has({ x1: 5, y1: 0, x2: 5, y2: 1 })).toBe(true); // west neck flank
    expect(has({ x1: 5, y1: 9, x2: 5, y2: 10 })).toBe(true);
    expect(has({ x1: 6, y1: 0, x2: 6, y2: 1 })).toBe(true); // east neck flank
    expect(out.some((o) => o.x1 === 5 && o.x2 === 5 && o.y2 - o.y1 > 1)).toBe(false); // no flank left over the swelling
    expect(has({ x1: 4, y1: 1, x2: 4, y2: 9 })).toBe(true); // west outer line
    expect(has({ x1: 7, y1: 1, x2: 7, y2: 9 })).toBe(true); // east outer line
    expect(has({ x1: 4, y1: 1, x2: 5, y2: 1 })).toBe(true); // cross lines
    expect(has({ x1: 6, y1: 9, x2: 7, y2: 9 })).toBe(true);
    expect(has({ x1: 0, y1: 0, x2: 9, y2: 0 })).toBe(true); // an unrelated wall is untouched
  });
  it('width 2 touches one side only', () => {
    const p = plan([seg], { forceWidth: 2 });
    const out = hallwayWalls(walls(), [seg], p);
    const side = p.extraCells[0].gx === 6 ? 6 : 4;
    expect(out.some((o) => o.x1 === side + (side === 6 ? 1 : 0) && o.x2 === side + (side === 6 ? 1 : 0))).toBe(true);
    const otherFlank = side === 6 ? 5 : 6;
    expect(out.filter((o) => o.x1 === otherFlank && o.x2 === otherFlank)).toEqual(walls().filter((o) => o.x1 === otherFlank && o.x2 === otherFlank));
  });
  it('a horizontal run mirrors it, and a plan with no runs returns the walls themselves', () => {
    const h = horiz(2, 7, 10);
    const p = plan([h]);
    const out = hallwayWalls([{ x1: 2, y1: 7, x2: 12, y2: 7 }, { x1: 2, y1: 8, x2: 12, y2: 8 }], [h], p);
    expect(out.some((o) => o.y1 === 6 && o.y2 === 6 && o.x1 === 3 && o.x2 === 11)).toBe(true);
    expect(out.some((o) => o.y1 === 9 && o.y2 === 9 && o.x1 === 3 && o.x2 === 11)).toBe(true);
    const input = walls();
    expect(hallwayWalls(input, [seg], { runs: [] })).toBe(input);
  });
  it('a flank wall longer than the run is split, not dropped, and carries its other fields', () => {
    const p = plan([seg]);
    const out = hallwayWalls([{ x1: 5, y1: -3, x2: 5, y2: 14, tag: 'x' }, { x1: 6, y1: 0, x2: 6, y2: 10 }], [seg], p);
    expect(out.filter((o) => o.tag === 'x').map((o) => [o.y1, o.y2]).sort((a, b) => a[0] - b[0])).toEqual([[-3, 1], [9, 14]]);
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
