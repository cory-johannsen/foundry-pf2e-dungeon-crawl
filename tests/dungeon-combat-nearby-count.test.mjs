import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, nearbyCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { validateNearbyTable, setNearbyTable } from '../scripts/npc-nearby-creature.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #2033: Feed on Sorrow offered and executed by the live count of enemies with one of eleven conditions,
// against the real pf2e 8.7.2 Popobawa and Ndede items (same hash as the packs: 0dc7ea0fa9a639).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-nearby-slice.json').entries;
const TABLE = validateNearbyTable(load('data/npc-nearby-creature-abilities.json')).entries;

beforeEach(() => {
  installGlobals();
  setNearbyTable(TABLE);
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula) || 9; return this; }
    async toMessage() {}
  };
});
afterEach(() => { setNearbyTable(null); });

function actorOf(id, { type = 'npc', hp = 30, max = 100, conditions = [] } = {}) {
  const actor = {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], conditions, itemTypes: { action: [], effect: [] },
    system: { attributes: { hp: { value: hp, max, temp: 0 } }, traits: { value: [] } },
    getCondition: () => null,
    applyDamage: vi.fn(async ({ damage }) => {
      const h = actor.system.attributes.hp;
      h.value = Math.max(0, Math.min(h.max, h.value - damage));
    }),
    getRollData: () => ({}),
  };
  return actor;
}

let nextId = 0;
function sorrowItem(actorName = 'Popobawa', overrides = {}) {
  const f = SLICE.find((e) => e.name === 'Feed on Sorrow' && e.actor === actorName);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, ...overrides,
    system: { ...item.system, ...(overrides.system ?? {}) },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) {
      if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value'];
    }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

const cond = (slug) => ({ slug, system: {} });
/** others: { id, square, actor, enemy?, defeated? }. The user stands at square 0, disposition -1 (enemies are +1). */
function world(item, { npc = {}, others = [], round = 2 } = {}) {
  const actor = actorOf('c1', npc);
  actor.items = [item];
  actor.itemTypes.action = [item];
  const tok = (c) => ({
    id: c.id, name: c.id, isDefeated: c.defeated ?? false, actor: c.actor,
    token: { x: c.square * 100, y: 0, width: 1, height: 1, disposition: c.enemy === false ? -1 : 1 },
  });
  const me = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const combat = {
    round, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [me, ...others.map(tok)], getFlag: (_m, k) => (k === 'agentTurnState' ? { combatantId: 'c1', round, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } : undefined),
  };
  combat.turns = combat.combatants;
  return { combat, me, actor, foe: (id) => combat.combatants.find((c) => c.id === id) };
}
const sad = (id, conditions, extra = {}) => ({ id, square: 3, actor: actorOf(id, { conditions }), ...extra });
const candidateOf = (live, item) => ({ type: 'npcSelf', family: 'nearbyCreature', itemId: item.id, targetId: null });
const use = async (w, item) => {
  const live = await nearbyCandidate(w.combat, w.me, item);
  expect(live, 'offered').not.toBeNull();
  return executeNpcSelfCandidate(w.combat, w.me, candidateOf(live, item));
};

describe('Feed on Sorrow offer (#2033)', () => {
  it('is not offered with no qualifying enemy, and is with one', async () => {
    const item = sorrowItem();
    expect(await nearbyCandidate(...args(world(item, { others: [] })), item)).toBeNull();
    expect(await nearbyCandidate(...args(world(item, { others: [sad('f1', [cond('blinded')])] })), item)).toBeNull();
    const live = await nearbyCandidate(...args(world(item, { others: [sad('f1', [cond('frightened')])] })), item);
    expect(live).toMatchObject({ count: 1, hit: { id: 'f1' } });
    expect(live.entry.key).toBe('nearby-creature|feed-on-sorrow');
  });
  it('counts each enemy once even with two listed conditions, and every one of the eleven conditions counts', async () => {
    const item = sorrowItem();
    const two = sad('f1', [cond('frightened'), cond('sickened')]);
    expect((await nearbyCandidate(...args(world(item, { others: [two] })), item)).count).toBe(1);
    for (const slug of ['confused', 'doomed', 'dying', 'enfeebled', 'fatigued', 'frightened', 'sickened', 'slowed', 'stunned', 'stupefied', 'wounded']) {
      expect((await nearbyCandidate(...args(world(item, { others: [sad('f1', [cond(slug)])] })), item))?.count, slug).toBe(1);
    }
  });
  it('an ally, an enemy at 35 feet and an enemy with only a condition off the list do not count; 30 feet does', async () => {
    const item = sorrowItem();
    const w = world(item, { others: [
      sad('ally', [cond('frightened')], { enemy: false }),
      sad('far', [cond('frightened')], { square: 7 }),
      sad('blind', [cond('blinded'), cond('prone')]),
      sad('edge', [cond('wounded')], { square: 6 }),
    ] });
    const live = await nearbyCandidate(w.combat, w.me, item);
    expect(live.count).toBe(1);
    expect(live.hit.id).toBe('edge');
  });
  it('is not offered at full HP', async () => {
    const item = sorrowItem();
    const w = world(item, { npc: { hp: 100, max: 100 }, others: [sad('f1', [cond('frightened')])] });
    expect(await nearbyCandidate(w.combat, w.me, item)).toBeNull();
  });
  it('the vocabulary entry states the live count and the capped heal, costing 1 action', async () => {
    const item = sorrowItem();
    const others = Array.from({ length: 5 }, (_, i) => sad(`f${i}`, [cond('frightened')], { square: i + 1 }));
    const w = world(item, { others });
    const out = (await computeNpcSelfEntries(w.combat, w.me, 3)).filter((e) => e.family === 'nearbyCreature');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: 'Feed on Sorrow', cost: 1, targetId: null, affectedIds: [] });
    expect(out[0].summary).toBe('Feed on Sorrow: regains 10 HP per enemy with a listed condition (5 now, 40 HP)');
  });
  it('a changed description (hash mismatch) disables the ability, for the Ndede too', async () => {
    for (const name of ['Popobawa', 'Ndede']) {
      const item = sorrowItem(name);
      item.system.description = { value: item.system.description.value.replace('regains', 'recovers') };
      expect(await nearbyCandidate(...args(world(item, { others: [sad('f1', [cond('frightened')])] })), item), name).toBeNull();
    }
  });
});
const args = (w) => [w.combat, w.me];

describe('Feed on Sorrow execution (#2033)', () => {
  for (const [count, heal] of [[1, 10], [2, 20], [4, 40], [5, 40]]) {
    for (const name of ['Popobawa', 'Ndede']) {
      it(`${name}: ${count} qualifying enemies heal ${heal}`, async () => {
        const item = sorrowItem(name);
        const others = Array.from({ length: count }, (_, i) => sad(`f${i}`, [cond('frightened')], { square: i + 1 }));
        const w = world(item, { others });
        const result = await use(w, item);
        expect(result).toMatchObject({ performed: true, attacks: 0, healed: heal });
        expect(w.actor.system.attributes.hp.value).toBe(30 + heal);
        expect(item.toMessage).toHaveBeenCalledTimes(1);
        expect(item.system.frequency.value).toBe(0);
      });
    }
  }
  it('the heal never exceeds maximum HP', async () => {
    const item = sorrowItem();
    const w = world(item, { npc: { hp: 90 }, others: [1, 2, 3].map((i) => sad(`f${i}`, [cond('stunned')], { square: i })) });
    expect(await use(w, item)).toMatchObject({ performed: true, healed: 10 });
    expect(w.actor.system.attributes.hp.value).toBe(100);
  });
  it('re-counts live: an enemy that lost its condition after the offer lowers the heal', async () => {
    const item = sorrowItem();
    const w = world(item, { others: [sad('f1', [cond('frightened')]), sad('f2', [cond('slowed')], { square: 2 })] });
    const live = await nearbyCandidate(w.combat, w.me, item);
    expect(live.count).toBe(2);
    w.foe('f2').actor.conditions = [];
    const result = await executeNpcSelfCandidate(w.combat, w.me, candidateOf(live, item));
    expect(result).toMatchObject({ performed: true, healed: 10 });
    expect(w.actor.system.attributes.hp.value).toBe(40);
  });
  it('nothing left to count at execute time spends nothing', async () => {
    const item = sorrowItem();
    const w = world(item, { others: [sad('f1', [cond('frightened')])] });
    const live = await nearbyCandidate(w.combat, w.me, item);
    w.foe('f1').actor.conditions = [];
    expect(await executeNpcSelfCandidate(w.combat, w.me, candidateOf(live, item))).toEqual({ performed: false });
    expect(item.update).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(w.actor.system.attributes.hp.value).toBe(30);
  });
  it('the once-per-round frequency refuses a second use and allows the next round (PF2e refreshes the item)', async () => {
    const item = sorrowItem();
    const w = world(item, { others: [sad('f1', [cond('frightened')])] });
    await use(w, item);
    expect(await nearbyCandidate(w.combat, w.me, item)).toBeNull();
    item.system.frequency.value = item.system.frequency.max; // PF2e's own per-round refresh
    w.combat.round = 3;
    expect(await nearbyCandidate(w.combat, w.me, item)).toMatchObject({ count: 1 });
  });
});

describe('Feed on Sorrow and a dying player character (#2033)', () => {
  // The module never sets isDefeated on a downed PC (applyDefeatIfReducedToZero uses increaseCondition('dying')),
  // but a GM can flag one defeated; only a defeated PC that is dying and not dead still counts.
  const pc = (id, conditions, extra = {}) => sad(id, conditions, { actor: actorOf(id, { type: 'character', conditions }), defeated: true, ...extra });
  it('a dying PC combatant that reads defeated counts (as an enemy, once)', async () => {
    const item = sorrowItem();
    const w = world(item, { others: [pc('p1', [cond('dying'), cond('unconscious')])] });
    expect(await nearbyCandidate(w.combat, w.me, item)).toMatchObject({ count: 1, hit: { id: 'p1' } });
    expect(await use(w, item)).toMatchObject({ performed: true, healed: 10 });
  });
  it('a dying PC that is not defeated counts the ordinary way', async () => {
    const item = sorrowItem();
    const p = pc('p1', [cond('dying')]);
    p.defeated = false;
    expect((await nearbyCandidate(...args(world(item, { others: [p] })), item)).count).toBe(1);
  });
  it('a dead PC, a defeated PC with another listed condition, a defeated NPC and a dying defeated ally do not count', async () => {
    const item = sorrowItem();
    const dead = pc('dead', [cond('dying'), cond('dead')]);
    const frightenedPc = pc('fear', [cond('frightened')]);
    const npc = sad('npc', [cond('dying'), cond('frightened')], { defeated: true });
    const ally = pc('ally', [cond('dying')], { enemy: false });
    for (const o of [dead, frightenedPc, npc, ally]) {
      expect(await nearbyCandidate(...args(world(item, { others: [o] })), item), o.id).toBeNull();
    }
  });
  it('a defeated PC beyond 30 feet does not count; the live count mixes dying PCs and others', async () => {
    const item = sorrowItem();
    const w = world(item, { others: [pc('far', [cond('dying')], { square: 7 }), pc('p1', [cond('dying')]), sad('f1', [cond('wounded')], { square: 2 })] });
    expect((await nearbyCandidate(w.combat, w.me, item)).count).toBe(2);
  });
  it('other nearby-creature abilities still skip a defeated dying PC (Feed on Despair keeps its own list)', async () => {
    const f = SLICE.find((e) => e.name === 'Feed on Despair');
    const item = { ...structuredClone(f.item), id: 'fd', uuid: 'Actor.c1.Item.fd', slug: null, toMessage: vi.fn(), update: vi.fn() };
    const w = world(item, { others: [pc('p1', [cond('dying')])] });
    expect(await nearbyCandidate(w.combat, w.me, item)).toBeNull();
  });
});
