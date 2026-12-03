// tests/dungeon-combat-npc-corpse-repast.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../scripts/combatant-transform.mjs', () => ({ transformCombatant: vi.fn(async () => ({ transformed: true })) }));

import { computeNpcSelfEntries, executeNpcSelfCandidate, corpseArmorClass } from '../scripts/dungeon-combat.mjs';
import { transformCombatant } from '../scripts/combatant-transform.mjs';

// #1063: Ravenous Repast on the real ravener husk text.
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-corpse-targeting-slice.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const NOW = 50_000;

function repastItem(frequencyValue = 1) {
  const item = structuredClone(slice['Ravenous Repast'][0].item);
  item.system.frequency.value = frequencyValue;
  return { ...item, id: 'rr1', slug: null, uuid: 'Actor.husk.Item.rr1', update: vi.fn(), toMessage: vi.fn(async () => {}) };
}

function corpse(id, gx, gy, { age = 10, traits = ['holy', 'human'], level = 15, consumedBy = [], actor } = {}) {
  let rec = { diedAtWorldTime: NOW - age, x: gx * G, y: gy * G, name: `Saint ${id}`, level, traits, consumedBy };
  return {
    id, x: gx * G, y: gy * G, width: 1, height: 1, uuid: `Scene.s.Token.${id}`, actor,
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'corpse' ? rec : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { rec = v; }),
    get record() { return rec; },
  };
}

function setup({ corpses = [], item = repastItem(), withJaws = true, mapIncrement = 0 } = {}) {
  const jaws = { type: 'strike', slug: 'jaws', label: 'Jaws', item: { slug: 'jaws', system: { traits: { value: [] } } }, traits: [], totalModifier: 30 };
  const actor = {
    type: 'npc', uuid: 'Actor.husk', name: 'Ravener Husk', level: 14, traits: new Set(),
    items: [item], itemTypes: { action: [item], effect: [], melee: [] },
    system: { attributes: { hp: { value: 100, max: 100 } }, actions: withJaws ? [jaws] : [], traits: { value: [] } },
    getCondition: () => null,
  };
  const token = { id: 't-husk', uuid: 'Scene.s.Token.t-husk', x: 0, y: 0, width: 1, height: 1, disposition: -1, getFlag: () => undefined };
  const combatant = { id: 'husk', name: 'Ravener Husk', isDefeated: false, actor, token, getFlag: () => undefined };
  const flags = { agentTurnState: { combatantId: 'husk', round: 1, turn: 0, actionsRemaining: 3, mapIncrement, counter: 1 } };
  const combat = {
    id: 'c', round: 1, turn: 0, combatants: [combatant], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    scene: { grid: { size: G, distance: 5 }, width: 20 * G, height: 20 * G, walls: { contents: [] }, tokens: [token, ...corpses] },
  };
  return { combat, combatant, actor, item, token };
}

let naturals;
let formulas;
beforeEach(() => {
  naturals = [];
  formulas = [];
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: NOW }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { actionTraits: {}, effectTraits: {} } };
  globalThis.Roll = class {
    constructor(f) { this.formula = f; formulas.push(f); }
    async evaluate() {
      const nat = naturals.shift();
      const mod = Number(/\+\s*(-?\d+)/.exec(this.formula)?.[1] ?? 0);
      this.total = nat + mod;
      this.dice = [{ faces: 20, results: [{ result: nat, active: true }] }];
      return this;
    }
    async toMessage() {}
  };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  transformCombatant.mockClear();
  transformCombatant.mockImplementation(async () => ({ transformed: true }));
});
afterEach(() => { vi.restoreAllMocks(); });

const cand = (targetId) => ({ type: 'npcSelf', itemId: 'rr1', family: 'corpseStrikeTransform', targetId });

describe('Ravenous Repast eligibility (#1063)', () => {
  it('offers a holy level-15 corpse dead 60 s but not 61 s, level 14, or non-holy', async () => {
    const corpses = [
      corpse('ok', 1, 0, { age: 60 }),
      corpse('stale', 0, 1, { age: 61 }),
      corpse('low', 1, 1, { level: 14 }),
      corpse('unholy', -1, 0, { traits: ['human', 'unholy'] }),
      corpse('high', -1, 1, { level: 20 }),
    ];
    const { combat, combatant } = setup({ corpses });
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries.map((e) => e.targetId).sort()).toEqual(['high', 'ok']);
    expect(entries[0]).toMatchObject({ family: 'corpseStrikeTransform', cost: 3, slug: 'ravenous-repast' });
    expect(entries[0].summary).toBe('feed on a holy corpse and attempt to become a ravener (flat DC 5)');
  });

  it('is not offered with the daily use spent, a consumed corpse, no jaws, too few actions or a far corpse', async () => {
    const spent = setup({ corpses: [corpse('ok', 1, 0)], item: repastItem(0) });
    expect(await computeNpcSelfEntries(spent.combat, spent.combatant, 3)).toEqual([]);
    const used = setup({ corpses: [corpse('used', 1, 0, { consumedBy: ['Scene.s.Token.t-husk:ravenous-repast'] })] });
    expect(await computeNpcSelfEntries(used.combat, used.combatant, 3)).toEqual([]);
    const noJaws = setup({ corpses: [corpse('ok', 1, 0)], withJaws: false });
    expect(await computeNpcSelfEntries(noJaws.combat, noJaws.combatant, 3)).toEqual([]);
    const few = setup({ corpses: [corpse('ok', 1, 0)] });
    expect(await computeNpcSelfEntries(few.combat, few.combatant, 2)).toEqual([]);
    const far = setup({ corpses: [corpse('far', 3, 0)] });
    expect(await computeNpcSelfEntries(far.combat, far.combatant, 3)).toEqual([]);
  });
});

describe('corpseArmorClass (#1063)', () => {
  it("uses the corpse actor's AC when it exists, else the standard AC for the record's level", () => {
    expect(corpseArmorClass({ actor: { armorClass: { value: 40 } } }, { level: 15 })).toBe(40);
    expect(corpseArmorClass({}, { level: 15 })).toBe(36);
    expect(corpseArmorClass({ actor: {} }, { level: 20 })).toBe(44);
  });
});

describe('Ravenous Repast execution (#1063)', () => {
  it('flat roll 4 fails: no transform, corpse consumed, frequency spent', async () => {
    const target = corpse('ok', 1, 0, { actor: { armorClass: { value: 30 } } });
    const { combat, combatant, item } = setup({ corpses: [target] });
    naturals = [15, 4]; // attack 15+30 = 45 hit, flat 4
    const result = await executeNpcSelfCandidate(combat, combatant, cand('ok'));
    expect(result.performed).toBe(true);
    expect(transformCombatant).not.toHaveBeenCalled();
    expect(target.record.consumedBy).toEqual(['Scene.s.Token.t-husk:ravenous-repast']);
    expect(item.update).toHaveBeenCalledWith({ 'system.frequency.value': 0 });
    expect(result.text).toMatch(/hit/);
    expect(result.text).toMatch(/flat check 4 .*fail/i);
    expect(formulas).toEqual(['1d20 + 30', '1d20']);
  });

  it('flat roll 5 succeeds: transform called with Ravener', async () => {
    const target = corpse('ok', 1, 0);
    const { combat, combatant } = setup({ corpses: [target] });
    naturals = [10, 5];
    const result = await executeNpcSelfCandidate(combat, combatant, cand('ok'));
    expect(transformCombatant).toHaveBeenCalledTimes(1);
    expect(transformCombatant.mock.calls[0][1]).toBe(combatant);
    expect(transformCombatant.mock.calls[0][2]).toBe('Ravener');
    expect(transformCombatant.mock.calls[0][3]).toMatchObject({ note: expect.stringContaining('1 Hit Point') });
    expect(result.text).toMatch(/transform/i);
    expect(result.tone).toBe('success');
  });

  it('the Strike hit or miss is reported independently of the flat check', async () => {
    // standard AC for a level-15 record with no actor = 36; 2 + 30 = 32 misses
    const target = corpse('ok', 1, 0);
    const { combat, combatant } = setup({ corpses: [target] });
    naturals = [2, 20];
    const result = await executeNpcSelfCandidate(combat, combatant, cand('ok'));
    expect(result.text).toMatch(/miss/);
    expect(transformCombatant).toHaveBeenCalledTimes(1);
  });

  it('a transform failure is reported as a GM note and the Strike is still reported', async () => {
    transformCombatant.mockImplementation(async () => ({ transformed: false, reason: 'no Ravener in the compendium' }));
    const target = corpse('ok', 1, 0);
    const { combat, combatant } = setup({ corpses: [target] });
    naturals = [18, 19];
    const result = await executeNpcSelfCandidate(combat, combatant, cand('ok'));
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/no Ravener in the compendium/);
    expect(result.text).toMatch(/hit/);
    expect(target.record.consumedBy).toHaveLength(1);
  });

  it('a stale corpse (aged out, not holy) aborts and spends nothing', async () => {
    const target = corpse('ok', 1, 0, { age: 61 });
    const { combat, combatant, item } = setup({ corpses: [target] });
    expect(await executeNpcSelfCandidate(combat, combatant, cand('ok'))).toEqual({ performed: false });
    expect(item.update).not.toHaveBeenCalled();
    expect(formulas).toEqual([]);
  });

  it('a second use the same day is blocked', async () => {
    const target = corpse('ok', 1, 0);
    const { combat, combatant } = setup({ corpses: [target], item: repastItem(0) });
    expect(await executeNpcSelfCandidate(combat, combatant, cand('ok'))).toEqual({ performed: false });
  });
});
