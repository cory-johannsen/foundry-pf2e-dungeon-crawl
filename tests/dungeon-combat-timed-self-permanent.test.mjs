import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  computeNpcSelfEntries, computeNpcSummonEntries, executeNpcSelfCandidate, strikeUsable,
  timedSelfStateCandidates, swirlTimedSelfState, vanishOnDefeat, sweepExpiredTimedSelfStates,
} from '../scripts/dungeon-combat.mjs';
import { applyCandidateToTurnState } from '../scripts/agent-candidates.mjs';
import { realItem, scene, installGlobals, cleanup, MODULE } from './helpers/timed-self-state-harness.mjs';

// #1747: condition reduction, Recalibrate's permanent cost, Crimson Shroud's vanish and swirl, and the
// once-per-day senses, on the real pf2e 8.7.2 texts.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'timedSelfState', targetId: null });
const effectOf = (actor, name) => actor.effects.find((e) => (name ? e.name === name : e.flags?.[MODULE]?.timedSelfState));
const pray = () => realItem('Rotting Cultist', 'Pray to the Rotting God');
const recal = () => realItem('Clockwork Amalgam', 'Recalibrate');
const shroud = (who = 'Saviya') => { const i = realItem(who, 'Crimson Shroud'); i.system.frequency = { ...i.system.frequency, value: i.system.frequency.max }; return i; };
const beseech = (value = 1) => { const i = realItem('God Caller', 'Beseech the Spirits'); i.system.frequency = { ...i.system.frequency, value }; return i; };

/** A condition on an actor: PF2e's decreaseCondition lowers its value by one and removes it at zero. */
function withConditions(actor, list) {
  for (const [slug, value] of list) actor.conditions.push({ slug, value });
  actor.decreaseCondition = vi.fn(async (slug) => {
    const c = actor.conditions.find((x) => x.slug === slug);
    if (!c) return;
    if (c.value > 1) c.value -= 1;
    else actor.conditions.splice(actor.conditions.indexOf(c), 1);
  });
}
const valueOf = (actor, slug) => actor.conditions.find((c) => c.slug === slug)?.value ?? null;

describe('Pray to the Rotting God: reduceConditions', () => {
  it('heals 4d6+8, lowers Frightened and Sickened by 1 and leaves Slowed and a valueless condition alone', async () => {
    const item = pray();
    const { combat, combatant, actor } = scene([item], { hp: 40 });
    withConditions(actor, [['frightened', 2], ['sickened', 1], ['slowed', 2], ['blinded', null]]);
    state.rolls = [20];
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toMatchObject({ performed: true });
    expect(state.rolled).toContain('4d6+8');
    expect(actor.system.attributes.hp.value).toBe(60);
    expect(valueOf(actor, 'frightened')).toBe(1);
    expect(valueOf(actor, 'sickened')).toBeNull();
    expect(valueOf(actor, 'slowed')).toBe(2);
    expect(actor.conditions.some((c) => c.slug === 'blinded')).toBe(true);
    expect(actor.decreaseCondition.mock.calls.map((c) => c[0]).sort()).toEqual(['frightened', 'sickened']);
  });
  it('applies the +1 status bonus to attacks for 1 minute, not as agentSelfEffect', async () => {
    const item = pray();
    const { combat, combatant, actor } = scene([item], { hp: 40 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const effect = effectOf(actor);
    expect(effect.name).toBe('Effect: Pray to the Rotting God');
    expect(effect.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(effect.system.rules).toEqual([{ key: 'FlatModifier', selector: 'attack', type: 'status', value: 1 }]);
    expect(effect.flags[MODULE].agentSelfEffect).toBeUndefined();
  });
  it('the drawback: Slowed 1 for 10 minutes as an effect, unless the creature is already slowed', async () => {
    const item = pray();
    const { combat, combatant, actor } = scene([item], { hp: 40 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const drawback = actor.effects.find((e) => /slowed/.test(e.name));
    expect(drawback.system.duration).toMatchObject({ unit: 'minutes', value: 10 });
    expect(drawback.system.rules[0]).toMatchObject({ key: 'GrantItem', uuid: 'Compendium.pf2e.conditionitems.Item.xYTAsEpcJE1Ccni3', alterations: [{ property: 'badge-value', value: 1 }] });
    const again = scene([pray()], { hp: 40 });
    withConditions(again.actor, [['slowed', 1]]);
    await executeNpcSelfCandidate(again.combat, again.combatant, cand(again.actor.items[0]));
    expect(again.actor.effects.filter((e) => /slowed/.test(e.name))).toHaveLength(0);
  });
  it('is offered only to a hurt creature, spends its day use and cannot repeat', async () => {
    const item = pray();
    const full = scene([item], { hp: 100 });
    expect(await computeNpcSelfEntries(full.combat, full.combatant, 3)).toEqual([]);
    const hurt = scene([item], { hp: 40 });
    const entries = await computeNpcSelfEntries(hurt.combat, hurt.combatant, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ cost: 2, frequencyLabel: '1/day' });
    expect(entries[0].summary).toMatch(/4d6\+8.*except slowed.*slowed 1 for 10 minutes/);
    await executeNpcSelfCandidate(hurt.combat, hurt.combatant, cand(item));
    expect(item.update).toHaveBeenCalledWith({ 'system.frequency.value': 0 });
    expect(await executeNpcSelfCandidate(hurt.combat, hurt.combatant, cand(item))).toEqual({ performed: false });
  });
});

describe('Recalibrate: permanentCost', () => {
  const melee = (name, damage) => {
    const item = { name, type: 'melee', isMelee: true, system: { damageRolls: { a: { damage, damageType: 'slashing' } } }, flags: {} };
    item.getFlag = (m, k) => item.flags[m]?.[k];
    item.setFlag = vi.fn(async (m, k, v) => { (item.flags[m] ??= {})[k] = v; });
    return { type: 'strike', ready: true, item, label: name, slug: name.toLowerCase().replace(/ /g, '-'), variants: [{}] };
  };
  const arms = () => [melee('Arm A', '2d8+7'), melee('Arm B', '1d6+4'), melee('Arm C', '2d6+5'), melee('Arm D', '1d8+4'), melee('Arm E', '3d6+1')];
  it('heals 125 and deactivates only the lowest-damage melee Strike; strikeUsable is false for it and true for the rest', async () => {
    const item = recal();
    const actions = arms();
    const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 400, actions });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toMatchObject({ performed: true });
    expect(result.text).toMatch(/125/);
    expect(result.text).toMatch(/Arm B/);
    expect(actor.system.attributes.hp.value).toBe(225);
    expect(actions[1].item.setFlag).toHaveBeenCalledWith(MODULE, 'deactivated', true);
    for (const i of [0, 2, 3, 4]) expect(actions[i].item.setFlag).not.toHaveBeenCalled();
    expect(strikeUsable(actions[1])).toBe(false);
    for (const i of [0, 2, 3, 4]) expect(strikeUsable(actions[i]), actions[i].label).toBe(true);
    expect(actor.effects).toHaveLength(0);
  });
  it('each use takes the next lowest, and never the last Strike', async () => {
    const item = recal();
    const actions = arms().slice(0, 3);
    const { combat, combatant } = scene([item], { hp: 100, maxHp: 800, actions });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(actions.filter((a) => !strikeUsable(a)).map((a) => a.label)).toEqual(['Arm B', 'Arm C']);
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(strikeUsable(actions[0])).toBe(true);
  });
  it('is refused with fewer than two melee Strikes: nothing healed, nothing flagged', async () => {
    for (const actions of [[], [melee('Only Arm', '1d4')]]) {
      const item = recal();
      const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 400, actions });
      expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
      expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
      expect(actor.system.attributes.hp.value).toBe(100);
      expect(actions.every((a) => a.item.setFlag.mock.calls.length === 0)).toBe(true);
      expect(item.toMessage).not.toHaveBeenCalled();
    }
  });
  it('is offered with the owner-review wording only to a hurt creature that has arms to spare', async () => {
    const item = recal();
    const full = scene([item], { hp: 400, maxHp: 400, actions: arms() });
    expect(await computeNpcSelfEntries(full.combat, full.combatant, 3)).toEqual([]);
    const hurt = scene([item], { hp: 100, maxHp: 400, actions: arms() });
    const [entry] = await computeNpcSelfEntries(hurt.combat, hurt.combatant, 3);
    expect(entry).toMatchObject({ cost: 2, name: 'Recalibrate' });
    expect(entry.summary).toMatch(/permanently deactivates its lowest-damage melee attack/);
  });
});

describe('Crimson Shroud', () => {
  it('applies the module effect (fast healing 9 for 1 minute) with the creature own number, not agentSelfEffect', async () => {
    const item = shroud();
    const { combat, combatant, actor } = scene([item]);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
    const effect = effectOf(actor);
    expect(effect.name).toBe('Effect: Crimson Shroud');
    expect(effect.system.rules).toEqual([{ key: 'FastHealing', type: 'fast-healing', value: 9 }]);
    expect(effect.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(effect.flags[MODULE].timedSelfState).toEqual({ entryKey: 'crimson-shroud-saviya' });
    expect(effect.flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(item.update).toHaveBeenCalledWith({ 'system.frequency.value': 6 });
    const talaro = shroud('Talaro');
    const t = scene([talaro]);
    await executeNpcSelfCandidate(t.combat, t.combatant, cand(talaro));
    expect(effectOf(t.actor).system.rules[0].value).toBe(7);
  });
  it('the Interact is its own 1-action candidate: +1 circumstance AC until its next turn, once, only while the shroud is up', async () => {
    const item = shroud();
    const { combat, combatant, actor } = scene([item]);
    expect(timedSelfStateCandidates(combat, combatant)).toEqual([]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const swirl = timedSelfStateCandidates(combat, combatant).find((c) => c.type === 'swirlTimedSelfState');
    expect(swirl).toMatchObject({ cost: 1, name: 'Swirl Crimson Shroud', traits: ['manipulate'] });
    expect(swirl.summary).toMatch(/\+1 circumstance bonus to AC until the start of its next turn/);
    const summons = await computeNpcSummonEntries(combat, combatant, 1);
    expect(summons.map((e) => e.type)).toEqual(['swirlTimedSelfState']);
    expect(await computeNpcSummonEntries(combat, combatant, 0)).toEqual([]);
    const result = await swirlTimedSelfState(combat, combatant, { effectId: swirl.effectId });
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    const ac = effectOf(actor, 'Effect: Crimson Shroud (swirled)');
    expect(ac.system.rules).toEqual([{ key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: 1 }]);
    expect(ac.system.duration).toMatchObject({ unit: 'rounds', value: 1, expiry: 'turn-start' });
    expect(timedSelfStateCandidates(combat, combatant).find((c) => c.type === 'swirlTimedSelfState')).toBeUndefined();
    expect(await swirlTimedSelfState(combat, combatant, { effectId: swirl.effectId })).toEqual({ performed: false });
    expect(applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, swirl).actionsRemaining).toBe(2);
  });
  it('a swirl with no shroud, or a shroud that ended, is refused', async () => {
    const item = shroud();
    const { combat, combatant, actor } = scene([item]);
    expect(await swirlTimedSelfState(combat, combatant, { effectId: 'nope' })).toEqual({ performed: false });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const effectId = effectOf(actor).id;
    actor.effects.length = 0;
    expect(await swirlTimedSelfState(combat, combatant, { effectId })).toEqual({ performed: false });
  });
  it('a defeat while the shroud is up flags the token vanished and posts one GM note', async () => {
    const item = shroud();
    const { combat, combatant, actor, token } = scene([item]);
    const flags = {};
    token.getFlag = vi.fn((m, k) => flags[`${m}.${k}`]);
    token.setFlag = vi.fn(async (m, k, v) => { flags[`${m}.${k}`] = v; });
    globalThis.ChatMessage.getWhisperRecipients = vi.fn(() => [{ id: 'gm1' }]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await vanishOnDefeat(combatant);
    expect(token.setFlag).toHaveBeenCalledWith(MODULE, 'vanished', true);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0]).toMatchObject({ whisper: ['gm1'] });
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toMatch(/vanish/);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).not.toMatch(/by hand/); // #1938: the module now handles the body
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toMatch(/gear stays as a loot pile.*removed once the gear is taken/);
    await vanishOnDefeat(combatant);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(effectOf(actor)).toBeTruthy();
  });
  it('a defeat without a shroud (or with another timed state) flags nothing', async () => {
    const harden = realItem('Zecui Horde', 'Harden Chitin');
    const { combat, combatant, token } = scene([harden]);
    token.setFlag = vi.fn(async () => {});
    await vanishOnDefeat(combatant);
    await executeNpcSelfCandidate(combat, combatant, cand(harden));
    await vanishOnDefeat(combatant);
    expect(token.setFlag).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
  it('the shroud swept after its minute keeps no recharge and stays a world-time state', async () => {
    const item = shroud();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    combat.round += 50;
    await sweepExpiredTimedSelfStates(combat);
    expect(effectOf(actor)).toBeTruthy();
  });
});

describe('Beseech the Spirits: once per day', () => {
  it('grants lifesense 60 feet and all-around vision for 10 minutes and spends the day use', async () => {
    const item = beseech();
    const { combat, combatant, actor } = scene([item]);
    expect((await computeNpcSelfEntries(combat, combatant, 3))[0]).toMatchObject({ cost: 1, frequencyLabel: '1/day' });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
    const effect = effectOf(actor);
    expect(effect.name).toBe('Effect: Beseech the Spirits');
    expect(effect.system.duration).toMatchObject({ unit: 'minutes', value: 10 });
    expect(effect.system.rules[0]).toMatchObject({ key: 'Sense', selector: 'lifesense', range: 60 });
    expect(item.update).toHaveBeenCalledWith({ 'system.frequency.value': 0 });
  });
  it('is neither offered nor run once the day use is spent', async () => {
    const item = beseech(0);
    const { combat, combatant, actor } = scene([item]);
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(actor.effects).toHaveLength(0);
  });
});
