// tests/dungeon-combat-npc-brain-execute.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, applyDefeatIfReducedToZero, clearBrainHeld } from '../scripts/dungeon-combat.mjs';

// #1062: Collect Brain / Secure Brain executors and state cleanup.
const passives = JSON.parse(readFileSync(new URL('./fixtures/npc-brain-passives.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const HELD = { fromCorpse: 'Scene.s.Token.dead', name: 'Goblin Warrior', collectedAt: 9990 };

function collectItem(id = 'cb1') {
  return { ...structuredClone(passives['jah-tohl']['Collect Brain']), id, slug: null, uuid: `Actor.jah.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}) };
}
function corpseToken(id, x, y, record) {
  let flag = record;
  return {
    id, x, y, width: 1, height: 1, uuid: `Scene.s.Token.${id}`,
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'corpse' ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
    get flag() { return flag; },
  };
}
const rec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, x: 0, y: 0, name: 'Goblin Warrior', traits: ['goblin'], consumedBy: [], ...extra });

let worldTime;
beforeEach(() => {
  worldTime = 10_000;
  globalThis.game = { get time() { return { worldTime }; }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { effectTraits: {} } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula); return this; }
    async toMessage() {}
  };
});
afterEach(() => { delete globalThis.game; });

function scene(items, { state, tokens = [], hp = 30, maxHp = 60, stupefied = null } = {}) {
  let flag = state;
  const conditions = stupefied ? [stupefied] : [];
  const actor = {
    type: 'npc', name: 'Jah-Tohl', uuid: 'Actor.jah', level: 6,
    itemTypes: { action: items, effect: [], melee: [] },
    get items() { return [...items, ...conditions]; },
    system: { attributes: { hp: { value: hp, max: maxHp } } },
    getRollData: () => ({}),
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'brainState' ? flag : undefined)),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE && k === 'brainState') flag = v; }),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value = Math.min(maxHp, actor.system.attributes.hp.value - damage); }),
    increaseCondition: vi.fn(async (slug) => {
      let c = conditions.find((i) => i.slug === slug);
      if (!c) { c = { slug, system: { value: { value: 0 } }, flags: { [MODULE]: { brainBlisters: true } } }; conditions.push(c); }
      c.system.value.value += 1;
    }),
    decreaseCondition: vi.fn(async (slug, opts) => {
      const c = conditions.find((i) => i.slug === slug);
      if (!c) return;
      if (opts?.forceRemove || c.system.value.value <= 1) conditions.splice(conditions.indexOf(c), 1);
      else c.system.value.value -= 1;
    }),
    get brainFlag() { return flag; },
  };
  const token = { id: 'tk', uuid: 'Scene.s.Token.tk', x: 0, y: 0, width: 1, height: 1, disposition: -1 };
  const combatant = { id: 'c1', name: 'Jah-Tohl', actor, token, isDefeated: false };
  const combat = { round: 1, scene: { grid: { size: 100, distance: 5 }, tokens }, combatants: [combatant], getFlag: () => undefined, setFlag: vi.fn() };
  return { combat, combatant, actor, conditions };
}

const NOT_FULL = { filled: 4, destroyed: 0, heldBrain: null };
const collectCand = (item, targetId) => ({ type: 'npcSelf', itemId: item.id, family: 'corpseCollect', targetId });
const secureCand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'brainSecure', slug: 'collect-brain-secure', targetId: null });

describe('executeNpcSelfCandidate: Collect Brain (#1062)', () => {
  it('writes heldBrain, marks the corpse consumed and does not heal', async () => {
    const item = collectItem();
    const corpse = corpseToken('dead', 100, 0, rec(worldTime - 20));
    const { combat, combatant, actor } = scene([item], { state: NOT_FULL, tokens: [corpse], hp: 10 });
    const result = await executeNpcSelfCandidate(combat, combatant, collectCand(item, 'dead'));
    expect(result).toMatchObject({ performed: true, text: 'collects a brain', tone: 'neutral' });
    expect(actor.brainFlag.heldBrain).toEqual({ fromCorpse: 'Scene.s.Token.dead', name: 'Goblin Warrior', collectedAt: worldTime });
    expect(actor.brainFlag).toMatchObject({ filled: 4, destroyed: 0 });
    expect(corpse.flag.consumedBy).toEqual(['Scene.s.Token.tk:collect-brain']);
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(ChatMessage.create).toHaveBeenCalledWith({ content: expect.stringContaining('pries a brain free of Goblin Warrior') });
  });

  it('a corpse that aged out (70 s) aborts without spending anything', async () => {
    const item = collectItem();
    const corpse = corpseToken('dead', 100, 0, rec(worldTime - 20));
    const { combat, combatant, actor } = scene([item], { state: NOT_FULL, tokens: [corpse] });
    worldTime += 50;
    expect(await executeNpcSelfCandidate(combat, combatant, collectCand(item, 'dead'))).toEqual({ performed: false });
    expect(actor.setFlag).not.toHaveBeenCalled();
    expect(corpse.setFlag).not.toHaveBeenCalled();
  });

  it('aborts with a brain already held or no empty blister', async () => {
    const item = collectItem();
    for (const state of [{ ...NOT_FULL, heldBrain: HELD }, { filled: 7, destroyed: 0, heldBrain: null }]) {
      const corpse = corpseToken('dead', 100, 0, rec(worldTime - 20));
      const { combat, combatant } = scene([item], { state, tokens: [corpse] });
      expect(await executeNpcSelfCandidate(combat, combatant, collectCand(item, 'dead'))).toEqual({ performed: false });
      expect(corpse.setFlag).not.toHaveBeenCalled();
    }
  });
});

describe('executeNpcSelfCandidate: Secure Brain (#1062)', () => {
  it('increments filled, heals 20, clears heldBrain and syncs Stupefied 3 -> 2', async () => {
    const item = collectItem();
    const stup = { slug: 'stupefied', system: { value: { value: 3 } }, flags: { [MODULE]: { brainBlisters: true } } };
    const { combat, combatant, actor } = scene([item], { state: { filled: 4, destroyed: 0, heldBrain: HELD }, hp: 20, stupefied: stup });
    const result = await executeNpcSelfCandidate(combat, combatant, secureCand(item));
    expect(result).toMatchObject({ performed: true, healed: 20, text: 'secures the brain', tone: 'success' });
    expect(actor.brainFlag).toEqual({ filled: 5, destroyed: 0, heldBrain: null });
    expect(actor.system.attributes.hp.value).toBe(40);
    expect(stup.system.value.value).toBe(2);
  });

  it('reports only the HP actually regained (10 below max -> 10)', async () => {
    const item = collectItem();
    const { combat, combatant, actor } = scene([item], { state: { filled: 4, destroyed: 0, heldBrain: HELD }, hp: 50 });
    const result = await executeNpcSelfCandidate(combat, combatant, secureCand(item));
    expect(result.healed).toBe(10);
    expect(actor.system.attributes.hp.value).toBe(60);
  });

  it('without a held brain (or with no empty blister) is performed:false and changes nothing', async () => {
    const item = collectItem();
    for (const state of [NOT_FULL, undefined, { filled: 4, destroyed: 3, heldBrain: HELD }]) {
      const { combat, combatant, actor } = scene([item], { state });
      expect(await executeNpcSelfCandidate(combat, combatant, secureCand(item))).toEqual({ performed: false });
      expect(actor.applyDamage).not.toHaveBeenCalled();
    }
  });

  it('a missing Collect Brain item is performed:false', async () => {
    const { combat, combatant } = scene([], { state: { ...NOT_FULL, heldBrain: HELD } });
    expect(await executeNpcSelfCandidate(combat, combatant, secureCand({ id: 'gone' }))).toEqual({ performed: false });
  });
});

describe('clearing a held brain (#1062)', () => {
  it('combat end clears heldBrain but keeps filled/destroyed', async () => {
    const { combat, actor } = scene([collectItem()], { state: { filled: 4, destroyed: 1, heldBrain: HELD } });
    await clearBrainHeld(combat);
    expect(actor.brainFlag).toEqual({ filled: 4, destroyed: 1, heldBrain: null });
  });

  it('does not write for an actor with no held brain', async () => {
    const { combat, actor } = scene([collectItem()], { state: NOT_FULL });
    await clearBrainHeld(combat);
    expect(actor.setFlag).not.toHaveBeenCalled();
  });

  it("the bearer's defeat clears it", async () => {
    const { combat, combatant, actor } = scene([collectItem()], { state: { filled: 4, destroyed: 1, heldBrain: HELD }, hp: 0 });
    combatant.parent = combat;
    combatant.toggleDefeated = vi.fn(async () => { combatant.isDefeated = true; });
    combatant.getFlag = () => undefined;
    combatant.flags = {};
    await applyDefeatIfReducedToZero(combatant);
    expect(combatant.toggleDefeated).toHaveBeenCalled();
    expect(actor.brainFlag.heldBrain).toBeNull();
    expect(actor.brainFlag).toMatchObject({ filled: 4, destroyed: 1 });
  });
});
