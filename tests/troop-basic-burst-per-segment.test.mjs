import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateBasicBurstTable, setBasicBurstTable } from '../scripts/npc-basic-burst.mjs';
import { executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';

// #4383: the reviewed basic-save burst (#3481) against a TROOP target saves once per caught segment. The placement records `segmentTokenIds`; the executor fans the troop out to
// one victim per recorded segment, each rolling its own save (through its own segment actor) and taking its own damage application.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const TABLE = validateBasicBurstTable(load('data/npc-basic-burst-saves.json')).entries;
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const G = 100;
const THRESHOLDS = [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }];

let saves; let applied;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  saves = []; applied = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; }
    async toMessage() {}
  }] } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); });

const token = (id, gx, gy, extra = {}) => ({ id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition: 0, ...extra });
const mkActor = (id, traits, type = 'npc') => ({ id, type, name: id, system: { traits: { value: traits }, attributes: { hp: { value: 100, max: 100 } } }, itemTypes: { effect: [] }, saves: { reflex: { roll: vi.fn() }, fortitude: { roll: vi.fn() }, will: { roll: vi.fn() } } });
const mk = (id, gx, gy, traits = ['humanoid']) => ({ id, name: id, isDefeated: false, actor: mkActor(id, traits), token: token(id, gx, gy) });

function world({ record = true } = {}) {
  const real = structuredClone(SLICE.find((e) => e.name === 'Sacred Salvo').item);
  const item = { ...real, id: 'salvo', uuid: 'Actor.troop.Item.salvo', slug: 'sacred-salvo', traits: new Set(real.system.traits.value), toMessage: vi.fn(async () => {}) };
  const user = mk('troop', 0, 0, ['humanoid', 'orc', 'troop']);
  user.actor.system.attributes.hp = { value: 120, max: 120, thresholds: THRESHOLDS };
  user.actor.items = [item];
  user.tokens = [user.token];
  // the foe is a live-shaped two-segment troop: own token + one more scene token of the troop, each segment its own synthetic actor
  const foe = mk('foeT', 3, 0, ['humanoid', 'troop']);
  foe.actor.system.attributes.hp = { value: 120, max: 120, thresholds: THRESHOLDS };
  const seg2Actor = mkActor('foeT-s2', ['humanoid', 'troop']);
  seg2Actor.system.attributes.hp = foe.actor.system.attributes.hp;
  const t2 = token('foeT-s2', 3, 2, { actor: seg2Actor, flags: { pf2e: { troop: { id: 'tr', linked: false } } } });
  foe.token.actor = foe.actor; foe.token.flags = { pf2e: { troop: { id: 'tr', linked: false } } };
  foe.flags = { pf2e: { troop: 'tr' } };
  foe.tokens = [foe.token, foe.token, t2];
  foe.actor.otherSegments = [seg2Actor]; seg2Actor.otherSegments = [foe.actor];
  const solo = mk('solo', 2, 0);
  const combat = { id: 'cb', scene: { grid: { size: G, distance: 5 } }, combatants: [user, foe, solo] };
  const core = {
    combatantTargets: vi.fn(() => [foe, solo]),
    combatantAllies: vi.fn(() => []),
    pf2eDistanceFeet: vi.fn(() => 5),
    computeAreaPlacements: vi.fn(async (_c, centers) => centers.map((c) => ({
      centerType: c.centerType, centerId: c.centerId,
      affected: [{ id: 'foeT', name: 'foeT', ...(record ? { segmentTokenIds: [foe.token.id, t2.id] } : {}) }, { id: 'solo', name: 'solo' }],
      affectedAllies: [],
    }))),
    rollSaveWithReactions: vi.fn(async (_c, caster, victim, type, dc) => { saves.push({ victim: victim.id, actor: victim.actor.id, token: victim.token.id, type, dc }); return 'failure'; }),
    saveAreaFor: vi.fn((_c, _caster, shape, ctx) => ({ origin: ctx.centerId, shape })),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { applied.push({ target: target.id, actor: target.actor.id }); }),
    actionItemSlug: (i) => i.slug ?? null,
    featGatingTraits: (i) => [...(i.traits ?? [])],
  };
  return { combat, user, item, core, foe, solo };
}
const run = (w) => executeBasicBurst(w.combat, w.user, w.item, { itemId: 'salvo', targetId: 'solo', cost: 3, centerType: 'opponent', centerId: 'solo' }, w.core);

describe('the reviewed basic burst saves once per caught troop segment (#4383)', () => {
  it('a recorded two-segment troop rolls two saves, one per segment actor, and takes two damage applications; a non-troop still one', async () => {
    const w = world();
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(saves.filter((s) => s.victim === 'foeT').map((s) => s.token)).toEqual(['t-foeT', 't-foeT-s2']);
    expect(saves.filter((s) => s.victim === 'foeT').map((s) => s.actor)).toEqual(['foeT', 'foeT-s2']);
    expect(applied.filter((a) => a.target === 'foeT')).toHaveLength(2);
    expect(saves.filter((s) => s.victim === 'solo')).toHaveLength(1);
  });
  it('the result text names each segment and lists the troop once in damagedIds', async () => {
    const r = await run(world());
    expect(r.text).toMatch(/segment 1 of 2: foeT/);
    expect(r.text).toMatch(/segment 2 of 2: foeT/);
    expect(r.damagedIds.filter((id) => id === 'foeT')).toHaveLength(1);
  });
  it('without a recorded segment (a placement from before) the troop is one victim, as it was', async () => {
    const w = world({ record: false });
    await run(w);
    expect(saves.filter((s) => s.victim === 'foeT')).toHaveLength(1);
  });
});
