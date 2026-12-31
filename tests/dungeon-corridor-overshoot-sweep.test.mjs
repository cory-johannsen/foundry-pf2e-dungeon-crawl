// #859: a corridor never lays a floor tile on a cell inside a room's own rect (cornerConnector's zero-length final leg, max(1, ...)). Judged over the same 100 routed v3 seeds as
// dungeon-corridor-joins-sweep, through the REAL scene builder. Before the fix 233 of 20,948 corridor tiles (97 of 100 seeds) lay inside a room rect: all main-leg tiles in the
// edge's own source or destination rect (none transit, none in a third room: the #859 Task 1 read).
import { describe, it, expect } from 'vitest';
import * as deck from '../scripts/dungeon-deck.mjs';
import { computeRunLayout, planRunLayoutStubs } from '../scripts/dungeon-reseed.mjs';
import { roomRect } from '../scripts/dungeon-layout.mjs';
import { buildSceneForLayout, installFoundryStubs } from './helpers/scene-oracle.mjs';
import { sweepShapeOfRunLayout } from './helpers/walkability-oracle.mjs';

installFoundryStubs();
const MODULE_ID = 'pf2e-dungeon-crawl';
const SEEDS = 100;

describe('#859 no corridor tile inside a room rect (100 routed v3 seeds, through the real scene builder)', () => {
  it('every flagged corridor tile (main leg or transit crossing) is outside every room rect, and no routed edge is left without tiles', async () => {
    const t = { tiles: 0, inRect: 0, seedsWithHit: 0, edgesSeen: 0, edgesWithoutTiles: 0, examples: [] };
    for (let i = 0; i < SEEDS; i += 1) {
      const P = computeRunLayout({ generator: deck, seed: `sweep-${i}`, roomCount: 6 + (i % 15), topologyRouting: true });
      const L = sweepShapeOfRunLayout((await planRunLayoutStubs(P, { retreatAvailable: true })).layout);
      const { scene } = await buildSceneForLayout(L, 3);
      const rects = Object.entries(L.pos).map(([id, p]) => [id, roomRect(L.seed, id, p.rank, p.col)]);
      const perEdge = new Map();
      let hit = false;
      for (const tile of scene.tiles) {
        const edge = tile.flags?.[MODULE_ID]?.dungeonCorridorEdge;
        if (!edge) continue;
        t.tiles += 1;
        perEdge.set(edge, (perEdge.get(edge) ?? 0) + 1);
        const gx = Math.round((tile.x - 50) / 100);
        const gy = Math.round((tile.y - 50) / 100);
        const inside = rects.filter(([, r]) => gx >= r.gx && gx < r.gx + r.gw && gy >= r.gy && gy < r.gy + r.gh).map(([id]) => id);
        if (inside.length) { t.inRect += 1; hit = true; if (t.examples.length < 5) t.examples.push(`sweep-${i} ${edge} ${gx},${gy} in ${inside.join('/')}`); }
      }
      if (hit) t.seedsWithHit += 1;
      t.edgesSeen += perEdge.size;
      for (const [edge, n] of perEdge) if (!n) t.edgesWithoutTiles += 1;
    }
    expect(t.examples, 'a corridor tile lies inside a room rect').toEqual([]);
    expect(t.inRect).toBe(0);
    expect(t.seedsWithHit).toBe(0);
    expect(t.edgesWithoutTiles).toBe(0);
    expect(t.tiles).toBe(20948 - 233 + 3270); // the reporter's total minus exactly the measured overshoot tiles (Task 1); #4351: plus the 3270 swelling-hallway strip tiles (none inside a room rect)
  }, 300000);
});
