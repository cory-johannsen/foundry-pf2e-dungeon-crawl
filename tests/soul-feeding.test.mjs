import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { recognizeDyingAbility } from '../scripts/npc-dying-abilities.mjs';
import { splitAbilityBlocks } from '../scripts/npc-self-parse.mjs';

// #1685: Soul Feeding (Shroudwing, real pf2e 8.7.2 text) -- an adjacent dying creature saves or its dying rises by 1 and the shroudwing heals.
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-corpse-exceptions-slice.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const DEGREES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const soulFeedingItem = () => structuredClone(slice.entries.find((e) => e.name === 'Soul Feeding').item);

function flagStore() {
  const store = {};
  return {
    getFlag: vi.fn((m, k) => (m === MODULE ? store[k] : undefined)),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; }),
    unsetFlag: vi.fn(async () => {}),
  };
}

function creature(id, gx, gy, { type = 'character', dying = null, doomed = 0, outcome = 'failure', disposition = 1 } = {}) {
  const cond = {};
  if (dying !== null) cond.dying = { value: dying };
  if (doomed) cond.doomed = { value: doomed };
  const actor = {
    type, uuid: `Actor.${id}`, name: id, level: 5, traits: new Set(),
    system: { attributes: { hp: { value: 0, max: 20 } }, traits: { value: [] }, details: { level: { value: 5 } } },
    getCondition: (slug) => cond[slug] ?? null,
    increaseCondition: vi.fn(async (slug, opts = {}) => { cond[slug] = { value: Math.min((cond[slug]?.value ?? 0) + 1, opts.max ?? 4) }; }),
    update: vi.fn(async () => {}),
    toggleStatusEffect: vi.fn(async () => {}),
    saves: { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
    ...flagStore(),
  };
  const token = { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition, uuid: `Scene.s.Token.t-${id}`, ...flagStore() };
  const c = { id, name: id, isDefeated: false, actor, token, getFlag: () => undefined, toggleDefeated: vi.fn(async () => { c.isDefeated = true; }) };
  return c;
}

function setup(targets, { hp = 10, maxHp = 40 } = {}) {
  const item = { ...soulFeedingItem(), id: 'sf1', slug: null, uuid: 'Actor.wing.Item.sf1', update: vi.fn(), toMessage: vi.fn(async () => {}) };
  const actor = {
    type: 'npc', uuid: 'Actor.wing', name: 'Shroudwing', traits: new Set(), level: 6,
    items: [item], itemTypes: { action: [item], effect: [], melee: [] }, conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp } }, traits: { value: [] } },
    getCondition: () => null, getRollData: () => ({}), ...flagStore(),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value = Math.min(maxHp, actor.system.attributes.hp.value - damage); }),
  };
  const token = { id: 't-wing', uuid: 'Scene.s.Token.t-wing', x: 5 * G, y: 5 * G, width: 1, height: 1, disposition: -1, getFlag: () => undefined };
  const wing = { id: 'wing', name: 'Shroudwing', isDefeated: false, actor, token, getFlag: () => undefined };
  const combat = {
    id: 'c', round: 1, turn: 0, combatants: [wing, ...targets], getFlag: () => undefined, setFlag: vi.fn(),
    scene: { grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, tokens: [token, ...targets.map((t) => t.token)] },
  };
  wing.parent = combat;
  return { combat, wing, item, actor };
}
const cand = (targetId) => ({ type: 'npcSelf', itemId: 'sf1', family: 'dyingFeed', targetId });

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: vi.fn(() => [{ id: 'gm1' }]) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: 700_000 }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { actionTraits: {}, effectTraits: {} } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.Roll = class { constructor(f) { this.formula = f; globalThis.Roll.last = this; } async evaluate() { this.total = 9; return this; } async toMessage() {} };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('recognition', () => {
  it('reads the real Shroudwing text into a dyingFeed descriptor with the DC, adjacency and heal from the text', () => {
    const d = parseSelfAbility(soulFeedingItem());
    expect(d).toMatchObject({ family: 'dyingFeed', cost: 2, params: { save: 'will', dc: 18, adjacentFeet: 5, dyingIncrease: 1, healFormula: '2d8' } });
  });
  it('a changed text (a different DC wording, an extra clause) is not recognized', () => {
    for (const edit of [(h) => h.replace('increases by 1', 'increases by 2'), (h) => h.replace('2d8', '3d8'), (h) => `${h}<p>Extra rider.</p>`, (h) => h.replace('adjacent to a dying creature', 'within 30 feet of a dying creature')]) {
      const item = soulFeedingItem();
      item.system.description.value = edit(item.system.description.value);
      const d = recognizeDyingAbility(item, { splitAbilityBlocks });
      expect(d?.params?.dyingIncrease === 1 && d?.params?.healFormula === '2d8' ? d : null).toBeNull();
    }
  });
  it('is not offered as the soul eater forms', () => {
    expect(recognizeDyingAbility(soulFeedingItem(), { splitAbilityBlocks }).family).toBe('dyingFeed');
  });
});

describe('vocabulary', () => {
  it('only an adjacent DYING creature is offered, whatever its side', async () => {
    const dyingPc = creature('pc', 6, 5, { dying: 1 });
    const standing = creature('fighter', 4, 5);
    const farDying = creature('far', 9, 5, { dying: 2 });
    const { combat, wing } = setup([dyingPc, standing, farDying]);
    const entries = await computeNpcSelfEntries(combat, wing, 3);
    expect(entries.map((e) => e.targetId)).toEqual(['pc']);
    expect(entries[0]).toMatchObject({ family: 'dyingFeed', cost: 2 });
    expect(entries[0].summary).toContain('pc');
  });
  it('is offered at full HP (the heal is a bonus)', async () => {
    const { combat, wing } = setup([creature('pc', 6, 5, { dying: 1 })], { hp: 40 });
    expect(await computeNpcSelfEntries(combat, wing, 3)).toHaveLength(1);
  });
  it('is not offered with one action left', async () => {
    const { combat, wing } = setup([creature('pc', 6, 5, { dying: 1 })]);
    expect(await computeNpcSelfEntries(combat, wing, 1)).toEqual([]);
  });
});

describe('execution', () => {
  it.each([['failure'], ['criticalFailure']])('%s: the target\'s dying rises by 1 and the shroudwing heals 2d8', async (outcome) => {
    const t = creature('pc', 6, 5, { dying: 1, outcome });
    const { combat, wing, actor } = setup([t]);
    const r = await executeNpcSelfCandidate(combat, wing, cand('pc'));
    expect(r).toMatchObject({ performed: true, degree: outcome, dying: 2, healed: 9, died: false });
    expect(t.actor.increaseCondition).toHaveBeenCalledWith('dying');
    expect(t.actor.saves.will.roll.mock.calls[0][0].dc).toEqual({ value: 18 });
    expect(Roll.last.formula).toBe('2d8');
    expect(actor.system.attributes.hp.value).toBe(19);
  });
  it.each([['success'], ['criticalSuccess']])('%s changes nothing', async (outcome) => {
    const t = creature('pc', 6, 5, { dying: 1, outcome });
    const { combat, wing, actor } = setup([t]);
    const r = await executeNpcSelfCandidate(combat, wing, cand('pc'));
    expect(r).toMatchObject({ performed: true, degree: outcome, healed: 0 });
    expect(t.actor.increaseCondition).not.toHaveBeenCalled();
    expect(actor.applyDamage).not.toHaveBeenCalled();
  });
  it('the heal is capped at maximum HP', async () => {
    const t = creature('pc', 6, 5, { dying: 1 });
    const { combat, wing, actor } = setup([t], { hp: 38 });
    const r = await executeNpcSelfCandidate(combat, wing, cand('pc'));
    expect(actor.system.attributes.hp.value).toBe(40);
    expect(r.healed).toBe(2);
  });
  it('a creature that is not dying (or out of reach) is refused with nothing spent', async () => {
    const standing = creature('fighter', 6, 5);
    const far = creature('far', 9, 5, { dying: 1 });
    const { combat, wing, item } = setup([standing, far]);
    for (const id of ['fighter', 'far', 'nobody']) expect(await executeNpcSelfCandidate(combat, wing, cand(id))).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(standing.actor.saves.will.roll).not.toHaveBeenCalled();
  });
  it('a dying creature raised to dying 4 dies through the normal path', async () => {
    const t = creature('goblin', 6, 5, { type: 'npc', dying: 3, disposition: -1 });
    const { combat, wing } = setup([t]);
    const r = await executeNpcSelfCandidate(combat, wing, cand('goblin'));
    expect(r).toMatchObject({ performed: true, dying: 4, died: true });
    expect(t.actor.update).toHaveBeenCalledWith({ 'system.attributes.hp.value': 0 });
  });
  it('doomed lowers the death threshold', async () => {
    const t = creature('pc', 6, 5, { dying: 2, doomed: 1 });
    const { combat, wing } = setup([t]);
    const r = await executeNpcSelfCandidate(combat, wing, cand('pc'));
    expect(r).toMatchObject({ dying: 3, died: true });
    expect(t.actor.toggleStatusEffect).toHaveBeenCalledWith('dead', { active: true, overlay: true });
  });
  it('a failed condition change reports to the GM and does not heal', async () => {
    const t = creature('pc', 6, 5, { dying: 1 });
    t.actor.increaseCondition.mockRejectedValue(new Error('boom'));
    const { combat, wing, actor } = setup([t]);
    const r = await executeNpcSelfCandidate(combat, wing, cand('pc'));
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/dying/i);
    expect(actor.applyDamage).not.toHaveBeenCalled();
  });
  it('spends the usage card', async () => {
    const t = creature('pc', 6, 5, { dying: 1 });
    const { combat, wing, item } = setup([t]);
    await executeNpcSelfCandidate(combat, wing, cand('pc'));
    expect(item.toMessage).toHaveBeenCalled();
  });
});
