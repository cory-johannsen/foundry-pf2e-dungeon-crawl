// #4357 Task 2: the full-width hallway footprint in the pure leaf. Same live segment shape as hallway-width.test.mjs: { gx, gy, gw, gh }, gh >= gw is vertical, a fractional start is
// floored once; the leaf returns CELLS, never wide segments (corridorTilesForSegments would read a wide block as horizontal).
import { describe, it, expect } from 'vitest';
import { corridorTilesForSegments } from '../scripts/dungeon-scene.mjs';
import {
  fullWidthHallwaysEnabled, hallwayDraw, targetWidth, doorWidthFor, footprintCells, doorCellsAt, footprintFits, footprintPerimeter, cutInnerEdges,
} from '../scripts/hallway-width.mjs';

const vert = (gx, gy, len) => ({ gx, gy, gw: 1, gh: len });
const horiz = (gx, gy, len) => ({ gx, gy, gw: len, gh: 1 });
const keys = (cells) => cells.map((c) => `${c.gx},${c.gy}`);
const sortedKeys = (cells) => keys(cells).sort();
const unique = (cells) => new Set(keys(cells)).size === cells.length;

describe('the gate', () => {
  it('ships off: the art is not accepted yet', () => { expect(fullWidthHallwaysEnabled()).toBe(false); });
});

describe('hallwayDraw and doorWidthFor', () => {
  it('is deterministic, spreads over 1..3 (each >= 20% of 300 ids) and gives the width targetWidth returns', () => {
    expect(hallwayDraw('s', 'a->b')).toEqual(hallwayDraw('s', 'a->b'));
    const n = { 1: 0, 2: 0, 3: 0 };
    for (let i = 0; i < 300; i += 1) {
      const d = hallwayDraw('seed-x', `r${i}->r${i + 1}`);
      n[d.width] += 1;
      expect(d.width).toBe(targetWidth('seed-x', `r${i}->r${i + 1}`));
      expect([-1, 1]).toContain(d.side);
    }
    for (const w of [1, 2, 3]) expect(n[w]).toBeGreaterThanOrEqual(60);
  });
  it('the door is min(width, 2) cells', () => {
    expect([1, 2, 3].map(doorWidthFor)).toEqual([1, 2, 2]);
  });
});

describe('footprintCells', () => {
  it('a straight 6-cell spine: 12 cells at width 2, 18 at width 3, ends as wide as the middle', () => {
    const spine = [vert(5, 0, 6)];
    const w2 = footprintCells(spine, [], { width: 2, side: 1 });
    expect(w2).toHaveLength(12);
    expect(unique(w2)).toBe(true);
    for (let y = 0; y < 6; y += 1) for (const x of [5, 6]) expect(keys(w2)).toContain(`${x},${y}`);
    const w3 = footprintCells(spine, [], { width: 3, side: 1 });
    expect(w3).toHaveLength(18);
    for (let y = 0; y < 6; y += 1) for (const x of [4, 5, 6]) expect(keys(w3)).toContain(`${x},${y}`);
  });
  it('the seeded side picks the strip side (a horizontal spine: -1 is north, 1 is south)', () => {
    expect(sortedKeys(footprintCells([horiz(0, 5, 3)], [], { width: 2, side: -1 }))).toEqual(['0,4', '0,5', '1,4', '1,5', '2,4', '2,5']);
    expect(sortedKeys(footprintCells([horiz(0, 5, 3)], [], { width: 2, side: 1 }))).toEqual(['0,5', '0,6', '1,5', '1,6', '2,5', '2,6']);
  });
  it('spine cells come first, in spine order; a width-1 footprint is the spine', () => {
    const w2 = footprintCells([horiz(0, 5, 3)], [], { width: 2, side: 1 });
    expect(keys(w2).slice(0, 3)).toEqual(['0,5', '1,5', '2,5']);
    expect(keys(footprintCells([horiz(0, 5, 3)], [], { width: 1, side: 1 }))).toEqual(['0,5', '1,5', '2,5']);
  });
  it('an L-bend at width 2 has no hole (the 2x2 corner block is complete) whichever sides the two runs would take', () => {
    // west to east along y=0 then south along x=4: the bend cell is (4,0)
    const spine = [horiz(0, 0, 5), vert(4, 0, 4)];
    for (const side of [-1, 1]) {
      const k = new Set(keys(footprintCells(spine, [], { width: 2, side })));
      for (const x of [4 + side, 4]) for (const y of [0 + side, 0]) expect(k.has(`${x},${y}`), `${x},${y} side ${side}`).toBe(true);
    }
  });
  it('an L-bend at width 3 is a solid 3x3 at the bend', () => {
    const k = new Set(keys(footprintCells([horiz(0, 0, 5), vert(4, 0, 4)], [], { width: 3, side: 1 })));
    for (let x = 3; x <= 5; x += 1) for (let y = -1; y <= 1; y += 1) expect(k.has(`${x},${y}`), `${x},${y}`).toBe(true);
  });
  it('an S-bend (two opposite turns) fills each outer corner and nothing inside', () => {
    // east along y=0 to x=3, south to y=3, east along y=3: bends at (3,0) and (3,3)
    const spine = [horiz(0, 0, 4), vert(3, 0, 4), horiz(3, 3, 3)];
    const k = new Set(keys(footprintCells(spine, [], { width: 3, side: 1 })));
    expect(k.has('4,-1')).toBe(true); // outer corner of the first bend
    expect(k.has('2,4')).toBe(true); // outer corner of the second bend
    expect(k.has('1,1')).toBe(true); // a strip cell beside the first run, not a fill
    expect(k.has('0,-2')).toBe(false);
    expect(k.has('6,5')).toBe(false);
  });
  it('a fractional start floors to the same spine cells as corridorTilesForSegments', () => {
    const spine = [{ gx: 2.4, gy: 7, gw: 3.2, gh: 1 }, vert(5, 7, 3)];
    const fromTiles = keys(corridorTilesForSegments(spine).cells);
    const w1 = keys(footprintCells(spine, [], { width: 1, side: 1 }));
    expect([...new Set(fromTiles)].sort()).toEqual([...new Set(w1)].sort());
  });
  it('a transit crossing cell is inflated like any spine cell', () => {
    const transit = [{ corridorSegments: [vert(9, 3, 1)] }];
    const cells = footprintCells([horiz(0, 3, 9)], transit, { width: 2, side: 1 });
    expect(keys(cells)).toContain('9,3');
    expect(keys(cells)).toContain('10,3');
  });
  it('a transit cell that carries only a gx/gy (no segments) is one spine cell, floored', () => {
    const cells = footprintCells([horiz(0, 3, 3)], [{ gx: 7.6, gy: 3.2 }], { width: 1, side: 1 });
    expect(keys(cells)).toEqual(['0,3', '1,3', '2,3', '7,3']);
  });
  it('a wider (#555 bridge) segment contributes no cells', () => {
    expect(footprintCells([{ gx: 0, gy: 0, gw: 2, gh: 5 }], [], { width: 2, side: 1 })).toEqual([]);
  });
});

describe('doorCellsAt', () => {
  it('one cell at width 1; the spine cell plus the seeded-side neighbour at widths 2 and 3', () => {
    const door = { gx: 5, gy: 10 };
    expect(keys(doorCellsAt(door, 'v', { width: 1, side: 1 }))).toEqual(['5,10']);
    expect(keys(doorCellsAt(door, 'v', { width: 2, side: 1 }))).toEqual(['5,10', '6,10']);
    expect(keys(doorCellsAt(door, 'v', { width: 3, side: -1 }))).toEqual(['5,10', '4,10']);
    expect(keys(doorCellsAt(door, 'h', { width: 2, side: 1 }))).toEqual(['5,10', '5,11']);
  });
});

describe('footprintFits', () => {
  const cells = footprintCells([vert(5, 0, 4)], [], { width: 2, side: 1 });
  const spine = cells.slice(0, 4);
  it('fits with no blocked cell and one layout cell', () => {
    expect(footprintFits({ cells, spine, blockedCells: new Set(), cellIdOf: () => 'c' })).toBe(true);
  });
  it('is false with one blocked cell', () => {
    expect(footprintFits({ cells, spine, blockedCells: new Set(['6,2']), cellIdOf: () => 'c' })).toBe(false);
  });
  it('is false when a strip cell lies in another layout cell than its spine cell', () => {
    const cellIdOf = (gx) => (gx >= 6 ? 'other' : 'c');
    expect(footprintFits({ cells, spine, blockedCells: new Set(), cellIdOf })).toBe(false);
  });
  it('a spine that crosses layout cells is fine while each strip cell keeps its spine cell\'s layout cell', () => {
    const cellIdOf = (gx, gy) => (gy >= 2 ? 'south' : 'north');
    expect(footprintFits({ cells, spine, blockedCells: new Set(), cellIdOf })).toBe(true);
  });
});

const segs = (walls) => walls.map((w) => `${Math.min(w.x1, w.x2)},${Math.min(w.y1, w.y2)}-${Math.max(w.x1, w.x2)},${Math.max(w.y1, w.y2)}`).sort();

describe('footprintPerimeter', () => {
  it('a 2x1 block is a 2x1 rectangle of four merged walls', () => {
    expect(segs(footprintPerimeter([{ gx: 0, gy: 0 }, { gx: 1, gy: 0 }]))).toEqual(['0,0-0,1', '0,0-2,0', '0,1-2,1', '2,0-2,1']);
  });
  it('a straight width-2 hallway is its outline: two long flanks and two ends', () => {
    expect(segs(footprintPerimeter(footprintCells([vert(5, 0, 4)], [], { width: 2, side: 1 })))).toEqual(['5,0-5,4', '5,0-7,0', '5,4-7,4', '7,0-7,4']);
  });
  it('an L-bend has an outer outline and an inner corner notch, no wall through the filled corner', () => {
    const cells = footprintCells([horiz(0, 0, 3), vert(2, 0, 3)], [], { width: 2, side: 1 });
    const walls = footprintPerimeter(cells);
    const k = new Set(keys(cells));
    for (const w of walls) {
      const horizontal = w.y1 === w.y2;
      const a = horizontal ? { gx: Math.min(w.x1, w.x2), gy: w.y1 - 1 } : { gx: w.x1 - 1, gy: Math.min(w.y1, w.y2) };
      const b = horizontal ? { gx: a.gx, gy: w.y1 } : { gx: w.x1, gy: a.gy };
      // every wall has a footprint cell on exactly one side (per unit cell of its length)
      expect(k.has(`${a.gx},${a.gy}`) !== k.has(`${b.gx},${b.gy}`)).toBe(true);
    }
  });
  it('a hole-free single cell is four unit walls, and nothing for no cells', () => {
    expect(footprintPerimeter([{ gx: 3, gy: 3 }])).toHaveLength(4);
    expect(footprintPerimeter([])).toEqual([]);
  });
});

describe('cutInnerEdges', () => {
  const cells = [{ gx: 0, gy: 0 }, { gx: 1, gy: 0 }];
  it('removes the wall units between two footprint cells and keeps the rest of the wall', () => {
    const out = cutInnerEdges([{ x1: 1, y1: -3, x2: 1, y2: 4, tag: 'border' }], cells);
    expect(out.map((w) => [w.y1, w.y2, w.tag])).toEqual([[-3, 0, 'border'], [1, 4, 'border']]);
  });
  it('leaves walls on the outline, off the footprint and a wall with no footprint neighbour alone', () => {
    const walls = [{ x1: 0, y1: 0, x2: 2, y2: 0 }, { x1: 5, y1: 0, x2: 5, y2: 2 }, { x1: 0, y1: 1, x2: 2, y2: 1 }];
    expect(cutInnerEdges(walls, cells)).toEqual(walls);
  });
  it('no walls or no cells changes nothing', () => {
    expect(cutInnerEdges([], cells)).toEqual([]);
    const w = [{ x1: 1, y1: 0, x2: 1, y2: 1 }];
    expect(cutInnerEdges(w, [])).toEqual(w);
  });
  it('returns the very same walls when nothing is cut', () => {
    const w = [{ x1: 1, y1: 0, x2: 1, y2: 1 }];
    expect(cutInnerEdges(w, [])).toBe(w);
    const keep = { x1: 0, y1: 0, x2: 3, y2: 0 };
    expect(cutInnerEdges([keep], [{ gx: 0, gy: 0 }, { gx: 1, gy: 0 }])[0]).toBe(keep); // no cell above it, so no unit lies between two footprint cells
  });
  it('keeps a vertical wall with a footprint cell on one side only, and a wall with a fractional or diagonal end', () => {
    const vert = { x1: 2, y1: 0, x2: 2, y2: 2 };
    const half = { x1: 0, y1: 1, x2: 2.5, y2: 1 };
    const diag = { x1: 1, y1: 0, x2: 2, y2: 2 };
    const cells = [{ gx: 1, gy: 0 }, { gx: 1, gy: 1 }, { gx: 0, gy: 0 }, { gx: 0, gy: 1 }, { gx: 2, gy: 0 }];
    expect(cutInnerEdges([diag], cells)).toEqual([diag]);
    expect(cutInnerEdges([half], cells)).toEqual([half]);
    // x=2 has footprint on its west side everywhere and on its east side at y=0 only: the unit (2,0)-(2,1) is inner, (2,1)-(2,2) is not
    expect(cutInnerEdges([vert], cells)).toEqual([{ x1: 2, y1: 1, x2: 2, y2: 2 }]);
    expect(cutInnerEdges([{ x1: 2, y1: 1, x2: 2, y2: 2 }], cells)).toEqual([{ x1: 2, y1: 1, x2: 2, y2: 2 }]);
  });
});

describe('footprintPerimeter order independence', () => {
  it('merges collinear units whatever order the cells come in', () => {
    const a = footprintPerimeter([{ gx: 7, gy: 0 }, { gx: 5, gy: 0 }, { gx: 6, gy: 0 }]);
    const b = footprintPerimeter([{ gx: 5, gy: 0 }, { gx: 6, gy: 0 }, { gx: 7, gy: 0 }]);
    expect(a).toEqual(b);
    expect(a).toContainEqual({ x1: 5, y1: 0, x2: 8, y2: 0 });
  });
});
