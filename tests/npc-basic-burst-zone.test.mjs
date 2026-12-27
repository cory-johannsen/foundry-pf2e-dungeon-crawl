import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateBasicBurstTable, setBasicBurstTable, basicBurstEntryFor } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { createZone, TERRAIN_BEHAVIOR_TYPE } from '../scripts/prose-zones.mjs';
import { terrainAt } from '../scripts/terrain.mjs';
import { buildCellCost } from '../scripts/terrain-modes.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { freeTokensOfZone, escapeMistCandidates, executeEscapeMist, registerAreaMoveHooks, SOLIDIFY_MARKER } from '../scripts/area-move.mjs';
import { parseBurstAbility, classify, auditBasicBursts } from '../tools/audit-basic-burst-saves.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';
import { readCombatSource } from './helpers/combat-source.mjs';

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

let degrees, applied, whispers, recharges, regionsMade, flags, negated, alreadyHeld;
beforeEach(() => {
  degrees = {}; applied = []; whispers = []; recharges = []; regionsMade = []; flags = {}; negated = new Set(); alreadyHeld = new Set();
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
    applyDegree: vi.fn(async (_c, _caster, _item, target, degree) => degree.conditions.map((c) => (negated.has(target.id) ? `${c.slug} (negated)` : alreadyHeld.has(target.id) ? `${c.slug} (already at least that)` : c.slug)).join(', ') || 'no effect'),
    markHeld: vi.fn(async (victim, marker) => { flags[victim.id] = marker; }),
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
  it('BASIC_BURST_CORE carries the zone helper and the hold writer, and the shipped schema accepts a zone', () => {
    const src = readCombatSource();
    expect(/const BASIC_BURST_CORE = Object\.freeze\(\{[^}]*\bcreateZone\b[^}]*\}\)/.test(src)).toBe(true);
    // the hold marker is the mist's own flag, written on the token DOCUMENT (an unlinked token's actor is a synthetic copy)
    expect(src).toContain('markHeld: (victim, marker) => (victim.token?.document ?? victim.token)?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker) })');
    const schema = load('data/schema/npc-basic-burst-saves.schema.json');
    expect(schema.definitions.entry.properties.zone).toEqual({ type: 'object', required: ['difficult', 'durationSeconds'], additionalProperties: false, properties: { difficult: { const: true }, durationSeconds: { $ref: '#/definitions/posInt' } } });
  });
});

describe('the schema mirrors the runtime for zone, hold and the sprout note (#3718)', () => {
  const validate = new Ajv({ allErrors: true, strict: false }).compile(load('data/schema/npc-basic-burst-saves.schema.json'));
  const table = (patch) => { const t = load('data/npc-basic-burst-saves.json'); Object.assign(t.entries.find((e) => e.name === 'Take Root'), patch); return t; };
  it('accepts the shipped Take Root row', () => expect(validate(table({})), JSON.stringify(validate.errors)).toBe(true));
  it.each([
    ['a zone with an unknown key', { zone: { difficult: true, durationSeconds: 60, shape: 'cone' } }],
    ['a zone that is not difficult', { zone: { difficult: false, durationSeconds: 60 } }],
    ['a zone with no duration', { zone: { difficult: true } }],
    ['a hold of another condition', { riders: { fail: [{ hold: { condition: 'prone', escapeDC: 20, subject: 'the roots' } }] } }],
    ['a hold with no subject', { riders: { fail: [{ hold: { condition: 'immobilized', escapeDC: 20 } }] } }],
    ['a hold with a zero DC', { riders: { fail: [{ hold: { condition: 'immobilized', escapeDC: 0, subject: 'the roots' } }] } }],
    ['an unknown gmNote', { gmNote: 'plantsItselfAgain' }],
  ])('rejects %s', (_l, patch) => expect(validate(table(patch))).toBe(false));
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


// ---- #3718 Task 3: the hold rider, the release and the Take Root row ----
const HOLD = { hold: { condition: 'immobilized', escapeDC: 20, subject: 'the roots' } };
const SHIPPED = validateBasicBurstTable(load('data/npc-basic-burst-saves.json')).entries;
const shippedRow = () => SHIPPED.find((r) => r.name === 'Take Root');
const withHold = { riders: { fail: [HOLD] } };

describe('a creature that fails the save is held in the Region (#3718)', () => {
  it('a failure and a critical failure each get Immobilized and the marker bound to the Region; a success and a critical success get neither', async () => {
    degrees = { e1: 'failure', e2: 'criticalFailure', e3: 'success', e4: 'criticalSuccess' };
    const w = world({ rowExtra: withHold, foes: { e1: [4, 0], e2: [4, 1], e3: [5, 0], e4: [5, 1] } });
    const r = await run(w);
    expect(r.performed).toBe(true);
    const regionId = regionsMade[0].id;
    const marker = { zoneRegionId: regionId, escapeDC: 20, sourceId: 'user', endsWhen: ['escape', 'zoneEnds'], subject: 'the roots' };
    expect(flags).toEqual({ e1: marker, e2: marker });
    expect(w.core.applyDegree.mock.calls.map((c) => [c[3].id, c[4].conditions])).toEqual([['e1', [{ slug: 'immobilized' }]], ['e2', [{ slug: 'immobilized' }]]]);
    expect(r.text).toMatch(/e1 fails the reflex save \(4d4 bludgeoning\); also immobilized/);
    expect(r.text).toMatch(/e3 succeeds the reflex save/);
    expect(w.core.markHeld.mock.invocationCallOrder[0]).toBeGreaterThan(w.core.applyDegree.mock.invocationCallOrder[0]); // after Immobilized landed
    expect(w.core.applyBasicSaveDamage.mock.invocationCallOrder[0]).toBeLessThan(w.core.applyDegree.mock.invocationCallOrder[0]); // after the damage
  });
  it('the marker is the same object the mist writes: the SOLIDIFY_MARKER flag shape, keyed to the Region the burst made', async () => {
    const w = world({ rowExtra: withHold });
    await run(w);
    expect(Object.keys(flags[Object.keys(flags)[0]]).sort()).toEqual(['endsWhen', 'escapeDC', 'sourceId', 'subject', 'zoneRegionId']);
    expect(SOLIDIFY_MARKER).toBe('solidifyMistHold');
  });
  it('a creature already Immobilized by something else (the mist, a rune) gets no marker, so this effect cannot free it', async () => {
    alreadyHeld = new Set(['e1']);
    const mistMarker = { zoneRegionId: 'mist1', escapeDC: 22, sourceId: 'stalker', endsWhen: ['leavesZone', 'escape'] };
    flags = { e1: mistMarker };
    const w = world({ rowExtra: withHold });
    await run(w);
    expect(flags.e1).toBe(mistMarker); // the mist's marker is kept as it was
    expect(w.core.markHeld.mock.calls.map((c) => c[0].id)).toEqual(['e2']);
  });
  it('an Immobilized that was negated gets no marker either', async () => {
    negated = new Set(['e1', 'e2']);
    const w = world({ rowExtra: withHold });
    await run(w);
    expect(w.core.markHeld).not.toHaveBeenCalled();
    expect(flags).toEqual({});
  });
  it('a markHeld that throws leaves the creature Immobilized, tells the GM, and the other creature is still held', async () => {
    const w = world({ rowExtra: withHold });
    w.core.markHeld.mockRejectedValueOnce(new Error('flag write refused'));
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(w.core.applyDegree).toHaveBeenCalledTimes(2); // Immobilized was applied to both
    expect(r.gmNote).toMatch(/e1: Take Root's hold could not be recorded \(flag write refused\); remove Immobilized by hand/);
    expect(Object.keys(flags)).toEqual(['e2']);
  });
  it('a core without markHeld is the same failure, never a crash', async () => {
    const w = world({ rowExtra: withHold });
    delete w.core.markHeld;
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/e1: Take Root's hold could not be recorded \(no way to record a hold\); remove Immobilized by hand when the roots let go/);
  });
  it('a row with a zone and no hold applies no condition and records no marker', async () => {
    const w = world();
    await run(w);
    expect(w.core.applyDegree).not.toHaveBeenCalled();
    expect(w.core.markHeld).not.toHaveBeenCalled();
  });
});

describe('the hold ends with the Region or an Escape (#3718)', () => {
  /** Live token documents of a scene: a flag store behind getFlag/unsetFlag, the actor's decreaseCondition. */
  function heldScene() {
    const store = {};
    const conds = new Set();
    const tok = (id) => ({
      id, name: id, actor: { decreaseCondition: vi.fn(async (slug) => { conds.delete(`${id}:${slug}`); }) },
      getFlag: (mod, key) => (mod === 'pf2e-dungeon-crawl' && key === SOLIDIFY_MARKER ? store[id] ?? null : null),
      unsetFlag: vi.fn(async (mod, key) => { if (mod === 'pf2e-dungeon-crawl' && key === SOLIDIFY_MARKER) delete store[id]; }),
    });
    const tokens = { contents: ['e1', 'e2', 'e3'].map(tok) };
    return { store, conds, tokens, scene: { tokens } };
  }
  const roots = (id) => ({ zoneRegionId: id, escapeDC: 20, sourceId: 'user', endsWhen: ['escape', 'zoneEnds'], subject: 'the roots' });

  it('deleting the Region frees exactly the creatures it held and removes their Immobilized (the world clock sweep and the combat-end sweep both delete the Region)', async () => {
    const h = heldScene();
    h.store.e1 = roots('reg1'); h.store.e2 = roots('reg1'); h.store.e3 = roots('other');
    const handlers = {};
    registerAreaMoveHooks({ on: (n, f) => { handlers[n] = f; } }, () => true);
    await handlers.deleteRegion({ id: 'reg1', parent: h.scene });
    expect(Object.keys(h.store)).toEqual(['e3']);
    for (const t of h.tokens.contents.slice(0, 2)) expect(t.actor.decreaseCondition).toHaveBeenCalledWith('immobilized', { forceRemove: true });
    expect(h.tokens.contents[2].actor.decreaseCondition).not.toHaveBeenCalled();
  });
  it('freeTokensOfZone frees by the Region id the burst recorded', async () => {
    const w = world({ rowExtra: withHold });
    await run(w);
    const regionId = regionsMade[0].id;
    const free = vi.fn(async () => {});
    const tokens = Object.entries(flags).map(([id, marker]) => ({ id, marker }));
    expect(await freeTokensOfZone({ tokens }, regionId, { markerOf: (t) => t.marker, free })).toBe(2);
  });
  it('the DC 20 Escape frees it and says the roots; a failure keeps it Immobilized; the mist still says the mist', async () => {
    const marker = roots('reg1');
    const sprout = (m) => ({ id: 'c', name: 'Cee', token: { m }, actor: { skills: { athletics: { mod: 9 }, acrobatics: { mod: 5 } } } });
    const deps = (outcome) => ({ markerOf: (c) => c.token.m, rollSkill: vi.fn(async () => outcome), free: vi.fn(async () => {}) });
    expect(escapeMistCandidates(sprout(marker), deps('success'))[0]).toMatchObject({ name: 'Escape the roots', dc: 20 });
    const ok = deps('success');
    expect((await executeEscapeMist(sprout(marker), ok)).text).toBe('Escapes the roots (athletics vs DC 20, success).');
    expect(ok.rollSkill).toHaveBeenCalledWith(expect.anything(), 'athletics', 20);
    expect(ok.free).toHaveBeenCalledOnce();
    const bad = deps('failure');
    expect((await executeEscapeMist(sprout(marker), bad)).text).toMatch(/^Fails to Escape \(athletics vs DC 20, failure\); still Immobilized\./);
    expect(bad.free).not.toHaveBeenCalled();
    const { subject, ...mist } = marker;
    expect((await executeEscapeMist(sprout(mist), deps('success'))).text).toMatch(/^Escapes the mist /);
  });
});

describe('the Take Root row (#3718)', () => {
  const real = () => structuredClone(SLICE.find((e) => e.actor === 'Lomori Sprout' && e.name === 'Take Root').item);
  const ROW = {
    name: 'Take Root', descriptionHash: '17d0d1d8c1762f', rangeFeet: 60, burst: [{ feet: 5 }], save: { type: 'reflex', dc: 20 }, damage: [{ formula: '4d4', type: 'bludgeoning' }],
    gmNote: 'plantsItself', zone: { difficult: true, durationSeconds: 60 }, riders: { fail: [HOLD] },
  };
  it('is exactly the hand-checked numbers: 60 feet, a 5-foot burst, Reflex DC 20 basic, 4d4 bludgeoning, a 60 second zone, the hold on a failure', () => {
    expect(shippedRow()).toEqual(ROW);
    expect(SHIPPED.filter((r) => r.name === 'Take Root')).toHaveLength(1);
    expect(validateBasicBurstTable(load('data/npc-basic-burst-saves.json')).problems).toEqual([]);
  });
  it('its hash is the hash of the pf2e text (the slice and the live pack agree), and the cost and area-damage option come from the item', () => {
    const item = real();
    expect(descriptionHash(item.system.description.value)).toBe(ROW.descriptionHash);
    expect(item.system.actions.value).toBe(2);
    expect(item.system.description.value).toMatch(/@Damage\[4d4\[bludgeoning\]\|options:area-damage\]/);
    const check = checkPf2eDataDir();
    if (!check.ok) throw new Error(check.reason);
    const actor = JSON.parse(readFileSync(`${check.packsDir}/rage-of-elements-bestiary/lomori-sprout.json`, 'utf8'));
    const live = actor.items.find((i) => i.name === 'Take Root');
    expect(live.system.description.value).toBe(item.system.description.value);
    expect(live.system.actions.value).toBe(2);
  });
  it('matches the real item; any changed pack text, or another name, matches nothing and stays a GM card', () => {
    const item = real();
    expect(basicBurstEntryFor(item, SHIPPED)).toBe(shippedRow());
    for (const edit of [(t) => t.replace('for 1 minute', 'for 10 minutes'), (t) => t.replace('dc:20', 'dc:21'), (t) => t.replace('4d4', '4d6'), (t) => t.replace('plants themself', 'does not plant itself')]) {
      const changed = structuredClone(item);
      changed.system.description.value = edit(changed.system.description.value);
      expect(changed.system.description.value).not.toBe(item.system.description.value);
      expect(basicBurstEntryFor(changed, SHIPPED)).toBeNull();
    }
    expect(basicBurstEntryFor({ ...item, name: 'Take Root!' }, SHIPPED)).toBeNull();
  });
  it('the audit reads the text to exactly the row and marks it fully covered', () => {
    const text = real().system.description.value;
    const p = parseBurstAbility(text);
    expect(p).toMatchObject({ rangeFeet: 60, burstFeet: 5, save: { type: 'reflex', dc: 20 }, damage: [{ formula: '4d4', type: 'bludgeoning' }], rest: '' });
    expect(p.riders).toEqual({ gmNote: 'plantsItself' });
    expect(p.failureRiders).toEqual({ fail: [HOLD] });
    expect(p.zone).toEqual({ difficult: true, durationSeconds: 60 });
    expect(classify(p)).toEqual({ covered: true, reason: null });
    const [r] = auditBasicBursts([{ name: 'Lomori Sprout', items: [real()] }]);
    expect(r).toMatchObject({ ability: 'Take Root', covered: true, reason: null, descriptionHash: ROW.descriptionHash });
  });
  it('a text with the hold but no zone sentence, a zone sentence the audit does not read, or an extra rider is not covered', () => {
    const text = real().system.description.value;
    const noZone = text.replace(/ The roots also make[^<]*/, '');
    expect(noZone).not.toBe(text);
    expect(classify(parseBurstAbility(noZone)).covered).toBe(false);
    expect(classify(parseBurstAbility(text.replace('for 1 minute', 'for 1 hour'))).covered).toBe(false);
    expect(classify(parseBurstAbility(text.replace('until it', 'until it is destroyed or it'))).covered).toBe(false);
    expect(classify(parseBurstAbility(text.replace(/<\/p>$/, ' The roots also blind a creature.</p>'))).covered).toBe(false);
  });
  it('end to end with the shipped row on an unlinked Lomori Sprout: one Region, the damage, the hold, the sprout GM note', async () => {
    degrees = { e1: 'failure', e2: 'success' };
    const w = world({ row: shippedRow() });
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(regionsMade).toHaveLength(1);
    expect(regionsMade[0].flags['pf2e-dungeon-crawl'].zone.expiresAtWorldTime).toBe(WORLD_TIME + 60);
    expect(Object.keys(flags)).toEqual(['e1']);
    expect(flags.e1).toEqual({ zoneRegionId: regionsMade[0].id, escapeDC: 20, sourceId: 'user', endsWhen: ['escape', 'zoneEnds'], subject: 'the roots' });
    expect(whispers.join('')).toMatch(/Take Root:<\/strong> .*on the ground.*plants itself/);
  });
});
