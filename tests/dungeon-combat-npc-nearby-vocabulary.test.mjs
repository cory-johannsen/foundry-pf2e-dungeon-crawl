// tests/dungeon-combat-npc-nearby-vocabulary.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, nearbyCandidate } from '../scripts/dungeon-combat.mjs';
import { validateNearbyTable, setNearbyTable } from '../scripts/npc-nearby-creature.mjs';

// #1687 Task 3: the nearby-creature abilities are offered exactly when a creature in the right state is
// near enough, against the real pf2e 8.7.2 items (tests/fixtures/npc-nearby-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-nearby-slice.json').entries;
const TABLE = validateNearbyTable(load('data/npc-nearby-creature-abilities.json')).entries;

let nextId = 0;
function realItem(name, actorName) {
  const f = SLICE.find((e) => e.name === name && (!actorName || e.actor === actorName));
  if (!f) throw new Error(`fixture has no ${name}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return { ...item, id, uuid: `Actor.npc1.Item.${id}`, slug: null, system: { ...item.system } };
}

const EFFECT_SLUG = (uuid) => `effect-${uuid.split('.').at(-1)}`;
beforeEach(() => {
  nextId = 0;
  setNearbyTable(TABLE);
  globalThis.fromUuid = vi.fn(async (uuid) => ({ slug: EFFECT_SLUG(uuid), name: 'Effect', system: { rules: [] } }));
  globalThis.game = { time: { worldTime: 1000 } };
});
afterEach(() => {
  setNearbyTable(null);
  delete globalThis.game;
});

function npc({ items = [], hp = 10, maxHp = 20, effects = [], traits = [], rules = [] } = {}) {
  const all = rules.length ? [...items, { type: 'feat', system: { rules } }] : items;
  return {
    type: 'npc', items: all, flags: {},
    itemTypes: { action: items, effect: effects },
    conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp } }, traits: { value: traits } },
  };
}
const cond = (slug, extra = {}) => ({ slug, system: {}, ...extra });
const bleed = () => cond('persistent-damage', { system: { persistent: { damageType: 'bleed' } } });
const fire = () => cond('persistent-damage', { system: { persistent: { damageType: 'fire' } } });
const creature = ({ conditions = [], effects = [], traits = [], hp = 15 } = {}) => ({
  type: 'npc', conditions, itemTypes: { effect: effects }, flags: {}, items: [],
  system: { attributes: { hp: { value: hp, max: 30 } }, traits: { value: traits } },
});
const emotionEffect = () => ({ slug: 'fear-1', system: { traits: { value: ['emotion'] } } });
const AURA = [{ key: 'Aura', radius: 30, slug: 'sanguine-aura' }];

/** others are { id, actor, square, enemy?: true (default), width?, name?, defeated? }. */
function setup(actor, { others = [], agentState = null, round = 2 } = {}) {
  const combatant = { id: 'c1', actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 }, isDefeated: false };
  const tok = (c) => ({
    id: c.id, actor: c.actor, name: c.name ?? c.id, isDefeated: c.defeated ?? false,
    token: { x: c.square * 100, y: 0, width: c.width ?? 1, height: c.width ?? 1, disposition: c.enemy === false ? -1 : 1 },
  });
  const flags = agentState ? { agentTurnState: { combatantId: 'c1', round, turn: 0, mapIncrement: 0, ...agentState } } : {};
  const combat = {
    round, turn: 0,
    scene: { grid: { size: 100, distance: 5 } },
    combatants: [combatant, ...others.map(tok)],
    getFlag: (_m, key) => flags[key],
  };
  return { combat, combatant };
}
const offered = async (actor, opts, remaining = 3) => {
  const { combat, combatant } = setup(actor, opts);
  return computeNpcSelfEntries(combat, combatant, remaining);
};
const nearby = (out) => out.filter((e) => e.family === 'nearbyCreature');

describe('Feed on Despair (#1687)', () => {
  const wisp = (o = {}) => npc({ items: [realItem('Feed on Despair')], ...o });
  const scared = (id = 'f1', square = 3, extra = {}) => ({ id, actor: creature({ conditions: [cond('frightened')] }), square, ...extra });
  it('is offered for a Frightened enemy at 15 ft, as nearbyCreature, targeting it', async () => {
    const actor = wisp();
    const out = await offered(actor, { others: [scared()] });
    expect(out).toEqual([expect.objectContaining({ family: 'nearbyCreature', name: 'Feed on Despair', cost: 1, tier: 2, targetId: 'f1', affectedIds: ['f1'], itemId: actor.itemTypes.action[0].id })]);
    expect(out[0].summary).toEqual(expect.any(String));
    expect(out[0].frequencyLabel).toBe('1/round');
  });
  it('is not offered at 20 ft', async () => {
    expect(await offered(wisp(), { others: [scared('f1', 4)] })).toEqual([]);
  });
  it('is not offered for an ally in the state', async () => {
    expect(await offered(wisp(), { others: [scared('f1', 3, { enemy: false })] })).toEqual([]);
  });
  it('is offered for Drained and Dying enemies, not a healthy one', async () => {
    for (const slug of ['drained', 'dying']) {
      const out = await offered(wisp(), { others: [{ id: 'f1', actor: creature({ conditions: [cond(slug)] }), square: 2 }] });
      expect(nearby(out)).toHaveLength(1);
    }
    expect(await offered(wisp(), { others: [{ id: 'f1', actor: creature(), square: 2 }] })).toEqual([]);
  });
  it('is offered for an enemy under a fear-trait effect', async () => {
    const fearful = { id: 'f1', actor: creature({ effects: [{ slug: 'x', system: { traits: { value: ['fear'] } } }] }), square: 2 };
    expect(nearby(await offered(wisp(), { others: [fearful] }))).toHaveLength(1);
  });
  it('ignores a defeated creature', async () => {
    expect(await offered(wisp(), { others: [scared('f1', 2, { defeated: true })] })).toEqual([]);
  });
  it('is not offered at full HP', async () => {
    expect(await offered(wisp({ hp: 20, maxHp: 20 }), { others: [scared()] })).toEqual([]);
  });
  it('is not offered with its frequency spent, or a cost above actionsRemaining', async () => {
    const spent = npc({ items: [realItem('Feed on Despair')] });
    spent.itemTypes.action[0].system.frequency = { max: 1, per: 'round', value: 0 };
    expect(await offered(spent, { others: [scared()] })).toEqual([]);
    expect(await offered(wisp(), { others: [scared()] }, 0)).toEqual([]);
  });
  it('a large creature whose footprint edge is in range is offered while its centre is not', async () => {
    // a size-2 creature at x=300: its near edge is 15 ft away, its centre 17.5 ft
    const large = { id: 'f1', actor: creature({ conditions: [cond('dying')] }), square: 3, width: 2 };
    expect(nearby(await offered(wisp(), { others: [large] }))).toHaveLength(1);
    expect(await offered(wisp(), { others: [{ ...large, square: 4 }] })).toEqual([]);
  });
  it('a changed description is not offered, and does not fall through', async () => {
    const actor = wisp();
    const item = actor.itemTypes.action[0];
    item.system.description = { value: item.system.description.value.replace('15 feet', '16 feet') };
    expect(await offered(actor, { others: [scared()] })).toEqual([]);
  });
  it('an unloaded table offers nothing', async () => {
    setNearbyTable([]);
    expect(nearby(await offered(wisp(), { others: [scared()] }))).toEqual([]);
  });
});

describe('nearest-match tie-break (#1687)', () => {
  const wisp = () => npc({ items: [realItem('Feed on Despair')] });
  const scared = (id, square, hp) => ({ id, actor: creature({ conditions: [cond('frightened')], hp }), square });
  it('picks the nearest, then the lowest HP, then the lowest id, the same each time', async () => {
    const run = async (others) => {
      const actor = wisp();
      const { combat, combatant } = setup(actor, { others });
      const a = await nearbyCandidate(combat, combatant, actor.itemTypes.action[0]);
      const b = await nearbyCandidate(combat, combatant, actor.itemTypes.action[0]);
      expect(a.hit.id).toBe(b.hit.id);
      return a.hit.id;
    };
    expect(await run([scared('a', 3, 5), scared('b', 2, 25)])).toBe('b');
    expect(await run([scared('a', 3, 25), scared('b', 3, 5)])).toBe('b');
    expect(await run([scared('z', 3, 5), scared('m', 3, 5)])).toBe('m');
    const out = await offered(wisp(), { others: [scared('z', 3, 5), scared('m', 3, 5)] });
    expect(out[0].targetId).toBe('m');
  });
});

describe('Consume Essence (#1687)', () => {
  const sawfly = (o = {}) => npc({ items: [realItem('Consume Essence')], ...o });
  it('is offered next to a wood-trait creature (an ally too), not at 10 ft', async () => {
    const wood = { id: 'w1', actor: creature({ traits: ['wood'] }), square: 1, enemy: false };
    const out = await offered(sawfly(), { others: [wood] });
    expect(out).toEqual([expect.objectContaining({ family: 'nearbyCreature', name: 'Consume Essence', cost: 1, targetId: 'w1' })]);
    expect(await offered(sawfly(), { others: [{ ...wood, square: 2 }] })).toEqual([]);
  });
  it('is offered next to a creature named coiled conifer, and not for one with neither', async () => {
    const sap = { id: 's1', actor: creature(), square: 1, name: 'Coiled Conifer' };
    expect(nearby(await offered(sawfly(), { others: [sap] }))).toHaveLength(1);
    expect(await offered(sawfly(), { others: [{ id: 'x', actor: creature(), square: 1 }] })).toEqual([]);
  });
  it('is not offered at full HP or with the day frequency spent', async () => {
    const wood = { id: 'w1', actor: creature({ traits: ['wood'] }), square: 1 };
    expect(await offered(sawfly({ hp: 20, maxHp: 20 }), { others: [wood] })).toEqual([]);
    const spent = sawfly();
    spent.itemTypes.action[0].system.frequency = { max: 1, per: 'day', value: 0 };
    expect(await offered(spent, { others: [wood] })).toEqual([]);
  });
  it('reports whether the picked target matched by trait or by name only', async () => {
    const actor = sawfly();
    const trait = setup(actor, { others: [{ id: 'w1', actor: creature({ traits: ['wood'] }), square: 1 }] });
    expect((await nearbyCandidate(trait.combat, trait.combatant, actor.itemTypes.action[0])).hit.matchedBy).toBe('trait');
    const sap = setup(actor, { others: [{ id: 's1', actor: creature(), square: 1, name: 'Coiled Conifer' }] });
    expect((await nearbyCandidate(sap.combat, sap.combatant, actor.itemTypes.action[0])).hit.matchedBy).toBe('name');
  });
});

describe('Drink Emotions (#1687)', () => {
  const empath = (o = {}) => npc({ items: [realItem('Drink Emotions')], ...o });
  const feeling = (square = 4) => ({ id: 'f1', actor: creature({ effects: [emotionEffect()] }), square });
  it('is offered for an enemy with an emotion effect within 20 ft', async () => {
    expect(await offered(empath(), { others: [feeling()] })).toEqual([expect.objectContaining({ family: 'nearbyCreature', name: 'Drink Emotions', cost: 1, targetId: null })]);
  });
  it('is not offered at 25 ft, for an ally, without the emotion trait, at full HP, or while its effect is active', async () => {
    expect(await offered(empath(), { others: [feeling(5)] })).toEqual([]);
    expect(await offered(empath(), { others: [{ ...feeling(), enemy: false }] })).toEqual([]);
    expect(await offered(empath(), { others: [{ id: 'f1', actor: creature({ effects: [{ slug: 'y', system: { traits: { value: ['fear'] } } }] }), square: 2 }] })).toEqual([]);
    expect(await offered(empath({ hp: 20, maxHp: 20 }), { others: [feeling()] })).toEqual([]);
    const active = [{ slug: EFFECT_SLUG('Compendium.pf2e.bestiary-effects.Item.wL4QI1h4YvdHoOuG'), system: {} }];
    expect(await offered(empath({ effects: active }), { others: [feeling()] })).toEqual([]);
  });
});

describe('Blood in the Water (#1687)', () => {
  const scout = (o = {}) => npc({ items: [realItem('Blood in the Water')], ...o });
  const bleeding = (square = 6, extra = {}) => ({ id: 'f1', actor: creature({ conditions: [bleed()] }), square, ...extra });
  const fresh = { actionsRemaining: 3, lastAction: null };
  it('is a free action offered at full HP with nothing done yet this turn, targetless', async () => {
    const out = await offered(scout({ hp: 20, maxHp: 20 }), { others: [bleeding()], agentState: fresh }, 3);
    expect(out).toEqual([expect.objectContaining({ family: 'nearbyCreature', name: 'Blood in the Water', cost: 0, targetId: null })]);
  });
  it('is offered with no stored turn state at all (a fresh turn), and for an ally bleeding at 30 ft, not 35', async () => {
    expect(nearby(await offered(scout(), { others: [bleeding(6, { enemy: false })] }))).toHaveLength(1);
    expect(await offered(scout(), { others: [bleeding(7)] })).toEqual([]);
  });
  it('is not offered after a Stride or a Strike, or once any action is spent', async () => {
    const o = { others: [bleeding()] };
    expect(await offered(scout(), { ...o, agentState: { actionsRemaining: 2, lastAction: { type: 'move' } } }, 2)).toEqual([]);
    expect(await offered(scout(), { ...o, agentState: { actionsRemaining: 2, lastAction: { type: 'strike' } } }, 2)).toEqual([]);
    expect(await offered(scout(), { ...o, agentState: { actionsRemaining: 2, lastAction: null } }, 2)).toEqual([]);
  });
  it('is not offered for expired (absent) bleed, persistent fire, or while its effect is active', async () => {
    const o = { agentState: fresh };
    expect(await offered(scout(), { ...o, others: [{ id: 'f1', actor: creature(), square: 2 }] })).toEqual([]);
    expect(await offered(scout(), { ...o, others: [{ id: 'f1', actor: creature({ conditions: [fire()] }), square: 2 }] })).toEqual([]);
    const active = [{ slug: EFFECT_SLUG('Compendium.pf2e.bestiary-effects.Item.gnD8X7SpMaHet941'), system: {} }];
    expect(await offered(scout({ effects: active }), { ...o, others: [bleeding()] })).toEqual([]);
  });
});

describe('Siphon Blood, Turkek (#1687)', () => {
  const turkek = (o = {}) => npc({ items: [realItem('Siphon Blood', 'Turkek')], rules: AURA, ...o });
  const bleeding = (square) => ({ id: 'f1', actor: creature({ conditions: [bleed()] }), square, enemy: false });
  it('is offered for a bleeding creature inside the 30 ft aura, as a 2-action ability', async () => {
    expect(await offered(turkek(), { others: [bleeding(6)] })).toEqual([expect.objectContaining({ family: 'nearbyCreature', name: 'Siphon Blood', cost: 2, targetId: null })]);
  });
  it('is not offered at 35 ft, with no aura rule, at full HP, or with one action left', async () => {
    expect(await offered(turkek(), { others: [bleeding(7)] })).toEqual([]);
    expect(await offered(npc({ items: [realItem('Siphon Blood', 'Turkek')] }), { others: [bleeding(2)] })).toEqual([]);
    expect(await offered(turkek({ hp: 20, maxHp: 20 }), { others: [bleeding(2)] })).toEqual([]);
    expect(await offered(turkek(), { others: [bleeding(2)] }, 1)).toEqual([]);
  });
  it("Junth Rundel's different Siphon Blood is never offered", async () => {
    const junth = npc({ items: [realItem('Siphon Blood', 'Junth Rundel')], rules: AURA });
    expect(nearby(await offered(junth, { others: [bleeding(2)] }))).toEqual([]);
  });
});

// #3234: Feed on Sickness, a live-shaped wisp (itemTypes.condition on the foe, the wisp's own frequency counter).
describe('Feed on Sickness (#3234)', () => {
  const wisp = (o = {}) => npc({ items: [realItem('Feed on Sickness', 'Sicklight Wisp')], ...o });
  const sick = (id = 'f1', square = 3, extra = {}) => ({ id, actor: creature({ conditions: [cond('sickened')] }), square, ...extra });
  it('is offered for a sickened enemy at 15 ft, as nearbyCreature, targeting it, with a 1/round label', async () => {
    const actor = wisp();
    const out = await offered(actor, { others: [sick()] });
    expect(out).toEqual([expect.objectContaining({ family: 'nearbyCreature', name: 'Feed on Sickness', cost: 1, targetId: 'f1', affectedIds: ['f1'], itemId: actor.itemTypes.action[0].id })]);
    expect(out[0].frequencyLabel).toBe('1/round');
  });
  it('is offered at 10 ft, not at 20 ft, not with no sickened enemy, not for a sickened ally', async () => {
    expect(nearby(await offered(wisp(), { others: [sick('f1', 2)] }))).toHaveLength(1);
    expect(await offered(wisp(), { others: [sick('f1', 4)] })).toEqual([]);
    expect(await offered(wisp(), { others: [{ id: 'f1', actor: creature({ conditions: [cond('frightened')] }), square: 2 }] })).toEqual([]);
    expect(await offered(wisp(), { others: [sick('f1', 2, { enemy: false })] })).toEqual([]);
  });
  it('is not offered with its once-per-round frequency spent', async () => {
    const spent = wisp();
    spent.itemTypes.action[0].system.frequency = { max: 1, per: 'round', value: 0 };
    expect(await offered(spent, { others: [sick()] })).toEqual([]);
  });
  it('Obvious Flattery (the stooge) is never offered, even with an ally who just hit', async () => {
    const stooge = npc({ items: [realItem('Obvious Flattery', 'Spriggan Stooge')] });
    expect(nearby(await offered(stooge, { others: [{ id: 'a1', actor: creature(), square: 1, enemy: false }] }))).toEqual([]);
  });
});
