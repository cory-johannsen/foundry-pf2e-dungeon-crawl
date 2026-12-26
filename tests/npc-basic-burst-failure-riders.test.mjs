import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateBasicBurstTable, setBasicBurstTable, basicBurstEntryFor } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { escapeMarkerOf } from '../scripts/flash-web.mjs';
import { escapeWebCandidates } from '../scripts/flash-web.mjs';

// #3649: the executor applies a creature's failure riders after its own damage, from its own save degree, for the real pack items.
// Live shapes as in tests/npc-basic-burst-riders.test.mjs: a troop actor is one combatant, the core's degree applier is applyNpcAbilityDegree(combat, caster,
// item, target, degree) and returns the card text of what it applied.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const TABLE = validateBasicBurstTable(load('data/npc-basic-burst-saves.json')).entries;
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const sliceItem = (actor, name) => structuredClone(SLICE.find((e) => e.actor === actor && e.name === name).item);
const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;

let degrees, applied, degreeCalls, persistentCalls, whispers, created;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  degrees = {}; applied = []; degreeCalls = []; persistentCalls = []; whispers = []; created = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; created.push(formula); }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; }
    async toMessage() {}
  }] } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; });

const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, actor: { id, name: id, type: 'npc', system: { traits: { value: ['humanoid'] } }, saves: { reflex: {}, fortitude: {}, will: {} } }, token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: 0 } });

function world({ actor, name, foes = { e1: [4, 0], e2: [4, 1] }, degreeSays = (d) => d.conditions.map((c) => c.slug).concat(d.penalties.map(() => 'speed penalty')).join(', ') }) {
  const item = { ...sliceItem(actor, name), id: 'burst', slug: name.toLowerCase().replace(/\W+/g, '-'), uuid: 'Actor.user.Item.burst', toMessage: vi.fn(async () => {}) };
  const user = mk('user', 0, 0);
  user.actor.items = [item];
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy));
  const combat = { id: 'cb', round: 3, scene: { grid: { size: G, distance: 5 } }, combatants: [user, ...foeCs], getFlag: () => undefined };
  const core = {
    combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => []), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, _a, radius) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })), affectedAllies: [] }))),
    rollSaveWithReactions: vi.fn(async (_c, _caster, victim) => degrees[victim.id] ?? 'failure'),
    saveAreaFor: vi.fn(() => ({})),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { applied.push({ target: target.id, outcome, formula: roll.formula }); }),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [],
    isAbilityRecharged: vi.fn(() => true), setAbilityRecharge: vi.fn(async () => {}), whisperGmContent: vi.fn(async (h) => { whispers.push(h); }), strideByPosture: vi.fn(),
    applyDegree: vi.fn(async (_c, _caster, _item, target, degree) => { degreeCalls.push({ target: target.id, degree }); return degreeSays(degree); }),
    addPersistentDamage: vi.fn(async (actor, p) => { persistentCalls.push({ actor: actor.id, ...p }); }),
  };
  return { combat, user, item, core };
}
const offer = async (w) => (await basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item, TABLE), 3, w.core))[0];
const run = async (w) => executeBasicBurst(w.combat, w.user, w.item, await offer(w), w.core);

const IMPALING = ['Vordine Legion', 'Impaling Barrage'];
describe('Impaling Barrage: Clumsy until the legion\'s next turn (#3649)', () => {
  it('a failure gets Clumsy 1, a critical failure Clumsy 2 only, a success nothing; each to its own creature after its damage', async () => {
    degrees = { e1: 'failure', e2: 'criticalFailure' };
    const w = world({ actor: IMPALING[0], name: IMPALING[1] });
    const r = await run(w);
    expect(r.performed).toBe(true);
    const by = Object.fromEntries(degreeCalls.map((c) => [c.target, c.degree.conditions]));
    expect(by.e1).toEqual([{ slug: 'clumsy', value: 1, durationSeconds: 'actorNextTurnStart' }]);
    expect(by.e2).toEqual([{ slug: 'clumsy', value: 2, durationSeconds: 'actorNextTurnStart' }]);
    expect(r.text).toMatch(/e1 fails the reflex save \(4d8 piercing\); also clumsy/);
    const order = [...w.core.applyBasicSaveDamage.mock.invocationCallOrder, ...w.core.applyDegree.mock.invocationCallOrder];
    expect(Math.min(...w.core.applyDegree.mock.invocationCallOrder)).toBeGreaterThan(w.core.applyBasicSaveDamage.mock.invocationCallOrder[0]);
    expect(order.length).toBe(4);
  });
  it('a success and a critical success take no rider', async () => {
    degrees = { e1: 'success', e2: 'criticalSuccess' };
    const w = world({ actor: IMPALING[0], name: IMPALING[1] });
    await run(w);
    expect(w.core.applyDegree).not.toHaveBeenCalled();
  });
  it('the immunity the applier reports is on the card; a throwing applier is a note and the other creature still gets its rider', async () => {
    const w = world({ actor: IMPALING[0], name: IMPALING[1], degreeSays: () => 'clumsy 1 (negated)' });
    expect((await run(w)).text).toMatch(/clumsy 1 \(negated\)/);
    const t = world({ actor: IMPALING[0], name: IMPALING[1] });
    t.core.applyDegree.mockRejectedValueOnce(new Error('boom'));
    const r = await run(t);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/e1: Impaling Barrage's conditions could not be applied/);
    expect(t.core.applyDegree).toHaveBeenCalledTimes(2);
  });
});

describe('Exploding Red Breath: persistent fire on a failure (#3649)', () => {
  const EXPLODING = ['Underworld Dragon (Young)', 'Exploding Red Breath'];
  it('applies the 1d6 persistent fire to a failure and a critical failure, never to a success; the recharge is still written once', async () => {
    degrees = { e1: 'failure', e2: 'success' };
    const w = world({ ...{ actor: EXPLODING[0], name: EXPLODING[1] }, foes: { e1: [4, 0], e2: [4, 1], e3: [5, 0] } });
    degrees.e3 = 'criticalFailure';
    const r = await run(w);
    expect(persistentCalls).toEqual([{ actor: 'e1', formula: '1d6', type: 'fire' }, { actor: 'e3', formula: '1d6', type: 'fire' }]);
    expect(r.text).toMatch(/e1 fails the reflex save[^;]*; also 1d6 persistent fire/);
    expect(w.core.setAbilityRecharge).toHaveBeenCalledTimes(1);
  });
  it('a failing persistent application is a note and the others still apply', async () => {
    const w = world({ actor: EXPLODING[0], name: EXPLODING[1] });
    w.core.addPersistentDamage.mockRejectedValueOnce(new Error('no condition'));
    const r = await run(w);
    expect(r.gmNote).toMatch(/1d6 persistent fire from Exploding Red Breath could not be applied/);
    expect(persistentCalls).toHaveLength(1);
  });
});

describe('Stop Where You Are: the Speeds penalty, Immobilized on a critical failure (#3649)', () => {
  const STOP = ['Dottari Excruciator Division', 'Stop Where You Are'];
  it('a failure gets the penalty only; a critical failure the penalty and Immobilized with no duration', async () => {
    degrees = { e1: 'failure', e2: 'criticalFailure' };
    const w = world({ actor: STOP[0], name: STOP[1], foes: { e1: [4, 0], e2: [4, 1] } });
    await run(w);
    const by = Object.fromEntries(degreeCalls.map((c) => [c.target, c.degree]));
    expect(by.e1.penalties).toEqual([{ type: 'circumstance', value: -10, selectors: ['all-speeds'], durationSeconds: 6 }]);
    expect(by.e1.conditions).toEqual([]);
    expect(by.e2.penalties).toHaveLength(1);
    expect(by.e2.conditions).toEqual([{ slug: 'immobilized' }]); // #3828: the escape DC rides beside the condition, never inside it
  });
});

describe('Stop Where You Are: the Escape the text names is recorded (#3828)', () => {
  const STOP = ['Dottari Excruciator Division', 'Stop Where You Are'];
  // The live shape: the actor lists its condition items in itemTypes.condition, getCondition(slug) finds one, the module's record effect is an
  // item in itemTypes.effect carrying flags['pf2e-dungeon-crawl'].endedBy, and the core's createEffect adds it (createTimedEffectFromRules).
  function holdable(victim, { immune = false, already = false } = {}) {
    const conds = already ? [{ id: 'old-imm', slug: 'immobilized' }] : [];
    const effects = [];
    victim.actor.itemTypes = { condition: conds, effect: effects };
    victim.actor.getCondition = (slug) => conds.find((c) => c.slug === slug) ?? null;
    return { conds, effects, immune };
  }
  function wire(w, victims, { immune = false } = {}) {
    w.core.applyDegree = vi.fn(async (_c, _caster, _item, target, degree) => {
      degreeCalls.push({ target: target.id, degree });
      const st = victims[target.id];
      if (!immune) for (const c of degree.conditions) st.conds.push({ id: `c-${target.id}-${c.slug}`, slug: c.slug });
      return degree.conditions.map((c) => c.slug).join(', ');
    });
    w.core.createEffect = vi.fn(async (_c, item, target, rules, seconds, opts) => {
      victims[target.id].effects.push({ id: `fx-${target.id}`, name: opts.name, flags: opts.flags, isExpired: false });
      return victims[target.id].effects.at(-1);
    });
  }
  it('a critical failure that lands Immobilized leaves one ended-by record with the text\'s DC 25, and the creature then has an Escape candidate', async () => {
    degrees = { e1: 'criticalFailure', e2: 'failure' };
    const w = world({ actor: STOP[0], name: STOP[1] });
    const victims = { e1: holdable(w.combat.combatants[1]), e2: holdable(w.combat.combatants[2]) };
    wire(w, victims);
    await run(w);
    expect(w.core.createEffect).toHaveBeenCalledTimes(1);
    const [, , target, rules, seconds, opts] = w.core.createEffect.mock.calls[0];
    expect(target.id).toBe('e1');
    expect(rules).toEqual([]);
    expect(seconds).toBeNull();
    const rec = opts.flags['pf2e-dungeon-crawl'].endedBy;
    expect(rec).toMatchObject({ sourceAbility: 'Stop Where You Are', escape: { dc: 25 }, interact: null, grantedItemIds: ['c-e1-immobilized'], outcome: 'criticalFailure' });
    expect(rec.source).toMatchObject({ combatantId: 'user', itemName: 'Stop Where You Are' });
    expect(opts.flags['pf2e-dungeon-crawl'].agentSelfEffect).toBe(true);
    expect(victims.e2.effects).toEqual([]); // a mere failure: the penalty only
    // the existing Escape machinery reads that record: the candidate carries the text's DC
    const marker = escapeMarkerOf(w.combat.combatants[1].actor);
    expect(marker).toMatchObject({ escapeDC: 25 });
    const cands = escapeWebCandidates(w.combat.combatants[1], { markerOf: (c) => escapeMarkerOf(c.actor) });
    expect(cands).toHaveLength(1);
    expect(cands[0]).toMatchObject({ type: 'escapeWeb', dc: 25 });
  });
  it('no record when the creature did not gain the condition (immune) or already had Immobilized from another source', async () => {
    degrees = { e1: 'criticalFailure', e2: 'criticalFailure' };
    const w = world({ actor: STOP[0], name: STOP[1] });
    const victims = { e1: holdable(w.combat.combatants[1], { immune: true }), e2: holdable(w.combat.combatants[2], { already: true }) };
    wire(w, victims, { immune: true });
    await run(w);
    expect(w.core.createEffect).not.toHaveBeenCalled();
  });
  it('a core with no createEffect is a GM note naming the DC, and the other creature still gets its rider', async () => {
    degrees = { e1: 'criticalFailure', e2: 'criticalFailure' };
    const w = world({ actor: STOP[0], name: STOP[1] });
    const victims = { e1: holdable(w.combat.combatants[1]), e2: holdable(w.combat.combatants[2]) };
    wire(w, victims);
    delete w.core.createEffect;
    const r = await run(w);
    expect(r.gmNote).toMatch(/e1: .*Immobilized.*Escape \(DC 25\)/);
    expect(degreeCalls).toHaveLength(2);
  });
  it('a throwing createEffect is a note and never stops the other creature', async () => {
    degrees = { e1: 'criticalFailure', e2: 'criticalFailure' };
    const w = world({ actor: STOP[0], name: STOP[1] });
    const victims = { e1: holdable(w.combat.combatants[1]), e2: holdable(w.combat.combatants[2]) };
    wire(w, victims);
    w.core.createEffect.mockRejectedValueOnce(new Error('boom'));
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/e1: .*Escape/);
    expect(w.core.createEffect).toHaveBeenCalledTimes(2);
  });
});

describe('Tremor and Admonishing Hymn (#3649)', () => {
  it('Tremor: Prone on a critical failure only, and the terrain whisper goes to the GM naming radius, centre and duration', async () => {
    degrees = { e1: 'failure', e2: 'criticalFailure' };
    const w = world({ actor: 'Mountain Guardian', name: 'Tremor', foes: { e1: [3, 0], e2: [3, 1] } });
    await run(w);
    expect(degreeCalls.map((c) => [c.target, c.degree.conditions.map((x) => x.slug)])).toEqual([['e2', ['prone']]]);
    expect(whispers).toHaveLength(1);
    expect(whispers[0]).toMatch(/10-foot burst around e\d is difficult terrain until the start of user's next turn/);
  });
  it('Admonishing Hymn: Deafened for 1 minute (60 s) on a critical failure only', async () => {
    degrees = { e1: 'failure', e2: 'criticalFailure' };
    const w = world({ actor: 'Angelic Chorus', name: 'Admonishing Hymn', foes: { e1: [8, 0], e2: [8, 1] } });
    await run(w);
    expect(degreeCalls.map((c) => [c.target, c.degree.conditions])).toEqual([['e2', [{ slug: 'deafened', durationSeconds: 60 }]]]);
  });
});

describe('a selfHpLoss rider (#3649)', () => {
  const withLoss = () => {
    const w = world({ actor: IMPALING[0], name: IMPALING[1] });
    const row = structuredClone(TABLE.find((r) => r.name === 'Impaling Barrage'));
    row.riders = { criticalFailure: [{ selfHpLoss: { formula: '1d4' } }] };
    setBasicBurstTable([row]);
    globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 3; return this; } };
    return w;
  };
  afterEach(() => { delete globalThis.Roll; });
  it('is rolled once and taken by the user once, however many victims critically failed', async () => {
    degrees = { e1: 'criticalFailure', e2: 'criticalFailure' };
    const w = withLoss();
    w.core.applyHpLoss = vi.fn(async () => {});
    const r = await run(w);
    expect(w.core.applyHpLoss).toHaveBeenCalledTimes(1);
    expect(w.core.applyHpLoss).toHaveBeenCalledWith(w.combat, w.user, 3);
    expect(r.text).toMatch(/user loses 3 Hit Points/);
  });
  it('is not taken when nobody critically failed, and without a core route it is a GM note, not a silent loss', async () => {
    degrees = { e1: 'failure', e2: 'success' };
    const w = withLoss();
    w.core.applyHpLoss = vi.fn();
    await run(w);
    expect(w.core.applyHpLoss).not.toHaveBeenCalled();
    degrees = { e1: 'criticalFailure' };
    const n = withLoss();
    const r = await run(n);
    expect(r.gmNote).toMatch(/loses 3 Hit Points after Impaling Barrage; apply it by hand/);
  });
});

describe('the existing rows and changed texts (#3649)', () => {
  it('a row with no riders calls neither applier; a changed pack text disables a rider row', async () => {
    const w = world({ actor: 'Orc Skullcrushers', name: 'Sacred Salvo' });
    await run(w);
    expect(w.core.applyDegree).not.toHaveBeenCalled();
    expect(w.core.addPersistentDamage).not.toHaveBeenCalled();
    const item = sliceItem(IMPALING[0], IMPALING[1]);
    item.system.description.value = item.system.description.value.replace('Clumsy 1', 'Clumsy 2');
    expect(basicBurstEntryFor(item, TABLE)).toBeNull();
  });
});
