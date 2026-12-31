// #4351: swelling hallways, with widening ON (the flag is mocked on here; the shipped constant is true since the art was accepted). Part 1: corridorEdgeTiles with strip cells.
// Part 2: the real scene builder on routed seeds (the live default: computeRunLayout({topologyRouting:true}) -> planRunLayoutStubs -> buildSceneForLayout), judged from the scene's own
// tiles and walls. Numbers are exact and deterministic; if the generator moves they move, re-measure.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../scripts/hallway-width.mjs', async (orig) => ({ ...(await orig()), hallwayWideningEnabled: () => true }));

import { createHash } from 'node:crypto';
import * as deck from '../scripts/dungeon-deck.mjs';
import { computeRunLayout, planRunLayoutStubs } from '../scripts/dungeon-reseed.mjs';
import { roomRect } from '../scripts/dungeon-layout.mjs';
import { PIECE_OPENINGS } from '../scripts/corridor-pieces.mjs';
import { corridorEdgeTiles, corridorTilesForSegments, corridorTrapCandidateCells, hallwayPlansForState } from '../scripts/dungeon-scene.mjs';
import { planHallway } from '../scripts/hallway-width.mjs';
import { buildSceneForLayout, installFoundryStubs } from './helpers/scene-oracle.mjs';
import { sweepShapeOfRunLayout } from './helpers/walkability-oracle.mjs';
import { doorCorridorMismatches } from './helpers/door-corridor-oracle.mjs';

installFoundryStubs();
const MODULE_ID = 'pf2e-dungeon-crawl';
const SEEDS = 100;
const piece = (tile) => `${tile.texture.src.split('/').pop().replace('.webp', '')}@${tile.rotation}`;
const at = (tiles, gx, gy) => tiles.find((t) => t.x === gx * 100 + 50 && t.y === gy * 100 + 50);
const cellOf = (t) => [Math.round((t.x - 50) / 100), Math.round((t.y - 50) / 100)];
const keyOf = (gx, gy) => `${gx},${gy}`;

describe('corridorEdgeTiles with a swelling hallway (#4351)', () => {
  const seg = [{ gx: 5, gy: 0, gw: 1, gh: 10 }];
  const wide = (forceWidth) => planHallway({ seed: 's', edgeId: 'a->b', segments: seg, blockedCells: new Set(), enabled: true, forceWidth });
  const tiles = (p) => corridorEdgeTiles({ corridorSegments: seg, transitCells: [] }, { extraCells: p.extraCells, widePieces: true });

  it('width 3: necks keep end caps, the swelling edge uses corners, the sides edges, the middle fill; one tile per cell', () => {
    const r = tiles(wide(3));
    const keys = r.main.map((t) => `${t.x},${t.y}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(r.main).toHaveLength(10 + 16);
    expect(piece(at(r.main, 5, 0))).toBe('corridor-end@0'); // the one-cell neck keeps its end cap (open S only)
    expect(piece(at(r.main, 5, 9))).toBe('corridor-end@180');
    expect(piece(at(r.main, 5, 1))).toBe('corridor-fill@0');
    expect(piece(at(r.main, 5, 4))).toBe('corridor-fill@0');
    expect(piece(at(r.main, 4, 1))).toBe('corridor-corner@0'); // open S+E
    expect(piece(at(r.main, 6, 1))).toBe('corridor-corner@90'); // open S+W
    expect(piece(at(r.main, 4, 4))).toBe('corridor-edge@270'); // wall W
    expect(piece(at(r.main, 6, 4))).toBe('corridor-edge@90'); // wall E
    expect(piece(at(r.main, 4, 8))).toBe('corridor-corner@270'); // open N+E
    expect(piece(at(r.main, 6, 8))).toBe('corridor-corner@180'); // open N+W
    expect(r.extraCells).toHaveLength(16);
    expect(r.legacy).toBe(false);
  });

  it('width 2: the neck column becomes an edge with the wall on the far side', () => {
    const p = wide(2);
    const r = tiles(p);
    const side = p.extraCells[0].gx;
    const wallRot = side === 6 ? 270 : 90; // the run column keeps a wall on the side with no strip
    expect(piece(at(r.main, 5, 4))).toBe(`corridor-edge@${wallRot}`);
    expect(piece(at(r.main, side, 4))).toBe(`corridor-edge@${side === 6 ? 90 : 270}`);
    expect(r.main).toHaveLength(10 + 8);
  });

  it('without the options the result is byte-identical to today, and mainCells never includes the strip', () => {
    const base = corridorEdgeTiles({ corridorSegments: seg, transitCells: [] });
    const withEmpty = corridorEdgeTiles({ corridorSegments: seg, transitCells: [] }, { extraCells: [], widePieces: false });
    expect(withEmpty).toEqual(base);
    expect('extraCells' in base).toBe(false);
    const r = tiles(wide(3));
    expect(r.mainCells).toHaveLength(10);
  });

  it('widePieces bypasses the #555 legacy 2x2 return for a widened edge only', () => {
    const p = wide(3);
    expect(corridorEdgeTiles({ corridorSegments: seg, transitCells: [] }, { extraCells: p.extraCells, widePieces: false }).legacy).toBe(true);
    expect(tiles(p).legacy).toBe(false);
  });

  it('trap candidates: main cells first, then the strip; a plain edge list is unchanged', () => {
    const p = wide(3);
    const plain = corridorEdgeTiles({ corridorSegments: seg, transitCells: [] }).mainCells;
    const withStrip = corridorTrapCandidateCells([...plain, ...p.extraCells], []);
    expect(withStrip.slice(0, plain.length)).toEqual(corridorTrapCandidateCells(plain, []));
    expect(withStrip).toHaveLength(26);
  });
});

/** Merged wall coverage per line: Map<"v:x" | "h:y", [lo, hi][]> in cells (every wall of the scene that is not a door). */
function wallCover(scene) {
  const raw = new Map();
  for (const w of scene.walls) {
    if (w.door) continue;
    const [x1, y1, x2, y2] = w.c.map((n) => n / 100);
    const v = x1 === x2;
    const h = y1 === y2;
    if (!v && !h) continue;
    const k = v ? `v:${x1}` : `h:${y1}`;
    const iv = v ? [Math.min(y1, y2), Math.max(y1, y2)] : [Math.min(x1, x2), Math.max(x1, x2)];
    if (!raw.has(k)) raw.set(k, []);
    raw.get(k).push(iv);
  }
  const merged = new Map();
  for (const [k, ivs] of raw) {
    ivs.sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const iv of ivs) {
      const last = out[out.length - 1];
      if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
      else out.push([...iv]);
    }
    merged.set(k, out);
  }
  return merged;
}
const covered = (cover, k, lo, hi) => (cover.get(k) ?? []).some(([a, b]) => a <= lo && b >= hi);
/** Whether a solid wall lies on the side `s` ('N'|'E'|'S'|'W') of cell (gx, gy). */
const sideWalled = (cover, gx, gy, s) => (s === 'N' ? covered(cover, `h:${gy}`, gx, gx + 1) : s === 'S' ? covered(cover, `h:${gy + 1}`, gx, gx + 1) : s === 'W' ? covered(cover, `v:${gx}`, gy, gy + 1) : covered(cover, `v:${gx + 1}`, gy, gy + 1));
const SIDES = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };
/** Openings of a corridor tile from its art file and rotation (the PIECE_OPENINGS table), including the #4351 fill and edge pieces. */
function openingsOfTile(tile) {
  const file = tile.texture.src.split('/').pop().replace('.webp', '');
  const variant = file === 'corridor' ? 'single' : file.replace('corridor-', '');
  const rot = tile.rotation ?? 0;
  const key = variant === 'single' ? 'single' : `${variant}@${variant === 'mid' ? rot % 180 : variant === 'fill' ? 0 : rot}`;
  const open = PIECE_OPENINGS[key];
  if (!open) throw new Error(`no opening entry for ${key}`);
  return new Set(open);
}

describe('routed seeds through the real scene builder, widening on (#4351)', () => {
  it(`${SEEDS} seeds: no stacked tile, a one-cell neck at both ends, strips closed by walls and open to the run, no strip in a room, goal verdicts unchanged`, async () => {
    const t = {
      tiles: 0, pairs: 0, pairBad: 0, stacked: 0, wideRuns: { 2: 0, 3: 0 }, strips: 0, strippedEdges: 0, neckBad: 0, closureBad: 0, jointBad: 0, inRoom: 0, noFloor: 0, plansDiffer: 0, doorBad: 0, crossings: 0,
      examples: [], verdicts: [],
    };
    for (let i = 0; i < SEEDS; i += 1) {
      const P = computeRunLayout({ generator: deck, seed: `sweep-${i}`, roomCount: 6 + (i % 15), topologyRouting: true });
      const r = await planRunLayoutStubs(P, { retreatAvailable: true });
      t.verdicts.push(`${r.verdict.goal}:${r.verdict.unreachable}`);
      const L = sweepShapeOfRunLayout(r.layout);
      const { scene } = await buildSceneForLayout(L, 3);
      const rects = Object.entries(L.pos).map(([id, p]) => [id, roomRect(L.seed, id, p.rank, p.col)]);
      const state = {
        seed: L.seed, layoutPositionByRoomId: L.pos, incomingFaceByRoomId: L.incFace, hiddenRooms: L.hiddenRooms, edges: L.edges, layoutEdges: L.layoutEdges,
        hiddenIncomingByRoomId: L.hiddenIncomingByRoomId, hiddenEdges: L.hiddenEdges, layoutVersion: 3, stubEdges: L.stubEdges ?? {}, walledEdges: L.walledEdges ?? {}, topologyRouting: !!L.topologyRouting, maxRank: 20,
      };
      if (i === 0) {
        // the version gate (mutant S15): the same layout read as v2 plans nothing, as v3 plans something
        expect(hallwayPlansForState({ ...state, layoutVersion: 2 }).size).toBe(0);
        expect(hallwayPlansForState(state).size).toBeGreaterThan(0);
      }
      t.doorBad += doorCorridorMismatches(L, scene).length;
      // a corridor tile in a room rect that is neither of the edge's two rooms (helper local to this file, #4345 is closed as not-a-bug)
      for (const tile of scene.tiles) {
        const edge = tile.flags?.[MODULE_ID]?.dungeonCorridorEdge;
        if (!edge) continue;
        const [a, b] = edge.split('->');
        const [gx, gy] = cellOf(tile);
        if (rects.some(([id, rc]) => id !== a && id !== b && gx >= rc.gx && gx < rc.gx + rc.gw && gy >= rc.gy && gy < rc.gy + rc.gh)) t.crossings += 1;
      }
      const plans = hallwayPlansForState(state);
      const cover = wallCover(scene);
      const perCell = new Map();
      const edgeCells = new Map();
      for (const tile of scene.tiles) {
        const edge = tile.flags?.[MODULE_ID]?.dungeonCorridorEdge;
        if (tile.width === 100 && tile.height === 100) { const k = keyOf(...cellOf(tile)); perCell.set(k, (perCell.get(k) ?? 0) + 1); }
        if (!edge) continue;
        t.tiles += 1;
        if (!edgeCells.has(edge)) edgeCells.set(edge, new Set());
        edgeCells.get(edge).add(keyOf(...cellOf(tile)));
      }
      // I2 (the joins sweep's rule, over the new pieces too): for side-adjacent cells of one corridor BOTH tiles are open toward each other
      const tileAt = new Map();
      for (const tile of scene.tiles) { const edge = tile.flags?.[MODULE_ID]?.dungeonCorridorEdge; if (edge) tileAt.set(`${edge}|${keyOf(...cellOf(tile))}`, tile); }
      for (const [k, tile] of tileAt) {
        const [edge, cell] = k.split('|');
        const [gx, gy] = cell.split(',').map(Number);
        const mine = openingsOfTile(tile);
        for (const side of ['E', 'S']) {
          const other = tileAt.get(`${edge}|${keyOf(gx + SIDES[side][0], gy + SIDES[side][1])}`);
          if (!other) continue;
          t.pairs += 1;
          if (!(mine.has(side) && openingsOfTile(other).has(OPP[side]))) { t.pairBad += 1; if (t.examples.length < 6) t.examples.push(`sweep-${i} ${edge} ${cell} pair ${side} not open both ways`); }
        }
      }
      for (const [k, n] of perCell) if (n > 1) { t.stacked += 1; if (t.examples.length < 6) t.examples.push(`sweep-${i} stacked ${k}`); }
      for (const [edgeId, { plan }] of plans) {
        if (!plan.extraCells.length) continue;
        t.strippedEdges += 1;
        const cells = edgeCells.get(edgeId) ?? new Set();
        const [src, dst] = edgeId.split('->');
        for (const run of plan.runs) t.wideRuns[run.sides.length + 1] += 1;
        for (const c of plan.extraCells) {
          t.strips += 1;
          const k = keyOf(c.gx, c.gy);
          if (!cells.has(k)) { t.noFloor += 1; if (t.examples.length < 6) t.examples.push(`sweep-${i} ${edgeId} strip ${k} has no floor tile`); }
          for (const [id, rc] of rects) if (c.gx >= rc.gx && c.gx < rc.gx + rc.gw && c.gy >= rc.gy && c.gy < rc.gy + rc.gh) { t.inRoom += 1; if (t.examples.length < 6) t.examples.push(`sweep-${i} ${edgeId} strip ${k} in ${id}`); }
          for (const [s, [dx, dy]] of Object.entries(SIDES)) {
            const nb = keyOf(c.gx + dx, c.gy + dy);
            const open = cells.has(nb);
            const walled = sideWalled(cover, c.gx, c.gy, s);
            if (!open && !walled) { t.closureBad += 1; if (t.examples.length < 6) t.examples.push(`sweep-${i} ${edgeId} strip ${k} side ${s} has no wall`); }
            if (open && walled) { t.jointBad += 1; if (t.examples.length < 6) t.examples.push(`sweep-${i} ${edgeId} strip ${k} side ${s} has a wall across an open joint`); }
          }
        }
        // neck: the run's first and last cell, and the cells at both ends of each wide group, carry no strip cell beside them
        for (const run of plan.runs) {
          const first = run.cells[0], last = run.cells[run.cells.length - 1];
          const along = run.axis === 'v' ? 'gy' : 'gx';
          const cross = run.axis === 'v' ? 'gx' : 'gy';
          const wideKeys = new Set(plan.extraCells.map((c) => keyOf(c.gx, c.gy)));
          const stepBack = run.axis === 'v' ? { gx: first.gx, gy: first.gy - 1 } : { gx: first.gx - 1, gy: first.gy };
          const stepFwd = run.axis === 'v' ? { gx: last.gx, gy: last.gy + 1 } : { gx: last.gx + 1, gy: last.gy };
          for (const nb of [stepBack, stepFwd]) {
            for (const side of run.sides) {
              const sc = run.axis === 'v' ? keyOf(nb.gx + side, nb.gy) : keyOf(nb.gx, nb.gy + side);
              if (wideKeys.has(sc)) { t.neckBad += 1; if (t.examples.length < 6) t.examples.push(`sweep-${i} ${edgeId} neck cell ${nb.gx},${nb.gy} has a strip beside it`); }
            }
            if (!cells.has(keyOf(nb.gx, nb.gy))) { t.neckBad += 1; }
          }
          void along; void cross;
        }
        void src; void dst;
      }
    }
    expect(t.examples).toEqual([]);
    expect([t.stacked, t.noFloor, t.inRoom, t.closureBad, t.jointBad, t.neckBad]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(t.pairBad).toBe(0);
    // verdicts (goal, unreachable) are the flag-off run's: the same hash with widening off
    expect(createHash('sha256').update(t.verdicts.join('|')).digest('hex').slice(0, 16)).toBe('bd2dafcd802e9b59');
    // Coverage, measured on the same 100 seeds: 20715 corridor tiles with widening off (the joins sweep's number) -> 23985 with it on: 3270 strip cells on 506 edges, 358 runs at width 2
    // and 148 at width 3. Every door still has a floor tile in front of it and no corridor tile lies in a room that is not one of its edge's two (both 0 with widening off too).
    expect(t.pairs).toBe(25188); // side-adjacent same-corridor cell pairs judged (the joins sweep's 19302 with widening off, plus the strips' joints)
    expect([t.tiles, t.strips, t.strippedEdges, t.wideRuns[2], t.wideRuns[3], t.doorBad, t.crossings]).toEqual([23985, 3270, 506, 358, 148, 0, 0]);
    expect(t.tiles - t.strips).toBe(20715);
  }, 900000);
});

describe('hallwayPlansForState gates and wiring (#4351)', () => {
  it('a run below layoutVersion 3 gets no plans even with widening on (added late: mutant S15)', () => {
    expect(hallwayPlansForState({ seed: 's', layoutVersion: 2, layoutPositionByRoomId: {} }).size).toBe(0);
  });
  it('source pins for the glue no routed seed exercises (named in the PR: S7, S8, S10, S11, S12)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../scripts/dungeon-scene.mjs', import.meta.url), 'utf8');
    expect(src).toContain('hallwayPlan ? [...edgeCells, ...hallwayPlan.extraCells] : edgeCells'); // S7: trap candidates read the strip, main cells first
    expect(src).toContain('owned.forEach((set, j) => { if (j !== i) for (const k of set) blocked.add(k); });'); // S8: other corridors' cells block a strip
    expect(src).toContain('for (const f of g.floor) for (const k of cellsOfRect(f)) roomCells.add(k);'); // S10: stub floors block a strip
    expect(src).toContain('stubWalls.push(...g.walls, g.doorWall);'); // S11
    expect(src).toContain('if (j !== i) otherWalls.push(...o.result.plainWalls);'); // S12
  });
});

describe('the clock length and the shipped flag (#4351)', () => {
  it('the corridor length for the game clock still reads the run segments, never the strip', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../scripts/dungeon-scene.mjs', import.meta.url), 'utf8');
    expect(src).toContain('corridorLengthFeetFromSegments(corridorSegments, transitCells)');
  });
  it('the shipped constant is on (the owner accepted the two floor pieces, 2026-12-31)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../scripts/hallway-width.mjs', import.meta.url), 'utf8');
    expect(src).toMatch(/const HALLWAY_WIDENING_ENABLED = true;/);
  });
});
