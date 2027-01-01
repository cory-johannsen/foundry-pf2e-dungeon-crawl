// #4357 Task 4: the scene of a full-width hallway (gate mocked on), built through the REAL scene builder over routed v3 seeds, plus the pure helpers it uses.
// Invariants per seed: no edge is dead (door to door walkable), no cell holds two corridor tiles, no wall lies across the inside of one edge's footprint, every door's outside cell has a tile,
// a door wall is one or two cells long, and the same layout built with the gate off has no wide door at all.
import { describe, it, expect, vi } from 'vitest';

const gate = vi.hoisted(() => ({ on: true }));
vi.mock('../scripts/hallway-width.mjs', async (orig) => ({ ...(await orig()), fullWidthHallwaysEnabled: () => gate.on }));

import * as deck from '../scripts/dungeon-deck.mjs';
import { computeRunLayout, planRunLayoutStubs } from '../scripts/dungeon-reseed.mjs';
import { fullWidthEdgeWalls, wideCrossingOpenings, hallwayPlansForState } from '../scripts/dungeon-scene.mjs';
import { hallwayDraw } from '../scripts/hallway-width.mjs';
import { buildSceneForLayout, installFoundryStubs, sealedDoors } from './helpers/scene-oracle.mjs';
import { sweepShapeOfRunLayout, edgeWalkability } from './helpers/walkability-oracle.mjs';
import { doorCorridorMismatches } from './helpers/door-corridor-oracle.mjs';

installFoundryStubs();
const MODULE_ID = 'pf2e-dungeon-crawl';
const SEEDS = 60;
// seeds past the sweep that a mutation check showed only a later seed exercises (a wide hallway through a transit cell with a flank wall)
const EXTRA_SEEDS = [119, 124, 147, 162, 163, 208, 296];
const cellOf = (t) => `${Math.round((t.x - 50) / 100)},${Math.round((t.y - 50) / 100)}`;

async function layoutOf(i) {
  gate.on = true;
  const P = computeRunLayout({ generator: deck, seed: `sweep-${i}`, roomCount: 6 + (i % 15), topologyRouting: true });
  return sweepShapeOfRunLayout((await planRunLayoutStubs(P, { retreatAvailable: true })).layout);
}
const unitEdges = (walls) => {
  const out = new Set();
  for (const w of walls) {
    const [x1, y1, x2, y2] = w.c.map((n) => n / 100);
    if (y1 === y2) for (let x = Math.min(x1, x2); x < Math.max(x1, x2); x += 1) out.add(`h${x},${y1}`);
    else if (x1 === x2) for (let y = Math.min(y1, y2); y < Math.max(y1, y2); y += 1) out.add(`v${x1},${y}`);
  }
  return out;
};
/** Inner walls of a scene: a unit wall between two floor cells of one edge. */
function innerWallCount(scene) {
  const byEdge = new Map();
  for (const tile of scene.tiles) {
    const e = tile.flags?.[MODULE_ID]?.dungeonCorridorEdge;
    if (!e) continue;
    if (!byEdge.has(e)) byEdge.set(e, new Set());
    byEdge.get(e).add(cellOf(tile));
  }
  const edges = unitEdges(scene.walls);
  let n = 0;
  for (const cells of byEdge.values()) {
    for (const k of cells) {
      const [x, y] = k.split(',').map(Number);
      if (cells.has(`${x + 1},${y}`) && edges.has(`v${x + 1},${y}`)) n += 1;
      if (cells.has(`${x},${y + 1}`) && edges.has(`h${x},${y + 1}`)) n += 1;
    }
  }
  return n;
}
const doorLen = (d) => (Math.abs(d.c[2] - d.c[0]) + Math.abs(d.c[3] - d.c[1])) / 100;

describe('full-width hallways through the real scene builder (gate on)', () => {
  it('keeps every edge walkable, floors unstacked, doors covered and no wall inside a footprint', async () => {
    const t = { dead: 0, sealed: 0, stacked: 0, innerWalls: 0, doorBad: 0, wide: 0, badLen: 0, offWide: 0 };
    for (const i of [...Array.from({ length: SEEDS }, (_, k) => k), ...EXTRA_SEEDS]) {
      const L = await layoutOf(i);
      gate.on = true;
      const { scene } = await buildSceneForLayout(L, 3);
      t.dead += edgeWalkability(L, scene).dead.size;
      t.doorBad += doorCorridorMismatches(L, scene).filter((m) => m.kind === 'uncovered').length;
      const seen = new Set();
      for (const tile of scene.tiles) {
        if (!tile.flags?.[MODULE_ID]?.dungeonCorridorEdge) continue;
        const k = cellOf(tile);
        if (seen.has(k)) t.stacked += 1;
        seen.add(k);
      }
      for (const d of scene.walls.filter((w) => w.door)) {
        const len = doorLen(d);
        if (len === 2) t.wide += 1;
        else if (len !== 1) t.badLen += 1;
      }
      gate.on = false;
      const off = (await buildSceneForLayout(L, 3)).scene;
      // a layout can carry a sealed door or a flank wall of its own with the gate off (seed 119: a hidden door on a margin wall); the gate must add none
      t.sealed += Math.max(0, sealedDoors(scene).sealed - sealedDoors(off).sealed);
      t.innerWalls += Math.max(0, innerWallCount(scene) - innerWallCount(off));
      t.offWide += off.walls.filter((w) => w.door && doorLen(w) > 1).length;
    }
    expect(t).toMatchObject({ dead: 0, sealed: 0, stacked: 0, innerWalls: 0, doorBad: 0, badLen: 0, offWide: 0 });
    expect(t.wide).toBeGreaterThan(100);
  }, 900000);
});

describe('hallwayPlansForState with the gate on', () => {
  it('keeps the seeded width where it fits and the next one down where not, with no two plans sharing a cell', async () => {
    const t = { w2: 0, w3: 0, fallback: 0, overlap: 0, noTile: 0, shortDoor: 0 };
    for (let i = 0; i < SEEDS; i += 1) {
      const L = await layoutOf(i);
      gate.on = true;
      const state = {
        seed: L.seed, layoutPositionByRoomId: L.pos, incomingFaceByRoomId: L.incFace, hiddenRooms: L.hiddenRooms, edges: L.edges, layoutEdges: L.layoutEdges,
        hiddenIncomingByRoomId: L.hiddenIncomingByRoomId, hiddenEdges: L.hiddenEdges, layoutVersion: 3, maxRank: 20, topologyRouting: true,
        ...(L.stubEdges ? { stubEdges: L.stubEdges } : {}), ...(L.walledEdges ? { walledEdges: L.walledEdges } : {}),
      };
      const plans = hallwayPlansForState(state);
      const { scene } = await buildSceneForLayout(L, 3);
      const floor = new Map();
      for (const tile of scene.tiles) { const e = tile.flags?.[MODULE_ID]?.dungeonCorridorEdge; if (e) floor.set(cellOf(tile), e); }
      const seen = new Set();
      for (const [id, { plan }] of plans) {
        t[`w${plan.width}`] += 1;
        if (plan.width < hallwayDraw(L.seed, id).width) t.fallback += 1;
        if (plan.doorWidth !== 2) t.shortDoor += 1;
        for (const c of plan.cells) {
          const k = `${c.gx},${c.gy}`;
          if (seen.has(k)) t.overlap += 1;
          seen.add(k);
          if (floor.get(k) !== id) t.noTile += 1;
        }
      }
    }
    expect(t).toEqual({ w2: 180, w3: 143, fallback: 12, overlap: 0, noTile: 0, shortDoor: 0 });
  }, 900000);
});

describe('fullWidthEdgeWalls', () => {
  const cells = [{ gx: 5, gy: 5 }, { gx: 6, gy: 5 }];
  it('drops the flank unit between two footprint cells and closes the outline where nothing walls it', () => {
    const base = [{ x1: 5, y1: 5, x2: 5, y2: 7 }, { x1: 6, y1: 5, x2: 6, y2: 6 }];
    const out = fullWidthEdgeWalls(base, { cells }, []);
    const units = new Set(out.flatMap((w) => (w.y1 === w.y2
      ? Array.from({ length: Math.abs(w.x2 - w.x1) }, (_, k) => `h${Math.min(w.x1, w.x2) + k},${w.y1}`)
      : Array.from({ length: Math.abs(w.y2 - w.y1) }, (_, k) => `v${w.x1},${Math.min(w.y1, w.y2) + k}`))));
    expect(units.has('v6,5')).toBe(false); // the flank between the two cells is gone
    for (const u of ['h5,5', 'h6,5', 'h5,6', 'h6,6', 'v5,5', 'v7,5']) expect(units.has(u)).toBe(true);
  });
  it('leaves a span that is already walled or a door alone', () => {
    const door = { x1: 5, y1: 6, x2: 7, y2: 6 };
    const out = fullWidthEdgeWalls([], { cells }, [door]);
    expect(out.some((w) => w.y1 === 6 && w.y2 === 6)).toBe(false);
  });
});

describe('wideCrossingOpenings', () => {
  it('opens a border unit for each footprint cell whose neighbour across the border is a footprint cell', () => {
    // layout cell (rank 0, col 0): gx 300..312, gy 0..12; a hallway across its east border on rows 4 and 5
    const plan = { cells: [{ gx: 311, gy: 4 }, { gx: 312, gy: 4 }, { gx: 313, gy: 4 }, { gx: 312, gy: 5 }, { gx: 313, gy: 5 }] };
    expect(wideCrossingOpenings(plan, { rank: 0, col: 0 })).toEqual([
      { side: 'east', point: { x: 313, y: 4 } }, { side: 'east', point: { x: 313, y: 5 } },
    ]);
  });
  it('opens west, north and south borders the same way', () => {
    const wp = { cells: [{ gx: 299, gy: 4 }, { gx: 300, gy: 4 }, { gx: 300, gy: 5 }, { gx: 299, gy: 5 }] };
    expect(wideCrossingOpenings(wp, { rank: 0, col: 0 })).toEqual([{ side: 'west', point: { x: 300, y: 4 } }, { side: 'west', point: { x: 300, y: 5 } }]);
    const np = { cells: [{ gx: 305, gy: -1 }, { gx: 305, gy: 0 }, { gx: 306, gy: -1 }, { gx: 306, gy: 0 }] };
    expect(wideCrossingOpenings(np, { rank: 0, col: 0 })).toEqual([{ side: 'north', point: { x: 305, y: 0 } }, { side: 'north', point: { x: 306, y: 0 } }]);
    const sp = { cells: [{ gx: 305, gy: 12 }, { gx: 305, gy: 13 }, { gx: 306, gy: 12 }, { gx: 306, gy: 13 }] };
    expect(wideCrossingOpenings(sp, { rank: 0, col: 0 })).toEqual([{ side: 'south', point: { x: 305, y: 13 } }, { side: 'south', point: { x: 306, y: 13 } }]);
  });
  it('is empty for a footprint inside the cell', () => {
    expect(wideCrossingOpenings({ cells: [{ gx: 305, gy: 5 }, { gx: 306, gy: 5 }] }, { rank: 0, col: 0 })).toEqual([]);
  });
});
