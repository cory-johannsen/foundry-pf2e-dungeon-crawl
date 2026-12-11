import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { setOwnStateTable } from '../scripts/npc-own-state.mjs';
import { recordGrab } from '../scripts/dungeon-strike-riders.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { TABLE, realItem, world, installEffectDocs } from './helpers/own-state-world.mjs';

// #1686 Task 5: Overtake Soul (a reviewed `killSave` own-state entry): a Grabbed living creature, Fortitude DC 39
// (incapacitation), dies on a failure or critical failure, the user gains 10 temporary HP.
const OUTCOME = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };
let saveRolls;
beforeEach(() => {
  installGlobals();
  installEffectDocs();
  setOwnStateTable(TABLE);
  saveRolls = [];
});
afterEach(() => {
  setOwnStateTable(null);
  vi.restoreAllMocks();
});

/** The grabbed creature: a living NPC by default. `degree` is the Fortitude save's degree of success. */
function victimOf(w, { traits = [], type = 'npc', degree = 'failure', grabbed = true } = {}) {
  const hp = { value: 30, max: 30, temp: 0 };
  const actor = {
    id: 'v1', type, name: 'Victim', conditions: grabbed ? [{ slug: 'grabbed', value: 1 }] : [],
    itemTypes: { effect: [] }, flags: {}, system: { traits: { value: traits }, attributes: { hp } },
    saves: { fortitude: { roll: vi.fn(async (args) => { saveRolls.push(args); return { degreeOfSuccess: OUTCOME[degree], total: 20, dice: [{ results: [{ result: 10 }] }] }; }) } },
    update: vi.fn(async (c) => { if ('system.attributes.hp.value' in c) hp.value = c['system.attributes.hp.value']; }),
    increaseCondition: vi.fn(async () => {}),
    toggleStatusEffect: vi.fn(async () => {}),
  };
  const victim = {
    id: 'v1', name: 'Victim', isDefeated: false, actor, combat: w.combat,
    token: { x: 100, y: 0, width: 1, height: 1, disposition: 1, uuid: 'Scene.s.Token.v1' },
    toggleDefeated: vi.fn(async () => { victim.isDefeated = true; }),
  };
  w.combat.combatants.push(victim);
  w.combat.turns.push(victim);
  return victim;
}

async function setup({ victim: victimOpts = {}, noGrab = false, turnState = null, temp = 0 } = {}) {
  const item = realItem('Overtake Soul');
  const w = world({ items: [item], temp, turnState });
  const victim = victimOf(w, victimOpts);
  if (!noGrab) await recordGrab(w.combat, w.npc, victim, { limb: 'claws' });
  return { item, w, victim };
}
const offered = (w, remaining = 3) => computeNpcSelfEntries(w.combat, w.npc, remaining);
async function offerAndRun(s) {
  const out = await offered(s.w);
  const entry = out.find((e) => e.itemId === s.item.id);
  expect(entry, 'must be offered before executing').toBeTruthy();
  const candidate = { type: 'npcSelf', family: entry.family, itemId: s.item.id, targetId: entry.targetId ?? null };
  return { candidate, result: await executeNpcSelfCandidate(s.w.combat, s.w.npc, candidate) };
}

describe('Overtake Soul: the offer', () => {
  it('is offered with a Grabbed living creature and no attack action yet', async () => {
    const s = await setup();
    const out = await offered(s.w);
    expect(out).toEqual([expect.objectContaining({ itemId: s.item.id, name: 'Overtake Soul', family: 'ownState', cost: 1 })]);
  });
  it('is not offered without a grab record of its own (a Grabbed creature it does not hold is not a target)', async () => {
    const s = await setup({ noGrab: true });
    expect(await offered(s.w)).toEqual([]);
  });
  it('is not offered when the creature is no longer Grabbed', async () => {
    const s = await setup({ victim: { grabbed: false } });
    expect(await offered(s.w)).toEqual([]);
  });
  it('is not offered against a construct, an undead or another non-living creature', async () => {
    for (const trait of ['construct', 'undead', 'elemental', 'spirit']) {
      const s = await setup({ victim: { traits: [trait] } });
      expect(await offered(s.w), trait).toEqual([]);
    }
  });
  it('is offered before any attack action and not after a Strike (attack action used this turn)', async () => {
    const fresh = await setup({ turnState: { attackActionUsed: false } });
    expect(await offered(fresh.w)).toHaveLength(1);
    const after = await setup({ turnState: { attackActionUsed: true } });
    expect(await offered(after.w)).toEqual([]);
  });
  it('is not offered with no action left', async () => {
    const s = await setup();
    expect(await offered(s.w, 0)).toEqual([]);
  });
});

describe('Overtake Soul: execution', () => {
  it.each(['failure', 'criticalFailure'])('a %s on the Fortitude DC 39 save kills the target and gives 10 temporary HP', async (degree) => {
    const s = await setup({ victim: { degree } });
    const { result } = await offerAndRun(s);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(saveRolls).toHaveLength(1);
    expect(saveRolls[0].dc).toEqual({ value: 39 });
    expect(saveRolls[0].extraRollOptions).toEqual(expect.arrayContaining(['damaging-effect', 'death', 'divine', 'incapacitation']));
    expect(s.victim.actor.system.attributes.hp.value).toBe(0);
    expect(s.victim.isDefeated).toBe(true);
    expect(s.w.actor.system.attributes.hp.temp).toBe(10);
    expect(s.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('keeps a larger existing temporary HP value and never stacks to 20', async () => {
    const big = await setup({ temp: 15 });
    await offerAndRun(big);
    expect(big.w.actor.system.attributes.hp.temp).toBe(15);
    const small = await setup({ temp: 4 });
    await offerAndRun(small);
    expect(small.w.actor.system.attributes.hp.temp).toBe(10);
    const equal = await setup({ temp: 10 });
    await offerAndRun(equal);
    expect(equal.w.actor.system.attributes.hp.temp).toBe(10);
    for (const s of [big, small, equal]) expect(s.w.actor.created).toHaveLength(0); // the linked effect is just the 10 temp HP: not created
  });
  it('a player character failing the save goes to 0 HP and gets the Dead status (the module\'s save-or-die path), not Dying', async () => {
    const s = await setup({ victim: { type: 'character' } });
    const { result } = await offerAndRun(s);
    expect(result.performed).toBe(true);
    expect(s.victim.actor.toggleStatusEffect).toHaveBeenCalledWith('dead', { active: true, overlay: true });
    expect(s.victim.actor.increaseCondition).not.toHaveBeenCalled();
    expect(s.w.actor.system.attributes.hp.temp).toBe(10);
  });
  it.each(['success', 'criticalSuccess'])('a %s changes nothing but the action is spent and the card posts', async (degree) => {
    const s = await setup({ victim: { degree } });
    const { result } = await offerAndRun(s);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(s.victim.actor.system.attributes.hp.value).toBe(30);
    expect(s.victim.isDefeated).toBe(false);
    expect(s.w.actor.system.attributes.hp.temp).toBe(0);
    expect(s.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('a target that stopped being valid by execution time aborts with nothing spent', async () => {
    const mutations = [
      (s) => { s.victim.actor.conditions.length = 0; },
      (s) => { s.victim.actor.system.traits.value.push('undead'); },
      (s) => { s.victim.isDefeated = true; },
      (s) => { s.w.combat.getFlag = () => undefined; },
    ];
    for (const mutate of mutations) {
      const s = await setup();
      const out = await offered(s.w);
      const candidate = { type: 'npcSelf', family: out[0].family, itemId: s.item.id, targetId: null };
      mutate(s);
      const result = await executeNpcSelfCandidate(s.w.combat, s.w.npc, candidate);
      expect(result.performed).toBe(false);
      expect(saveRolls).toHaveLength(0);
      expect(s.item.toMessage).not.toHaveBeenCalled();
      expect(s.w.actor.system.attributes.hp.temp).toBe(0);
    }
  });
  it('refuses with nothing spent once an attack action was used between offer and execution', async () => {
    const s = await setup({ turnState: { attackActionUsed: false } });
    const out = await offered(s.w);
    const candidate = { type: 'npcSelf', family: out[0].family, itemId: s.item.id, targetId: null };
    s.w.flags.agentTurnState.attackActionUsed = true;
    expect((await executeNpcSelfCandidate(s.w.combat, s.w.npc, candidate)).performed).toBe(false);
    expect(saveRolls).toHaveLength(0);
  });
});
