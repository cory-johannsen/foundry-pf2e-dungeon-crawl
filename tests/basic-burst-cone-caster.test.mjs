// #3911: a basic-burst CONE mode was never offered: placementsFor passed the caster in `allies` (right for a burst, which can hit its own caster), and a cone's
// origin IS the caster's centre, the polygon's vertex. A cone starts at its caster's corner and never catches him (PF2e RAW), so the caster is not an ally of a cone.
// This test runs the REAL computeConePlacements over a REAL polygon, then the real candidate builders (the #3877 lesson), for Tine and Tide.
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';
import { validateBasicBurstTable, basicBurstEntryFor, setBasicBurstTable } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries } from '../scripts/npc-basic-burst-execute.mjs';
import { computeConePlacements } from '../scripts/combat-leaves.mjs';
import { CLOAK_OPTION } from '../scripts/cloak-of-high-tide.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';

const data = checkPf2eDataDir();
const PACK = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core-2/tide-giant.json`, 'utf8'));
const { entries: TABLE } = validateBasicBurstTable(JSON.parse(readFileSync(new URL('../data/npc-basic-burst-saves.json', import.meta.url), 'utf8')));
const G = 100;

/** PIXI.Polygon#contains (the even-odd ray cast PIXI uses): a point exactly on a vertex or edge falls to whichever side the strict comparisons give it. */
function pixiContains(points, x, y) {
  let inside = false;
  const n = points.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = points[i * 2], yi = points[i * 2 + 1], xj = points[j * 2], yj = points[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** A cone polygon like Foundry's: the vertex at (0,0) then an arc of `angle` degrees about `direction`, radius = distance in pixels. */
function conePolygon({ direction, angle, distance }, feetPerCell = 5) {
  const r = (distance / feetPerCell) * G, pts = [0, 0];
  for (let k = 0; k <= 12; k++) { const a = ((direction - angle / 2 + (angle * k) / 12) * Math.PI) / 180; pts.push(r * Math.cos(a), r * Math.sin(a)); }
  return pts;
}

let combatants;
function world(foeCells, { on }) {
  const mk = (id, gx, gy, type = 'npc') => ({ id, name: id, isDefeated: false, actor: { id, name: id, type, system: { traits: { value: [] } }, saves: { reflex: {}, fortitude: {}, will: {} } }, token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: id === 'user' ? -1 : 1 } });
  const item = { ...structuredClone(PACK.items.find((i) => i.name === 'Tine and Tide')), id: 'tine', slug: 'tine-and-tide', uuid: 'Actor.user.Item.tine' };
  const user = mk('user', 0, 0);
  user.actor.items = [item];
  user.actor.rollOptions = { all: on ? { [CLOAK_OPTION]: true } : {} };
  const foes = Object.entries(foeCells).map(([id, [gx, gy]]) => mk(id, gx, gy));
  combatants = [user, ...foes];
  const shapes = new Map();
  const scene = {
    id: 'sc', grid: { size: G, distance: 5 },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => { const id = `tpl${i}`; shapes.set(id, { shape: { contains: (x, y) => pixiContains(conePolygon(d), x, y) } }); return { id }; })),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  globalThis.game = { scenes: { viewed: { id: 'sc' } }, pf2e: { Modifier: class {} } };
  globalThis.canvas = { templates: { get: (id) => shapes.get(id) } };
  const combat = { id: 'cb', round: 1, scene, combatants, getFlag: () => undefined };
  const core = {
    combatantTargets: () => foes, combatantAllies: () => [], pf2eDistanceFeet: (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5,
    computeConePlacements, computeAreaPlacements: vi.fn(async (_c, centers, foes2, allies2, radius) => centers.map((c) => {
      const within = (o) => core.pf2eDistanceFeet(c.originToken, o.token) <= radius / 2 + 2.5;
      return { centerType: c.centerType, centerId: c.centerId, affected: foes2.filter(within).map((o) => ({ id: o.id, name: o.name })), affectedAllies: allies2.filter(within).map((o) => ({ id: o.id, name: o.name })) };
    })),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [], isAbilityRecharged: () => true,
  };
  return { combat, user, item, core };
}
beforeEach(() => { setBasicBurstTable(TABLE); vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.game; delete globalThis.canvas; });

describe('the polygon rule the test relies on', () => {
  it('the vertex of a cone polygon is contained under the PIXI even-odd rule (the caster at the origin counts as caught)', () => {
    expect(pixiContains(conePolygon({ direction: 0, angle: 90, distance: 30 }), 0, 0)).toBe(true);
  });
});

describe('Tine and Tide offers its cone modes (#3911)', () => {
  const live = async (w) => {
    const raw = await basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item, TABLE), 3, w.core);
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: raw });
    const cands = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [...new Set(raw.map((r) => r.targetId))].map((targetId) => ({ type: 'npcSelf', slug: 'tine-and-tide', targetId })) });
    return cands;
  };
  it('cloak ON, three foes in a line east: the 30-foot cone (mode 2) and the burst (mode 3) are both candidates', async () => {
    const cands = await live(world({ e1: [2, 0], e2: [3, 0], e3: [4, 0] }, { on: true }));
    expect(cands.map((c) => c.modeIndex)).toEqual([2, 3]);
  });
  it('cloak OFF: the 15-foot cone (mode 0) and the burst (mode 1) are both candidates', async () => {
    const cands = await live(world({ e1: [1, 0], e2: [2, 0] }, { on: false }));
    expect(cands.map((c) => c.modeIndex)).toEqual([0, 1]);
  });
  it('the cone offer still names the foes it catches and not the caster', async () => {
    const w = world({ e1: [2, 0], e2: [3, 0] }, { on: true });
    const raw = await basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item, TABLE), 3, w.core);
    const cone = raw.find((r) => r.modeIndex === 2);
    expect(cone.affectedIds.sort()).toEqual(['e1', 'e2']);
  });
  it('a real ALLY standing in the cone still vetoes it (bursts and cones keep the no-ally rule)', async () => {
    const w = world({ e1: [2, 0] }, { on: true });
    const ally = { id: 'ally', name: 'ally', isDefeated: false, actor: { id: 'ally', name: 'ally', type: 'npc', system: { traits: { value: [] } } }, token: { id: 't-ally', x: 1 * G, y: 0, width: 1, height: 1, elevation: 0, disposition: -1 } };
    w.core.combatantAllies = () => [ally];
    const raw = await basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item, TABLE), 3, w.core);
    expect(raw).toEqual([]); // the ally one square from the foe is inside the cone and inside the burst: neither is offered
  });
});
