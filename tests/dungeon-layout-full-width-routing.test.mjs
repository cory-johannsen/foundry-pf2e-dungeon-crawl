// #4357 Task 3a: routingForLayout hands the seeded widths to the router only while the full-width gate is on, and the gate state is part of its memo key.
import { describe, it, expect, vi } from 'vitest';

const gate = vi.hoisted(() => ({ on: true }));
vi.mock('../scripts/hallway-width.mjs', async (orig) => ({ ...(await orig()), fullWidthHallwaysEnabled: () => gate.on }));

import { routingForLayout } from '../scripts/dungeon-layout.mjs';
import { hallwayDraw, doorWidthFor } from '../scripts/hallway-width.mjs';
import { buildSweepLayout } from './helpers/layout-sweep.mjs';

const inputsOf = (L) => ({
  seed: L.seed, positionByRoomId: L.pos, occupiedCells: L.occ, incomingFaceByRoomId: L.incFace, layoutEdges: L.layoutEdges,
  hiddenIncomingByRoomId: L.hiddenIncomingByRoomId, hiddenRooms: L.hiddenRooms, edges: L.edges, hiddenEdges: L.hiddenEdges,
});
const edgeIds = (L) => Object.entries(L.edges).flatMap(([s, kids]) => kids.map((k) => `${s}->${k}`));

describe('routingForLayout and the gate', () => {
  const layouts = Array.from({ length: 80 }, (_, i) => buildSweepLayout(i, { layoutVersion: 3 }));
  it('with the gate on some edge carries width, side and doorWidth from the seeded draw; with it off none does, for the same layout', () => {
    let wide = 0;
    for (const L of layouts) {
      gate.on = true;
      const on = routingForLayout(inputsOf(L));
      gate.on = false;
      const off = routingForLayout(inputsOf(L));
      for (const id of edgeIds(L)) {
        expect(off(id)?.width).toBeUndefined();
        const r = on(id);
        if (r?.width) {
          wide += 1;
          expect(r.width).toBeLessThanOrEqual(hallwayDraw(L.seed, id).width);
          expect(r.side).toBe(hallwayDraw(L.seed, id).side);
          expect(r.doorWidth).toBe(doorWidthFor(r.width));
        }
      }
    }
    expect(wide).toBeGreaterThan(0);
  });
  it('the gate-off routing is the routing of today (no width key anywhere)', () => {
    gate.on = false;
    for (const L of layouts.slice(0, 20)) {
      const off = routingForLayout(inputsOf(L));
      for (const id of edgeIds(L)) expect(Object.keys(off(id) ?? {}).some((k) => ['width', 'side', 'doorWidth'].includes(k))).toBe(false);
    }
  });
});
