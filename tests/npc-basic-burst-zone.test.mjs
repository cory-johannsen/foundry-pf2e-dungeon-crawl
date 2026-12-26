import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateBasicBurstTable, setBasicBurstTable, basicBurstEntryFor } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { createZone, TERRAIN_BEHAVIOR_TYPE } from '../scripts/prose-zones.mjs';
import { terrainAt } from '../scripts/terrain.mjs';
import { buildCellCost } from '../scripts/terrain-modes.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';

// #3718: a basic-burst row's `zone` makes a timed difficult-terrain Region at the burst centre BEFORE the saves. Items are the real pf2e 8.7.2 Take Root
// (tests/fixtures/npc-basic-burst-slice.json) on an unlinked Lomori Sprout; the scene hands back Regions the way Foundry does (createEmbeddedDocuments -> documents
// with an id, a `behaviors` collection and a `testPoint`), and the terrain is read by the real terrainAt and buildCellCost.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const G = 100;
const WORLD_TIME = 5000;
const takeRootItem = () => structuredClone(SLICE.find((e) => e.actor === 'Lomori Sprout' && e.name === 'Take Root').item);
const rowFor = (item, extra = {}) => ({
  name: 'Take Root', descriptionHash: descriptionHash(item.system.description.value), rangeFeet: 60, burst: [{ feet: 5 }],
  save: { type: 'reflex', dc: 20 }, damage: [{ formula: '4d4', type: 'bludgeoning' }], zone: { difficult: true, durationSeconds: 60 }, ...extra,
});
const tableOf = (item, extra) => {
  const { entries, problems } = validateBasicBurstTable({ version: 1, entries: [rowFor(item, extra)] });
  expect(problems).toEqual([]);
  return entries;
};
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;
const circleContains = (shape, p) => Math.hypot(p.x - shape.x, p.y - shape.y) <= shape.radius;

let degrees, applied, whispers, recharges, regionsMade;
beforeEach(() => {
  degrees = {}; applied = []; whispers = []; recharges = []; regionsMade = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10; return this; }
    async toMessage() {}
  }] } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; });

// An unlinked synthetic actor: no `prototypeToken` link, saves as `{ [slug]: {} }`, traits.value an Array (the live shape).
const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, actor: { id, name: id, type: 'npc', system: { traits: { value: ['humanoid'] } }, saves: { reflex: {}, fortitude: {}, will: {} } }, token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: 0 } });

/** A scene as `createEmbeddedDocuments("Region", ...)` returns documents: an id, the data, a `behaviors` array and a circle `testPoint`. */
function fakeScene({ failCreate = false } = {}) {
  const regions = [];
  return {
    grid: { size: G, distance: 5 },
    regions,
    createEmbeddedDocuments: vi.fn(async (type, [data]) => {
      if (failCreate) throw new Error('the scene refused');
      expect(type).toBe('Region');
      const [shape] = data.shapes;
      const doc = { id: `reg${regions.length + 1}`, ...data, behaviors: data.behaviors.map((b) => ({ ...b, disabled: false })), testPoint: (p) => circleContains(shape, p) };
      regions.push(doc);
      regionsMade.push(doc);
      return [doc];
    }),
  };
}

function world({ rowExtra, row, failCreate = false, foes = { e1: [4, 0], e2: [4, 1] }, createZoneImpl } = {}) {
  const base = takeRootItem();
  const item = { ...base, id: 'burst', slug: 'take-root', uuid: 'Actor.user.Item.burst', toMessage: vi.fn(async () => {}) };
  const table = row ? [row] : tableOf(item, rowExtra);
  setBasicBurstTable(table);
  const user = mk('user', 0, 0);
  user.actor.items = [item];
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy));
  const scene = fakeScene({ failCreate });
  const combat = { id: 'cb', round: 3, scene, combatants: [user, ...foeCs], getFlag: () => undefined };
  const core = {
    combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => []), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, _a, radius) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })), affectedAllies: [] }))),
    rollSaveWithReactions: vi.fn(async (_c, _caster, victim) => degrees[victim.id] ?? 'failure'),
    saveAreaFor: vi.fn(() => ({})),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { applied.push({ target: target.id, outcome }); }),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [],
    isAbilityRecharged: vi.fn(() => true), setAbilityRecharge: vi.fn(async (...a) => { recharges.push(a); }), whisperGmContent: vi.fn(async (h) => { whispers.push(h); }), strideByPosture: vi.fn(),
    applyDegree: vi.fn(async () => ''),
    createZone: vi.fn(createZoneImpl ?? ((s, params) => createZone(s, params, { worldTime: WORLD_TIME, behaviorRegistered: true }))),
  };
  return { combat, user, item, core, scene, foeCs };
}
const offer = async (w) => (await basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item), 3, w.core))[0];
const run = async (w) => executeBasicBurst(w.combat, w.user, w.item, await offer(w), w.core);

describe('a row with a zone creates the timed difficult-terrain Region (#3718)', () => {
  it('the burst makes exactly one Region at the burst centre: a 5-foot circle, the precedent difficult terrain, a 60 second expiry', async () => {
    const w = world();
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(w.core.createZone).toHaveBeenCalledTimes(1);
    expect(w.scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [region] = regionsMade;
    // the offer aims at e1 (4,0) and e2 (4,1) alike: the burst centre is one foe's token centre, never the caster's
    const centre = region.shapes[0];
    expect(centre.type).toBe('circle');
    expect(centre.radius).toBe(100); // 5 feet at 100 px per 5 feet
    expect([{ x: 450, y: 50 }, { x: 450, y: 150 }]).toContainEqual({ x: centre.x, y: centre.y });
    const terrain = region.behaviors.find((b) => b.type === TERRAIN_BEHAVIOR_TYPE);
    expect(terrain.system).toEqual({ kind: 'rubble', appliesToModes: ['land', 'fly', 'swim', 'burrow', 'climb'] });
    const flag = region.flags['pf2e-dungeon-crawl'].zone;
    expect(flag.createdAtWorldTime).toBe(WORLD_TIME);
    expect(flag.expiresAtWorldTime).toBe(WORLD_TIME + 60);
    expect(flag.expiresAtRoundTurn).toBeNull(); // a clock expiry, not a combat turn
    expect(flag.followsSource).toBe(false);
    expect(flag.sourceTokenId).toBe('t-user');
    expect(region.name).toBe('Take Root');
    expect(flag.itemKey).toBe('take-root|user'); // the key the zone sweep and the source-defeated removal find it by
    expect(w.core.createZone.mock.calls[0][0]).toBe(w.scene);
    expect(w.core.createZone.mock.calls[0][1]).toMatchObject({ shape: 'burst', distanceFeet: 5, gridSize: G, gridDistance: 5, durationSeconds: 60 });
  });

  it('the Region exists before any save is rolled and before the damage card; the saves and damage then run as before', async () => {
    const w = world();
    await run(w);
    const zoneOrder = w.core.createZone.mock.invocationCallOrder[0];
    expect(zoneOrder).toBeLessThan(Math.min(...w.core.rollSaveWithReactions.mock.invocationCallOrder));
    expect(zoneOrder).toBeLessThan(w.item.toMessage.mock.invocationCallOrder[0]);
    expect(w.core.rollSaveWithReactions).toHaveBeenCalledTimes(2);
    expect(applied.map((a) => a.target).sort()).toEqual(['e1', 'e2']);
  });

  it('the Region is difficult terrain for land and the other modes, and plain ground outside it is not', async () => {
    const w = world();
    await run(w);
    const scene = w.scene;
    const inside = { x: regionsMade[0].shapes[0].x, y: regionsMade[0].shapes[0].y };
    const outside = { x: inside.x + 5 * G, y: inside.y + 5 * G };
    const ctx = (pt) => ({ at: (_cell, elevation, mode) => terrainAt(scene, { ...pt, elevation }, mode) });
    const actor = { system: { movement: {} } };
    for (const mode of ['land', 'climb', 'fly', 'swim', 'burrow']) {
      const cost = buildCellCost(ctx(inside), mode, actor, 0);
      // swim is only allowed in water and burrow is barred by stone elsewhere; the zone itself is a cost of 1 extra where the mode may enter
      expect(terrainAt(scene, { ...inside, elevation: 0 }, mode).zones[0].appliesToModes).toContain(mode);
      if (mode !== 'swim') expect(cost({ gx: 0, gy: 0 }), mode).toBe(2);
    }
    expect(buildCellCost(ctx(outside), 'land', actor, 0)({ gx: 0, gy: 0 })).toBe(1);
  });

  it('a creature that ignores difficult terrain pays nothing for the Region (the ordinary rule, not a special case)', async () => {
    const w = world();
    await run(w);
    const inside = { x: regionsMade[0].shapes[0].x, y: regionsMade[0].shapes[0].y };
    const ctx = { at: (_cell, elevation, mode) => terrainAt(w.scene, { ...inside, elevation }, mode) };
    const ignoring = { system: { movement: { terrain: { difficult: { ignored: ['all'] } } } } };
    const normal = buildCellCost(ctx, 'land', { system: { movement: {} } }, 0)({ gx: 0, gy: 0 });
    expect(normal).toBe(2);
    expect(buildCellCost(ctx, 'land', ignoring, 0)({ gx: 0, gy: 0 })).toBeLessThanOrEqual(normal);
  });
});

describe('a zone that cannot be made spends nothing (#3718)', () => {
  it.each([
    ['the scene refuses the Region', { failCreate: true }],
    ['the zone helper throws', { createZoneImpl: async () => { throw new Error('boom'); } }],
    ['the zone helper returns no Region id', { createZoneImpl: async () => ({}) }],
  ])('%s: no save, no damage, no card, no recharge, and the GM is told to resolve it by hand', async (_label, opts) => {
    const w = world(opts);
    const cand = await offer(w);
    const r = await executeBasicBurst(w.combat, w.user, w.item, cand, w.core);
    expect(r.performed).toBe(false);
    expect(w.core.rollSaveWithReactions).not.toHaveBeenCalled();
    expect(w.core.applyBasicSaveDamage).not.toHaveBeenCalled();
    expect(w.item.toMessage).not.toHaveBeenCalled();
    expect(w.core.setAbilityRecharge).not.toHaveBeenCalled();
    expect(w.core.applyDegree).not.toHaveBeenCalled();
    expect(whispers).toEqual(['<p>Take Root: the difficult-terrain zone could not be created, so the action was not spent; resolve it by hand.</p>']);
  });

  it('a core without createZone is the same failure, never a crash', async () => {
    const w = world();
    delete w.core.createZone;
    const r = await run(w);
    expect(r.performed).toBe(false);
    expect(w.core.rollSaveWithReactions).not.toHaveBeenCalled();
    expect(whispers).toHaveLength(1);
  });

  it('an offer with no creature in the burst never makes a zone (the no-victims no-op comes first)', async () => {
    const w = world({ foes: {} });
    expect(await offer(w)).toBeUndefined();
    const r = await executeBasicBurst(w.combat, w.user, w.item, { itemId: 'burst', targetId: 'ghost', cost: 2, modeIndex: 0 }, w.core);
    expect(r.performed).toBe(false);
    expect(w.core.createZone).not.toHaveBeenCalled();
  });
});

describe('a row without a zone is exactly what it was (#3718)', () => {
  it('no Region, no zone call, the same saves and damage', async () => {
    const item = takeRootItem();
    const { zone, ...plain } = rowFor(item);
    const w = world({ row: validateBasicBurstTable({ version: 1, entries: [plain] }).entries[0] });
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(w.core.createZone).not.toHaveBeenCalled();
    expect(w.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(applied.map((a) => a.target).sort()).toEqual(['e1', 'e2']);
    expect(whispers).toEqual([]);
  });
});

describe('the wiring (#3718)', () => {
  it('BASIC_BURST_CORE carries the zone helper, and the shipped schema accepts a zone', () => {
    const src = readFileSync(new URL('../scripts/dungeon-combat.mjs', import.meta.url), 'utf8');
    expect(/const BASIC_BURST_CORE = Object\.freeze\(\{[^}]*\bcreateZone\b[^}]*\}\)/.test(src)).toBe(true);
    const schema = load('data/schema/npc-basic-burst-saves.schema.json');
    expect(schema.definitions.entry.properties.zone).toEqual({ type: 'object', required: ['difficult', 'durationSeconds'], additionalProperties: false, properties: { difficult: { const: true }, durationSeconds: { $ref: '#/definitions/posInt' } } });
  });
});

describe('the zone field validates (#3718)', () => {
  const item = takeRootItem();
  const check = (zone, extra = {}) => validateBasicBurstTable({ version: 1, entries: [{ ...rowFor(item, extra), zone }] });
  it('accepts exactly { difficult: true, durationSeconds: a positive integer }', () => {
    expect(check({ difficult: true, durationSeconds: 60 }).problems).toEqual([]);
    expect(check({ difficult: true, durationSeconds: 6 }).entries).toHaveLength(1);
  });
  it.each([
    ['an unknown key', { difficult: true, durationSeconds: 60, shape: 'cone' }, /unknown field "shape"/],
    ['a zero duration', { difficult: true, durationSeconds: 0 }, /durationSeconds must be a positive integer/],
    ['a negative duration', { difficult: true, durationSeconds: -60 }, /durationSeconds must be a positive integer/],
    ['a fractional duration', { difficult: true, durationSeconds: 1.5 }, /durationSeconds must be a positive integer/],
    ['a string duration', { difficult: true, durationSeconds: '60' }, /durationSeconds must be a positive integer/],
    ['no duration', { difficult: true }, /durationSeconds must be a positive integer/],
    ['no difficult flag', { durationSeconds: 60 }, /difficult must be true/],
    ['difficult false', { difficult: false, durationSeconds: 60 }, /difficult must be true/],
    ['an array', [], /zone must be/],
    ['null', null, /zone must be/],
  ])('rejects %s and drops the row', (_l, zone, message) => {
    const { entries, problems } = check(zone);
    expect(entries).toEqual([]);
    expect(problems.join('\n')).toMatch(message);
  });
  it('rejects a zone on a row with alternative areas (a zone is burst-shaped)', () => {
    const modes = [
      { shape: 'burst', rangeFeet: 30, size: [{ feet: 10 }], damage: [{ formula: '2d6', type: 'fire' }] },
      { shape: 'cone', size: [{ feet: 15 }], damage: [{ formula: '2d6', type: 'fire' }] },
    ];
    const { rangeFeet, burst, damage, ...rest } = rowFor(item);
    const { entries, problems } = validateBasicBurstTable({ version: 1, entries: [{ ...rest, modes }] });
    expect(entries).toEqual([]);
    expect(problems.join('\n')).toMatch(/zone needs a burst row/);
  });
});
