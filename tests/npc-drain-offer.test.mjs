// tests/npc-drain-offer.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, drainCandidates } from '../scripts/dungeon-combat.mjs';
import { validateDrainTable, setDrainTable } from '../scripts/npc-drain.mjs';

// #1684 Task 3: the drain abilities are offered exactly against a legal victim in reach, against the real
// pf2e 8.7.2 items (tests/fixtures/npc-drain-slice.json) and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-drain-slice.json').entries;
const TABLE = validateDrainTable(load('data/npc-drain-abilities.json')).entries;

let nextId = 0;
function realItem(name, actorName) {
  const f = SLICE.find((e) => e.name === name && (!actorName || e.actor === actorName));
  if (!f) throw new Error(`fixture has no ${name} of ${actorName}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return { ...item, id, uuid: `Actor.npc1.Item.${id}`, slug: null, system: { ...item.system } };
}

beforeEach(() => {
  nextId = 0;
  setDrainTable(TABLE);
  globalThis.game = { time: { worldTime: 1000 } };
});
afterEach(() => {
  setDrainTable(null);
  delete globalThis.game;
});

function npc(items, { hp = 20, maxHp = 20 } = {}) {
  return {
    type: 'npc', items, flags: {}, itemTypes: { action: items, effect: [], melee: [] }, conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp } }, traits: { value: [] } },
  };
}
const cond = (slug, extra = {}) => ({ slug, system: {}, ...extra });
const bleed = () => cond('persistent-damage', { system: { persistent: { damageType: 'bleed' } } });
const fire = () => cond('persistent-damage', { system: { persistent: { damageType: 'fire' } } });
const victim = ({ conditions = [], hp = 15, fort = 20 } = {}) => ({
  type: 'character', conditions, itemTypes: { effect: [] }, flags: {}, items: [],
  saves: { fortitude: { dc: { value: fort } } },
  system: { attributes: { hp: { value: hp, max: 30 } }, traits: { value: [] } },
});

/** others: { id, actor, square, enemy?: true (default), width?, defeated? }. */
function setup(actor, { others = [], agentState = null, round = 2 } = {}) {
  const combatant = { id: 'c1', actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 }, isDefeated: false };
  const tok = (c) => ({
    id: c.id, actor: c.actor, name: c.name ?? c.id, isDefeated: c.defeated ?? false,
    token: { x: c.square * 100, y: 0, width: c.width ?? 1, height: c.width ?? 1, disposition: c.enemy === false ? -1 : 1 },
  });
  const flags = { agentTurnState: { combatantId: 'c1', round, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null, ...(agentState ?? {}) } };
  const combat = {
    round, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [combatant, ...others.map(tok)], getFlag: (_m, key) => flags[key],
  };
  return { combat, combatant };
}
const offered = async (actor, opts, remaining = 3) => {
  const { combat, combatant } = setup(actor, opts);
  return computeNpcSelfEntries(combat, combatant, remaining);
};
const drains = (out) => out.filter((e) => e.family === 'drain');
const guardian = () => npc([realItem('Drink Blood', 'Vampire Guardian')]);
const at = (id, square, actor, extra = {}) => ({ id, square, actor, ...extra });

describe('Drink Blood, the standard text (#1684)', () => {
  it('is offered for each of a Grabbed, Paralyzed, Restrained and Unconscious enemy in reach, one entry per target', async () => {
    for (const slug of ['grabbed', 'paralyzed', 'restrained', 'unconscious']) {
      const actor = guardian();
      const out = await offered(actor, { others: [at('v1', 1, victim({ conditions: [cond(slug)] }))] });
      expect(out).toEqual([expect.objectContaining({
        family: 'drain', name: 'Drink Blood', cost: 1, tier: 2, targetId: 'v1', affectedIds: ['v1'], itemId: actor.itemTypes.action[0].id,
      })]);
      expect(out[0].summary).toEqual(expect.any(String));
    }
  });
  it('is not offered for a free creature, one out of reach, a friendly one, a defeated one or itself', async () => {
    expect(await offered(guardian(), { others: [at('v1', 1, victim())] })).toEqual([]);
    expect(await offered(guardian(), { others: [at('v1', 2, victim({ conditions: [cond('grabbed')] }))] })).toEqual([]);
    expect(await offered(guardian(), { others: [at('v1', 1, victim({ conditions: [cond('grabbed')] }), { enemy: false })] })).toEqual([]);
    expect(await offered(guardian(), { others: [at('v1', 1, victim({ conditions: [cond('grabbed')] }), { defeated: true })] })).toEqual([]);
  });
  it('a creature whose footprint edge is in reach counts, one whose edge is not does not', async () => {
    const big = (square) => at('v1', square, victim({ conditions: [cond('paralyzed')] }), { width: 2 });
    expect(drains(await offered(guardian(), { others: [big(1)] }))).toHaveLength(1);
    expect(await offered(guardian(), { others: [big(2)] })).toEqual([]);
  });
  it('a creature with a longer reach (reach-10) takes a victim two squares away', async () => {
    const actor = guardian();
    actor.itemTypes.melee = [{ system: { traits: { value: ['reach-10'] } } }];
    expect(drains(await offered(actor, { others: [at('v1', 2, victim({ conditions: [cond('grabbed')] }))] }))).toHaveLength(1);
  });
  it('offers one entry per victim, the most wounded first', async () => {
    const out = await offered(guardian(), { others: [
      at('a', 1, victim({ conditions: [cond('grabbed')], hp: 25 })),
      at('b', 1, victim({ conditions: [cond('restrained')], hp: 5 })),
    ] });
    expect(drains(out).map((e) => e.targetId)).toEqual(['b', 'a']);
  });
  it('is offered at full HP (temporary HP is still useful)', async () => {
    expect(drains(await offered(npc([realItem('Drink Blood', 'Vampire Guardian')], { hp: 20, maxHp: 20 }), { others: [at('v1', 1, victim({ conditions: [cond('grabbed')] }))] }))).toHaveLength(1);
  });
  it('is not offered with a cost above actionsRemaining, nor with its frequency spent', async () => {
    const grabbed = { others: [at('v1', 1, victim({ conditions: [cond('grabbed')] }))] };
    expect(await offered(guardian(), grabbed, 0)).toEqual([]);
    const spent = guardian();
    spent.itemTypes.action[0].system.frequency = { max: 1, per: 'round', value: 0 };
    expect(await offered(spent, grabbed)).toEqual([]);
  });
  it('is not offered when the Athletics target (Fortitude DC) is unreadable and a check is needed', async () => {
    const noDc = victim({ conditions: [cond('grabbed')] });
    delete noDc.saves;
    expect(await offered(guardian(), { others: [at('v1', 1, noDc)] })).toEqual([]);
  });
  it('a changed description is not offered, and does not fall through to the self-ability parser', async () => {
    const actor = guardian();
    const item = actor.itemTypes.action[0];
    item.system.description = { value: `${item.system.description.value} Extra.` };
    expect(await offered(actor, { others: [at('v1', 1, victim({ conditions: [cond('grabbed')] }))] })).toEqual([]);
  });
  it('an unloaded table offers nothing', async () => {
    setDrainTable([]);
    expect(drains(await offered(guardian(), { others: [at('v1', 1, victim({ conditions: [cond('grabbed')] }))] }))).toEqual([]);
  });
});

describe('Drink Blood on a bleeding creature (#1684)', () => {
  const lady = () => npc([realItem('Drink Blood', 'The Dancing Lady')]);
  it('is offered for a bleeding creature in reach, not for a creature with other persistent damage or none', async () => {
    expect(drains(await offered(lady(), { others: [at('v1', 1, victim({ conditions: [bleed()] }))] }))).toHaveLength(1);
    expect(await offered(lady(), { others: [at('v1', 1, victim({ conditions: [fire()] }))] })).toEqual([]);
    expect(await offered(lady(), { others: [at('v1', 1, victim())] })).toEqual([]);
  });
  it('is not offered for a bleeding creature out of reach or a friendly one', async () => {
    expect(await offered(lady(), { others: [at('v1', 2, victim({ conditions: [bleed()] }))] })).toEqual([]);
    expect(await offered(lady(), { others: [at('v1', 1, victim({ conditions: [bleed()] }), { enemy: false })] })).toEqual([]);
  });
  it('a Grabbed creature is not enough for the bleeding text, and a bleeding one is not enough for the standard text', async () => {
    expect(await offered(lady(), { others: [at('v1', 1, victim({ conditions: [cond('grabbed')] }))] })).toEqual([]);
    expect(await offered(guardian(), { others: [at('v1', 1, victim({ conditions: [bleed()] }))] })).toEqual([]);
  });
});

describe('Drink Blood after a fangs Strike (#1684)', () => {
  const master = () => npc([realItem('Drink Blood', 'Vrykolakas Master')]);
  const strike = (over = {}) => ({ type: 'npcStrike', strike: { hit: true, limb: 'fangs', targetId: 'v1', ...over } });
  const near = (id = 'v1') => at(id, 1, victim());
  it('is offered against the Strike target only after a fangs hit', async () => {
    const out = await offered(master(), { others: [near('v1'), near('v2')], agentState: { lastAction: strike() } });
    expect(drains(out).map((e) => e.targetId)).toEqual(['v1']);
  });
  it('is not offered with no last action, a miss, another limb or a non-Strike action', async () => {
    const others = [near()];
    expect(await offered(master(), { others })).toEqual([]);
    expect(await offered(master(), { others, agentState: { lastAction: strike({ hit: false }) } })).toEqual([]);
    expect(await offered(master(), { others, agentState: { lastAction: strike({ limb: 'claw' }) } })).toEqual([]);
    expect(await offered(master(), { others, agentState: { lastAction: { type: 'stride' } } })).toEqual([]);
  });
  it('is not offered when the Strike target is out of reach, defeated or friendly', async () => {
    const state = { lastAction: strike() };
    expect(await offered(master(), { others: [at('v1', 2, victim())], agentState: state })).toEqual([]);
    expect(await offered(master(), { others: [at('v1', 1, victim(), { defeated: true })], agentState: state })).toEqual([]);
    expect(await offered(master(), { others: [at('v1', 1, victim(), { enemy: false })], agentState: state })).toEqual([]);
  });
});

describe('the other reviewed texts (#1684)', () => {
  const grabbed = { others: [at('v1', 1, victim({ conditions: [cond('grabbed')] }))] };
  it('offers Drink Essence, Slurp Blood and the Asanbosam text against a Grabbed victim', async () => {
    for (const [name, who] of [['Drink Essence', 'Okoa'], ['Slurp Blood', 'Puddles Ghoul'], ['Drink Blood', 'Asanbosam'], ['Drain Blood', 'Blood Hag']]) {
      expect(drains(await offered(npc([realItem(name, who)]), grabbed)), `${name} of ${who}`).toHaveLength(1);
    }
  });
  it('drainCandidates is empty for an item with no entry', async () => {
    const { combat, combatant } = setup(guardian(), grabbed);
    expect(await drainCandidates(combat, combatant, { name: 'Strike', system: { description: { value: '' } } })).toEqual([]);
  });
  it('drainCandidates returns the live target, whether it is Grabbed and its Fortitude DC', async () => {
    const actor = guardian();
    const { combat, combatant } = setup(actor, grabbed);
    const found = await drainCandidates(combat, combatant, actor.itemTypes.action[0]);
    expect(found).toEqual([expect.objectContaining({ grabbed: true, dc: 20, target: expect.objectContaining({ id: 'v1' }), entry: expect.objectContaining({ ability: 'drinkBlood' }) })]);
  });
});
