// tests/npc-drain-execute.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, drainCandidates } from '../scripts/dungeon-combat.mjs';
import { validateDrainTable, setDrainTable } from '../scripts/npc-drain.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1684 Task 3: executing the drain abilities against the real pf2e 8.7.2 items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-drain-slice.json').entries;
const TABLE = validateDrainTable(load('data/npc-drain-abilities.json')).entries;

let degree; // PF2e degreeOfSuccess: 0 crit fail, 1 fail, 2 success, 3 crit success
let rolled;
beforeEach(() => {
  installGlobals();
  setDrainTable(TABLE);
  degree = 2;
  rolled = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula) || 9; return this; }
    async toMessage() {}
  };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; rolled.push(formula); }
    async evaluate() { this.total = 5; return this; }
    async toMessage() {}
  }];
});
afterEach(() => { setDrainTable(null); });

function actorOf(id, { type = 'npc', hp = 10, max = 20, temp = 0, conds = {}, fort = 20 } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const actor = {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [] } },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} };
      c.value += value; store.set(slug, c); return c;
    }),
    applyDamage: vi.fn(async ({ damage }) => {
      const amount = typeof damage === 'object' ? damage.total : damage;
      const h = actor.system.attributes.hp;
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => {
      if ('system.attributes.hp.temp' in changes) actor.system.attributes.hp.temp = changes['system.attributes.hp.temp'];
      if ('system.attributes.hp.value' in changes) actor.system.attributes.hp.value = changes['system.attributes.hp.value'];
    }),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async () => []),
    saves: { fortitude: { dc: { value: fort } } },
    skills: { athletics: { roll: vi.fn(async () => ({ degreeOfSuccess: degree, total: 25 })) } },
  };
  return actor;
}

let nextId = 0;
function realItem(name, actorName) {
  const f = SLICE.find((e) => e.name === name && e.actor === actorName);
  if (!f) throw new Error(`fixture has no ${name} of ${actorName}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, system: { ...item.system },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) {
      if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value'];
    }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

/** victims: { id, actor, square?, enemy? }. */
function world(item, { npcActor = {}, victims = [], lastAction = null } = {}) {
  const actor = actorOf('c1', npcActor);
  actor.items = [item];
  actor.itemTypes.action = [item];
  const tok = (c) => ({
    id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}),
    token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: c.enemy === false ? -1 : 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined },
  });
  const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction } };
  const combat = {
    round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [npc, ...victims.map(tok)], getFlag: (_m, k) => flags[k],
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, who: (id) => combat.combatants.find((c) => c.id === id) };
}

const candidateFor = (item, targetId) => ({ type: 'npcSelf', family: 'drain', itemId: item.id, targetId });
const run = async (w, item, targetId = 'v1') => {
  const live = await drainCandidates(w.combat, w.npc, item);
  expect(live.map((l) => l.target.id), 'the ability must be offered before executing').toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, candidateFor(item, targetId));
};
const pc = (o = {}) => ({ id: 'v1', actor: actorOf('v1', { type: 'character', hp: 30, max: 30, ...o }) });
const hpOf = (a) => a.system.attributes.hp;

describe('Drink Blood, first drain (#1684)', () => {
  it('a Paralyzed victim is automatic: Drained 2 for the Raudltz text, the fixed 16 healed, the usage card posted', async () => {
    const item = realItem('Drink Blood', 'Raudltz Arudora');
    const w = world(item, { npcActor: { hp: 10, max: 40 }, victims: [pc({ conds: { paralyzed: 1 } })] });
    const result = await run(w, item);
    expect(result).toMatchObject({ performed: true, attacks: 0, healed: 16 });
    expect(w.who('v1').actor.getCondition('drained').value).toBe(2);
    expect(hpOf(w.actor).value).toBe(26);
    expect(w.who('v1').actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('the excess over max HP becomes temporary HP; a larger existing amount is kept', async () => {
    let item = realItem('Drink Blood', 'Raudltz Arudora');
    let w = world(item, { npcActor: { hp: 35, max: 40 }, victims: [pc({ conds: { paralyzed: 1 } })] });
    await run(w, item);
    expect(hpOf(w.actor)).toMatchObject({ value: 40, temp: 11 });
    item = realItem('Drink Blood', 'Raudltz Arudora');
    w = world(item, { npcActor: { hp: 40, max: 40, temp: 30 }, victims: [pc({ conds: { paralyzed: 1 } })] });
    await run(w, item);
    expect(hpOf(w.actor)).toMatchObject({ value: 40, temp: 30 });
  });
  it('Ezio Gaeta heals 10% of maximum HP, floored', async () => {
    const item = realItem('Drink Blood', 'Ezio Gaeta');
    const w = world(item, { npcActor: { hp: 20, max: 87 }, victims: [pc({ conds: { unconscious: 1 } })] });
    await run(w, item);
    expect(hpOf(w.actor).value).toBe(28);
  });
  it('Drink Essence applies Drained and Stupefied', async () => {
    const item = realItem('Drink Essence', 'Okoa');
    const w = world(item, { victims: [pc({ conds: { restrained: 1 } })] });
    await run(w, item);
    const v = w.who('v1').actor;
    expect([v.getCondition('drained').value, v.getCondition('stupefied').value]).toEqual([1, 1]);
  });
});

describe('the Athletics check (#1684)', () => {
  const grabbedVictim = () => pc({ conds: { grabbed: 1 }, fort: 22 });
  it('a Grabbed victim: the check is rolled against the Fortitude DC; a failure applies nothing, spends the action and posts the card', async () => {
    for (degree of [1, 0]) {
      const item = realItem('Drink Blood', 'Raudltz Arudora');
      const w = world(item, { victims: [grabbedVictim()] });
      const result = await run(w, item);
      expect(w.who('v1').actor.skills.athletics.roll).not.toHaveBeenCalled();
      expect(w.actor.skills.athletics.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 22 } }));
      expect(result).toMatchObject({ performed: true, tone: 'failure' });
      expect(w.who('v1').actor.getCondition('drained')).toBeNull();
      expect(hpOf(w.actor).value).toBe(10);
      expect(item.toMessage).toHaveBeenCalledTimes(1);
    }
  });
  it('a Grabbed victim, check succeeds: drained and healed', async () => {
    const item = realItem('Drink Blood', 'Raudltz Arudora');
    const w = world(item, { victims: [grabbedVictim()] });
    expect(await run(w, item)).toMatchObject({ performed: true, healed: 10 });
    expect(w.who('v1').actor.getCondition('drained').value).toBe(2);
  });
  it('the bleeding and fangs texts always check, even for a non-Grabbed victim', async () => {
    const bleeder = realItem('Drink Blood', 'The Dancing Lady');
    const w = world(bleeder, { victims: [{ id: 'v1', actor: actorOf('v1', { type: 'character', hp: 30, max: 30, fort: 18 }) }] });
    w.who('v1').actor.conditions; // a bleeding victim:
    w.who('v1').actor.increaseCondition('persistent-damage');
    w.who('v1').actor.getCondition('persistent-damage').system = { persistent: { damageType: 'bleed' } };
    degree = 1;
    const result = await run(w, bleeder);
    expect(w.actor.skills.athletics.roll).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ performed: true, tone: 'failure' });
    expect(w.who('v1').actor.getCondition('drained')).toBeNull();
  });
  it('the Asanbosam is automatic when the victim is Grabbed and checks otherwise', async () => {
    let item = realItem('Drink Blood', 'Asanbosam');
    let w = world(item, { victims: [pc({ conds: { grabbed: 1 } })] });
    await run(w, item);
    expect(w.actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(w.who('v1').actor.getCondition('drained').value).toBe(1);
    item = realItem('Drink Blood', 'Asanbosam');
    w = world(item, { victims: [pc({ conds: { paralyzed: 1 } })] });
    await run(w, item);
    expect(w.actor.skills.athletics.roll).toHaveBeenCalledTimes(1);
  });
});

describe('repeat and kill (#1684)', () => {
  it('a victim already Drained: value +1, no healing', async () => {
    const item = realItem('Drink Blood', 'Raudltz Arudora');
    const w = world(item, { npcActor: { hp: 10, max: 40 }, victims: [pc({ conds: { paralyzed: 1, drained: 2 } })] });
    expect(await run(w, item)).toMatchObject({ performed: true });
    expect(w.who('v1').actor.getCondition('drained').value).toBe(3);
    expect(hpOf(w.actor)).toMatchObject({ value: 10, temp: 0 });
  });
  it('Drink Essence raises the lower value', async () => {
    const item = realItem('Drink Essence', 'Okoa');
    const w = world(item, { victims: [pc({ conds: { paralyzed: 1, drained: 2, stupefied: 1 } })] });
    await run(w, item);
    const v = w.who('v1').actor;
    expect([v.getCondition('drained').value, v.getCondition('stupefied').value]).toEqual([2, 2]);
  });
  it('Drained 4 -> 5 kills a character (hp 0 and the dead status)', async () => {
    const item = realItem('Drink Blood', 'Raudltz Arudora');
    const w = world(item, { victims: [pc({ conds: { paralyzed: 1, drained: 4 } })] });
    const result = await run(w, item);
    expect(result).toMatchObject({ performed: true, died: true });
    const v = w.who('v1').actor;
    expect(hpOf(v).value).toBe(0);
    expect(v.toggleStatusEffect).toHaveBeenCalledWith('dead', expect.objectContaining({ active: true }));
    expect(hpOf(w.actor).value).toBe(10);
  });
  it('Drained 4 -> 5 defeats an NPC', async () => {
    const item = realItem('Drink Blood', 'Raudltz Arudora');
    const w = world(item, { victims: [{ id: 'v1', actor: actorOf('v1', { type: 'npc', hp: 30, max: 30, conds: { paralyzed: 1, drained: 4 } }) }] });
    await run(w, item);
    expect(hpOf(w.who('v1').actor).value).toBe(0);
    expect(w.who('v1').toggleDefeated).toHaveBeenCalled();
  });
  it('a text with no kill clause does not kill (Drained 4 -> 5)', async () => {
    const item = realItem('Drink Blood', 'Vampire Guardian');
    const w = world(item, { victims: [pc({ conds: { paralyzed: 1, drained: 4 } })] });
    await run(w, item);
    expect(w.who('v1').actor.getCondition('drained').value).toBe(5);
    expect(hpOf(w.who('v1').actor).value).toBe(30);
  });
  it('the Asanbosam caps Drained at 3', async () => {
    const item = realItem('Drink Blood', 'Asanbosam');
    const w = world(item, { victims: [pc({ conds: { grabbed: 1, drained: 3 } })] });
    const result = await run(w, item);
    expect(result.performed).toBe(true);
    expect(w.who('v1').actor.getCondition('drained').value).toBe(3);
    expect(hpOf(w.who('v1').actor).value).toBe(30);
  });
});

describe('Slurp Blood (#1684)', () => {
  it('rolls piercing damage on the victim, then heals the user', async () => {
    const item = realItem('Slurp Blood', 'Puddles Ghoul');
    const w = world(item, { npcActor: { hp: 10, max: 20 }, victims: [pc({ conds: { restrained: 1 } })] });
    const result = await run(w, item);
    expect(rolled).toEqual(['(1d6+1)[piercing]']);
    expect(hpOf(w.who('v1').actor).value).toBe(25);
    expect(hpOf(w.actor).value).toBe(13);
    expect(result).toMatchObject({ performed: true, healed: 3 });
  });
  it('heals the user even when the damage drops the victim', async () => {
    const item = realItem('Slurp Blood', 'Tough Puddles Ghoul');
    const w = world(item, { npcActor: { hp: 10, max: 20 }, victims: [pc({ conds: { restrained: 1 }, hp: 4 })] });
    await run(w, item);
    expect(hpOf(w.who('v1').actor).value).toBe(0);
    expect(hpOf(w.actor).value).toBe(14);
  });
});

describe('refusals (#1684)', () => {
  it('a victim freed between offer and execution refuses with nothing spent', async () => {
    const item = realItem('Drink Blood', 'Vampire Guardian');
    const w = world(item, { victims: [pc({ conds: { grabbed: 1 } })] });
    const candidate = candidateFor(item, 'v1');
    w.who('v1').actor.getCondition('grabbed').value = 0;
    w.who('v1').actor.conditions; // still listed, so drop it for real
    w.who('v1').actor.increaseCondition; // (no-op)
    w.who('v1').actor.getCondition = () => null;
    Object.defineProperty(w.who('v1').actor, 'conditions', { get: () => [] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidate)).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(hpOf(w.actor).value).toBe(10);
  });
  it('a candidate for a creature that was never a legal target refuses', async () => {
    const item = realItem('Drink Blood', 'Vampire Guardian');
    const w = world(item, { victims: [pc({ conds: { grabbed: 1 } })] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateFor(item, 'nobody'))).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('the frequency of a spent item refuses', async () => {
    const item = realItem('Drink Blood', 'Vampire Guardian');
    item.system.frequency = { max: 1, per: 'round', value: 0 };
    const w = world(item, { victims: [pc({ conds: { grabbed: 1 } })] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateFor(item, 'v1'))).toEqual({ performed: false });
  });
  it('a changed description refuses', async () => {
    const item = realItem('Drink Blood', 'Vampire Guardian');
    const w = world(item, { victims: [pc({ conds: { grabbed: 1 } })] });
    item.system.description = { value: `${item.system.description.value} Extra.` };
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateFor(item, 'v1'))).toEqual({ performed: false });
  });
});
