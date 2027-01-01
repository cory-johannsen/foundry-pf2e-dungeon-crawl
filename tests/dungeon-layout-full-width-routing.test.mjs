// #4357: routingForLayout's lanes do not depend on the full-width gate (the width is the scene's overlay); the gate state is still part of its memo key.
import { describe, it, expect, vi } from 'vitest';

const gate = vi.hoisted(() => ({ on: true }));
vi.mock('../scripts/hallway-width.mjs', async (orig) => ({ ...(await orig()), fullWidthHallwaysEnabled: () => gate.on }));

import { routingForLayout } from '../scripts/dungeon-layout.mjs';
import { buildSweepLayout } from './helpers/layout-sweep.mjs';

const inputsOf = (L) => ({
  seed: L.seed, positionByRoomId: L.pos, occupiedCells: L.occ, incomingFaceByRoomId: L.incFace, layoutEdges: L.layoutEdges,
  hiddenIncomingByRoomId: L.hiddenIncomingByRoomId, hiddenRooms: L.hiddenRooms, edges: L.edges, hiddenEdges: L.hiddenEdges,
});
const edgeIds = (L) => Object.entries(L.edges).flatMap(([s, kids]) => kids.map((k) => `${s}->${k}`));

describe('routingForLayout and the gate', () => {
  const layouts = Array.from({ length: 80 }, (_, i) => buildSweepLayout(i, { layoutVersion: 3 }));
  it('with the gate on the layout routing is the same width-1 routing (the scene overlays the width it accepts, #4357 Task 4)', () => {
    for (const L of layouts.slice(0, 30)) {
      gate.on = true;
      const on = routingForLayout(inputsOf(L));
      gate.on = false;
      const off = routingForLayout(inputsOf(L));
      for (const id of edgeIds(L)) expect(on(id)).toEqual(off(id));
    }
  });
  it('the gate-off routing is the routing of today (no width key anywhere)', () => {
    gate.on = false;
    for (const L of layouts.slice(0, 20)) {
      const off = routingForLayout(inputsOf(L));
      for (const id of edgeIds(L)) expect(Object.keys(off(id) ?? {}).some((k) => ['width', 'side', 'doorWidth'].includes(k))).toBe(false);
    }
  });
});
