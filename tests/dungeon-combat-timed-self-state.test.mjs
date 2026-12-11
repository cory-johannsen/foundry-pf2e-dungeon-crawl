import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  computeNpcSelfEntries, computeNpcSummonEntries, executeNpcSelfCandidate, cleanupAgentSelfEffects,
  endTimedSelfState, timedSelfStateCandidates, handleTimedSelfStateEffectDeleted, endTimedSelfStatesOnDefeat,
  endTimedSelfStatesAtCombatEnd, sweepExpiredTimedSelfStates,
} from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { realItem, scene, installGlobals, cleanup, rechargeAt, MODULE } from './helpers/timed-self-state-harness.mjs';

// #1743: Ectoplasmic Form and Death Gasp (timed coupled self-states), on the real pf2e 8.7.2 texts.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'timedSelfState', targetId: null });
const ecto = () => realItem('Wyrmwraith', 'Ectoplasmic Form');
const gasp = (who) => realItem(who, 'Death Gasp');
const effectOf = (actor) => actor.effects.find((e) => e.flags?.[MODULE]?.timedSelfState);

describe('parsing', () => {
  it('the table entries parse as the timedSelfState family; an unmatched text and a teleport entry do not', () => {
    expect(parseSelfAbility(ecto())).toMatchObject({ family: 'timedSelfState', cost: 1, params: { entryKey: 'ectoplasmic-form-wyrmwraith' } });
    expect(parseSelfAbility(gasp('Etioling Blightmage'))).toMatchObject({ family: 'timedSelfState', params: { entryKey: 'death-gasp-etioling-blightmage' } });
    const changed = ecto();
    changed.system.description.value += ' Extra.';
    expect(parseSelfAbility(changed)).toBeNull();
    expect(parseSelfAbility(realItem('Zomok', 'Forest Step'))).toBeNull();
    expect(parseSelfAbility(realItem('Moon Hag', 'Ride the Moonbeams'))).toBeNull();
  });
  it('a different action count than the entry disables it', () => {
    const item = ecto();
    item.system.actions = { value: 2 };
    expect(parseSelfAbility(item)).toBeNull();
  });
});

describe('Ectoplasmic Form', () => {
  it('is offered once, as a 1-action timedSelfState entry', async () => {
    const { combat, combatant } = scene([ecto()]);
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'timedSelfState', cost: 1, name: 'Ectoplasmic Form', targetId: null });
    expect(await computeNpcSelfEntries(combat, combatant, 0)).toEqual([]);
  });
  it('sets both flags before the effect exists, applies it for the rolled rounds, and is not agentSelfEffect', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    state.rolls = [3];
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toMatchObject({ performed: true });
    expect(state.rolled).toContain('1d4');
    const order = [];
    for (const call of actor.setFlag.mock.invocationCallOrder) order.push(['flag', call]);
    for (const call of actor.createEmbeddedDocuments.mock.invocationCallOrder) order.push(['create', call]);
    order.sort((a, b) => a[1] - b[1]);
    expect(order.map((o) => o[0])).toEqual(['flag', 'flag', 'create']);
    expect(actor.flags.pf2e).toEqual({ ectoplasmicFormAC: 43, ectoplasmicFormTempHP: 100 });
    const effect = effectOf(actor);
    expect(effect.system.duration).toMatchObject({ unit: 'rounds', value: 3 });
    expect(effect.flags[MODULE].timedSelfState).toEqual({ entryKey: 'ectoplasmic-form-wyrmwraith', endsAtRound: combat.round + 3 });
    expect(effect.flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(rechargeAt(combat, combatant, 'ectoplasmic-form')).toBeNull();
  });
  it('the Elder Wyrmwraith uses its own values', async () => {
    const item = realItem('Elder Wyrmwraith', 'Ectoplasmic Form');
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(actor.flags.pf2e).toEqual({ ectoplasmicFormAC: 52, ectoplasmicFormTempHP: 125 });
  });
  it('is not offered while active or while recharging, and the second use is refused', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    actor.createEmbeddedDocuments.mockClear();
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('offers the free-action early end only while the effect is on the actor; ending it clears the flags, removes the effect and starts the 1d4 recharge', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    expect(timedSelfStateCandidates(combat, combatant)).toEqual([]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const [end] = timedSelfStateCandidates(combat, combatant);
    expect(end).toMatchObject({ type: 'endTimedSelfState', cost: 0, name: 'End Ectoplasmic Form' });
    const summons = await computeNpcSummonEntries(combat, combatant, 0);
    expect(summons.map((e) => e.type)).toEqual(['endTimedSelfState']);
    state.rolls = [2];
    const result = await endTimedSelfState(combat, combatant, { reason: 'earlyEnd' });
    expect(result.performed).toBe(true);
    expect(effectOf(actor)).toBeUndefined();
    expect(actor.flags.pf2e).toEqual({});
    expect(rechargeAt(combat, combatant, 'ectoplasmic-form')).toBe(combat.round + 2);
    expect(timedSelfStateCandidates(combat, combatant)).toEqual([]);
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    combat.round += 2;
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toHaveLength(1);
  });
  it('natural expiry (the effect deleted) does the same, once', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    state.combats = [combat];
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const effect = effectOf(actor);
    await effect.delete();
    state.rolls = [3];
    await handleTimedSelfStateEffectDeleted(effect);
    expect(actor.flags.pf2e).toEqual({});
    expect(rechargeAt(combat, combatant, 'ectoplasmic-form')).toBe(combat.round + 3);
    state.rolls = [4];
    await handleTimedSelfStateEffectDeleted(effect);
    expect(rechargeAt(combat, combatant, 'ectoplasmic-form')).toBe(combat.round + 3);
  });
  it('an early end followed by the delete hook recharges once', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    state.combats = [combat];
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const effect = effectOf(actor);
    state.rolls = [1, 4];
    await endTimedSelfState(combat, combatant, { reason: 'earlyEnd' });
    await handleTimedSelfStateEffectDeleted(effect);
    expect(rechargeAt(combat, combatant, 'ectoplasmic-form')).toBe(combat.round + 1);
  });
  it('the flags are cleared when the combat is deleted, and the effect goes with it', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await endTimedSelfStatesAtCombatEnd(combat);
    expect(effectOf(actor)).toBeUndefined();
    expect(actor.flags.pf2e).toEqual({});
    expect(rechargeAt(combat, combatant, 'ectoplasmic-form')).toBeNull();
  });
  it('a stale effect past its round is swept; one still inside its duration is left', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    state.rolls = [2];
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await sweepExpiredTimedSelfStates(combat);
    expect(effectOf(actor)).toBeTruthy();
    combat.round += 3;
    state.rolls = [2];
    await sweepExpiredTimedSelfStates(combat);
    expect(effectOf(actor)).toBeUndefined();
    expect(actor.flags.pf2e).toEqual({});
    expect(rechargeAt(combat, combatant, 'ectoplasmic-form')).toBe(combat.round + 2);
  });
  it('a failed effect creation leaves no flags and spends nothing', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error('boom'));
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(actor.flags.pf2e).toEqual({});
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('the combat-end sweep of agent self-effects leaves it alone', async () => {
    const item = ecto();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await cleanupAgentSelfEffects(combat);
    expect(effectOf(actor)).toBeTruthy();
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe('Death Gasp', () => {
  it('applies the plain effect with the stated cap, and the Etioling variant for that creature', async () => {
    const a = gasp('Relictner Eroder');
    const ctxA = scene([a]);
    await executeNpcSelfCandidate(ctxA.combat, ctxA.combatant, cand(a));
    expect(state.effectLookups.at(-1)).toMatch(/lyeRL7khixdlJsaf$/);
    expect(effectOf(ctxA.actor).system.duration).toMatchObject({ unit: 'rounds', value: 12 });
    const b = gasp('Etioling Blightmage');
    const ctxB = scene([b]);
    await executeNpcSelfCandidate(ctxB.combat, ctxB.combatant, cand(b));
    expect(state.effectLookups.at(-1)).toMatch(/5x0XpNftvx9uGbXt$/);
    expect(effectOf(ctxB.actor).system.duration).toMatchObject({ unit: 'rounds', value: 8 });
  });
  it.each([[0, 5], [3, 8], [-1, 4]])('with no stated cap the duration is 5 plus the Constitution modifier (Con %i -> %i rounds)', async (con, rounds) => {
    const item = gasp('Gray Gardener Enforcer');
    const { combat, combatant, actor } = scene([item], { con });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(effectOf(actor).system.duration).toMatchObject({ unit: 'rounds', value: rounds });
    expect(effectOf(actor).flags[MODULE].timedSelfState.endsAtRound).toBe(combat.round + rounds);
  });
  it('has no early end, no flags and no recharge, and is offered once', async () => {
    const item = gasp('Iloise (7-8)');
    const { combat, combatant, actor } = scene([item]);
    expect(await computeNpcSelfEntries(combat, combatant, 1)).toHaveLength(1);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(timedSelfStateCandidates(combat, combatant)).toEqual([]);
    expect(actor.setFlag).not.toHaveBeenCalled();
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    state.combats = [combat];
    await handleTimedSelfStateEffectDeleted(effectOf(actor));
    expect(rechargeAt(combat, combatant, 'death-gasp')).toBeNull();
  });
  it('ends when the creature is dropped or reduced to 0, and only Death Gasp does', async () => {
    const item = gasp('Gurgist Mauler');
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await endTimedSelfStatesOnDefeat(actor);
    expect(effectOf(actor)).toBeUndefined();
    const e = ecto();
    const ctx = scene([e]);
    await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand(e));
    await endTimedSelfStatesOnDefeat(ctx.actor);
    expect(effectOf(ctx.actor)).toBeTruthy();
  });
  it('the effect is untouched by the combat-end sweep of agent self-effects', async () => {
    const item = gasp('Lifeleecher Brawler');
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await cleanupAgentSelfEffects(combat);
    expect(effectOf(actor)).toBeTruthy();
  });
  it('an unresolvable effect spends nothing and offers nothing', async () => {
    const item = gasp('Gurgist Mauler');
    const { combat, combatant, actor } = scene([item]);
    globalThis.fromUuid = async () => null;
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('the early end is registered in the shared vocabulary', () => {
  it('ranks, ids, labels and classifies the endTimedSelfState type', async () => {
    const { TYPE_RANK, buildNpcSummonVocabulary, buildNpcSummonCandidates } = await import('../scripts/npc-summon-vocabulary.mjs');
    const { CANDIDATE_TYPE_CLASS } = await import('../scripts/form-state.mjs');
    const { publicActionLabel } = await import('../scripts/agent-action-display.mjs');
    expect(TYPE_RANK.endTimedSelfState).toBeTypeOf('number');
    expect(CANDIDATE_TYPE_CLASS.endTimedSelfState).toBe('other');
    const item = ecto();
    const { combat, combatant } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const entries = await computeNpcSummonEntries(combat, combatant, 0);
    const vocabulary = buildNpcSummonVocabulary({ npcSummonEntries: entries });
    expect(vocabulary).toHaveLength(1);
    const candidates = buildNpcSummonCandidates({ npcSummonVocabulary: vocabulary, picks: [{ type: 'endTimedSelfState', slug: vocabulary[0].slug }] });
    expect(candidates).toHaveLength(1);
    expect(candidates[0].id).toBe(`endTimedSelfState:${vocabulary[0].effectId}`);
    expect(publicActionLabel(candidates[0])).toBe('End Ectoplasmic Form');
  });
});
