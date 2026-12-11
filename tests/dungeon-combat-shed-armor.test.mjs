import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, cleanupAgentSelfEffects } from '../scripts/dungeon-combat.mjs';
import { buildShedArmorEffect } from '../scripts/npc-timed-self-state.mjs';
import { realItem, scene, installGlobals, cleanup, MODULE } from './helpers/timed-self-state-harness.mjs';

// #1743: the Troll Warleader's Shed Armor on the real pf2e 8.7.2 text.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);
const shed = () => realItem('Troll Warleader', 'Shed Armor');
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'timedSelfState', targetId: null });
const KEY = 'shed-armor-troll-warleader';

describe('the module-authored effect', () => {
  it('sets AC to 26, removes flankability (all-around vision) and lasts one hour', () => {
    const e = buildShedArmorEffect();
    expect(e.type).toBe('effect');
    expect(e.name).toBe('Effect: Shed Armor');
    expect(e.system.rules).toEqual([
      { key: 'ActiveEffectLike', mode: 'override', path: 'system.attributes.ac.value', value: 26 },
      { key: 'ActiveEffectLike', mode: 'override', path: 'system.attributes.flanking.flankable', value: false },
    ]);
    expect(e.system.duration).toMatchObject({ unit: 'hours', value: 1 });
    expect(e.flags?.[MODULE]?.agentSelfEffect).toBeUndefined();
  });
  it('returns a fresh copy each time', () => {
    buildShedArmorEffect().system.rules.pop();
    expect(buildShedArmorEffect().system.rules).toHaveLength(2);
  });
});

describe('using Shed Armor', () => {
  it('is offered to a hurt Troll Warleader and not to an unhurt one', async () => {
    const hurt = scene([shed()], { hp: 100, maxHp: 200 });
    expect((await computeNpcSelfEntries(hurt.combat, hurt.combatant, 1)).map((e) => [e.family, e.name])).toEqual([['timedSelfState', 'Shed Armor']]);
    const whole = scene([shed()], { hp: 200, maxHp: 200 });
    expect(await computeNpcSelfEntries(whole.combat, whole.combatant, 1)).toEqual([]);
  });
  it('applies the effect with the AC and vision rules, heals 60, never above max, and is not agentSelfEffect', async () => {
    const item = shed();
    const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 200 });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toMatchObject({ performed: true });
    const effect = actor.effects[0];
    expect(effect.system.rules.map((r) => r.path)).toEqual(['system.attributes.ac.value', 'system.attributes.flanking.flankable']);
    expect(effect.system.duration).toMatchObject({ unit: 'hours', value: 1 });
    expect(effect.flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(effect.flags[MODULE].timedSelfState).toEqual({ entryKey: KEY });
    expect(actor.system.attributes.hp.value).toBe(160);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('heals only up to the maximum', async () => {
    const item = shed();
    const { combat, combatant, actor } = scene([item], { hp: 170, maxHp: 200 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(actor.system.attributes.hp.value).toBe(200);
  });
  it('stamps a one-hour lockout on the actor in world time', async () => {
    const item = shed();
    const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 200 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(actor.flags[MODULE].timedLockouts).toEqual({ [KEY]: state.worldTime + 3600 });
  });
  it('a second use inside the hour is refused and not offered; after the stamp passes it is available again', async () => {
    const item = shed();
    const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 200 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    actor.effects.length = 0; // the effect is gone but the lockout stands
    actor.system.attributes.hp.value = 50;
    state.worldTime += 3599;
    expect(await computeNpcSelfEntries(combat, combatant, 1)).toEqual([]);
    actor.createEmbeddedDocuments.mockClear();
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    state.worldTime += 1;
    expect(await computeNpcSelfEntries(combat, combatant, 1)).toHaveLength(1);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
  });
  it('the lockout survives the combat: it is on the actor, not the combat', async () => {
    const item = shed();
    const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 200 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(combat.setFlag).not.toHaveBeenCalled();
    expect(actor.setFlag).toHaveBeenCalledWith(MODULE, 'timedLockouts', expect.any(Object));
  });
  it('a failed effect creation spends nothing: no lockout, no heal, no card', async () => {
    const item = shed();
    const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 200 });
    actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error('boom'));
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(actor.flags[MODULE]?.timedLockouts).toBeUndefined();
    expect(actor.system.attributes.hp.value).toBe(100);
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('is not removed by the combat-end sweep of agent self-effects', async () => {
    const item = shed();
    const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 200 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await cleanupAgentSelfEffects(combat);
    expect(actor.effects).toHaveLength(1);
  });
  it('an unreadable clock keeps a stamped ability locked', async () => {
    const item = shed();
    const { combat, combatant, actor } = scene([item], { hp: 100, maxHp: 200 });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    actor.effects.length = 0;
    actor.system.attributes.hp.value = 50;
    state.worldTime = undefined;
    expect(await computeNpcSelfEntries(combat, combatant, 1)).toEqual([]);
  });
});
