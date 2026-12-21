import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  computeNpcSelfEntries, executeNpcSelfCandidate, endMoveActionStates, isMoveActionCandidate, setTimedStrikeSeam,
  endTimedSelfStatesAtCombatEnd, sweepExpiredTimedSelfStates, strikeRecordsOf,
} from '../scripts/dungeon-combat.mjs';
import { hostileTargetIdsOf } from '../scripts/antagonize.mjs';
import { buildNpcSelfVocabulary, applyCandidateToTurnState } from '../scripts/agent-candidates.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { realItem, scene, installGlobals, cleanup, MODULE } from './helpers/timed-self-state-harness.mjs';

// #1747: the end rules, the after-Strike effects and the escalation of the self-effect vocabulary entries,
// on the real pf2e 8.7.2 texts.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(() => { setTimedStrikeSeam(null); cleanup(); });
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'timedSelfState', targetId: null });
const effectOf = (actor) => actor.effects.find((e) => e.flags?.[MODULE]?.timedSelfState);
const harden = () => realItem('Zecui Horde', 'Harden Chitin');
const slam = () => realItem('Angazhani', 'Defensive Slam');
const monologue = (who = 'Grachius Alazario') => realItem(who, 'Monologue');
const phalanx = () => realItem('Hobgoblin Veteran Regiment', 'Hobgoblin Phalanx');
const imbue = () => realItem('Demonbane Warrior', 'Imbue Righteousness');
const stance = () => ({ ...realItem('Hero Hunter', "Hunter's Precision"), id: 'st1' });
const foe = { id: 'foe1' };

describe('parsing', () => {
  it('the new entries parse as the timedSelfState family, with their own cost and the item frequency', () => {
    expect(parseSelfAbility(harden())).toMatchObject({ family: 'timedSelfState', cost: 1, frequency: null, params: { entryKey: 'harden-chitin-zecui-horde' } });
    expect(parseSelfAbility(slam())).toMatchObject({ family: 'timedSelfState', cost: 2 });
    expect(parseSelfAbility(monologue())).toMatchObject({ family: 'timedSelfState', cost: 0, frequency: null });
    expect(parseSelfAbility(realItem('God Caller', 'Beseech the Spirits'))).toMatchObject({ cost: 1, frequency: { max: 1, per: 'day' } });
  });
});

describe('Harden Chitin: endsOn moveAction', () => {
  it('is applied with the effect own unlimited duration and is not agentSelfEffect', async () => {
    const item = harden();
    const { combat, combatant, actor } = scene([item]);
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toMatch(/until it next takes a move action/);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
    const effect = effectOf(actor);
    expect(effect.system.duration.unit).toBe('unlimited');
    expect(effect.flags[MODULE].timedSelfState).toEqual({ entryKey: 'harden-chitin-zecui-horde' });
    expect(effect.flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
  });
  it('a move action ends it; a Strike candidate, a spell or nothing at all does not', async () => {
    const item = harden();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(await endMoveActionStates(combat, combatant, { type: 'strike', targetId: 'x' })).toBe(false);
    expect(await endMoveActionStates(combat, combatant, { type: 'npcSelf', family: 'selfHeal' })).toBe(false);
    expect(await endMoveActionStates(combat, combatant, null)).toBe(false);
    expect(effectOf(actor)).toBeTruthy();
    expect(await endMoveActionStates(combat, combatant, { type: 'stride', posture: 'approach' })).toBe(true);
    expect(effectOf(actor)).toBeUndefined();
    expect(item.system.frequency).toBeNull();
  });
  it('an ability with the move trait ends it as well, and a creature that never moves keeps it', async () => {
    expect(isMoveActionCandidate({ type: 'stride' })).toBe(true);
    expect(isMoveActionCandidate({ type: 'npcMove', traits: ['move'] })).toBe(true);
    expect(isMoveActionCandidate({ type: 'npcMove', traits: ['attack'] })).toBe(false);
    const item = harden();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    combat.round += 4;
    await sweepExpiredTimedSelfStates(combat);
    expect(effectOf(actor)).toBeTruthy();
    expect(await endMoveActionStates(combat, combatant, { type: 'npcMove', traits: ['move'] })).toBe(true);
  });
  it('another creature move does not end it', async () => {
    const item = harden();
    const { combat, combatant, actor } = scene([item]);
    const other = scene([], { name: 'Other' });
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(await endMoveActionStates(combat, other.combatant, { type: 'stride' })).toBe(false);
    expect(effectOf(actor)).toBeTruthy();
  });
  it('is gone when the combat ends', async () => {
    const item = harden();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await endTimedSelfStatesAtCombatEnd(combat);
    expect(effectOf(actor)).toBeUndefined();
  });
});

describe('Defensive Slam: afterStrike', () => {
  const seam = (outcome = 'success') => {
    const strikeAt = vi.fn(async () => outcome);
    setTimedStrikeSeam({ pick: () => ({ target: foe, slug: 'fist' }), strikeAt });
    return strikeAt;
  };
  it('is offered with a legal Strike, naming its target, and not offered without one', async () => {
    const item = slam();
    const { combat, combatant } = scene([item]);
    setTimedStrikeSeam({ pick: () => null });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    seam();
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ cost: 2, targetId: 'foe1', afterStrike: true });
    expect(await computeNpcSelfEntries(combat, combatant, 1)).toEqual([]);
  });
  it('makes one Strike at the turn MAP variant, then applies +2 AC until the next turn start', async () => {
    const item = slam();
    const { combat, combatant, actor } = scene([item]);
    const strikeAt = seam();
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toMatchObject({ performed: true, attacks: 1, strikeRecords: [{ slug: 'fist', targetId: 'foe1', outcome: 'success' }] });
    expect(strikeAt).toHaveBeenCalledTimes(1);
    expect(strikeAt.mock.calls[0].slice(2, 5)).toEqual([foe, 'fist', 0]);
    const effect = effectOf(actor);
    expect(effect.system.duration).toMatchObject({ unit: 'rounds', value: 1, expiry: 'turn-start' });
    expect(effect.flags[MODULE].timedSelfState).toEqual({ entryKey: 'defensive-slam-angazhani', endsAtRound: combat.round + 1 });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('the AC bonus still applies when the Strike misses', async () => {
    const item = slam();
    const { combat, combatant, actor } = scene([item]);
    seam('failure');
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
    expect(effectOf(actor)).toBeTruthy();
  });
  it('nothing is applied or spent when no Strike can be made', async () => {
    const item = slam();
    const { combat, combatant, actor } = scene([item]);
    setTimedStrikeSeam({ pick: () => ({ target: foe, slug: 'fist' }), strikeAt: vi.fn(async () => null) });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    setTimedStrikeSeam({ pick: () => null });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(effectOf(actor)).toBeUndefined();
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('the vocabulary names the Strike target, the Strike is hostile to it and counts toward MAP', async () => {
    const item = slam();
    const { combat, combatant } = scene([item]);
    seam();
    const [entry] = buildNpcSelfVocabulary({ npcSelfEntries: await computeNpcSelfEntries(combat, combatant, 3) });
    expect(entry).toMatchObject({ type: 'npcSelf', afterStrike: true, targetId: 'foe1', cost: 2 });
    expect(hostileTargetIdsOf(entry)).toEqual(['foe1']);
    expect(hostileTargetIdsOf({ type: 'npcSelf', family: 'selfHeal', targetId: null })).toEqual([]);
    const next = applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, { ...entry, attacks: 1 });
    expect(next).toMatchObject({ actionsRemaining: 1, mapIncrement: 1, attackActionUsed: true });
  });
  it('the Strike records reach the turn log through strikeRecordsOf', () => {
    const records = [{ slug: 'fist', targetId: 'foe1', outcome: 'success' }];
    expect(strikeRecordsOf({ type: 'npcSelf' }, { performed: true, strikeRecords: records })).toEqual(records);
    expect(strikeRecordsOf({ type: 'npcSelf' }, { performed: true })).toEqual([]);
  });
});

describe('effects that end at the next turn start', () => {
  it('Hobgoblin Phalanx and Imbue Righteousness last one round and are swept after it', async () => {
    for (const make of [phalanx, imbue]) {
      const item = make();
      const { combat, combatant, actor } = scene([item]);
      expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
      const effect = effectOf(actor);
      expect(effect.system.duration).toMatchObject({ unit: 'rounds', value: 1, expiry: 'turn-start' });
      expect(effect.flags[MODULE].timedSelfState.endsAtRound).toBe(combat.round + 1);
      await sweepExpiredTimedSelfStates(combat);
      expect(effectOf(actor)).toBeTruthy();
      combat.round += 2;
      await sweepExpiredTimedSelfStates(combat);
      expect(effectOf(actor)).toBeUndefined();
    }
  });
  it('Imbue Righteousness gives Strikes the holy trait and 1d6 spirit against unholy creatures', async () => {
    const item = imbue();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const rules = effectOf(actor).system.rules;
    expect(rules.find((r) => r.key === 'DamageDice')).toMatchObject({ damageType: 'spirit', diceNumber: 1, dieSize: 'd6', predicate: ['target:trait:unholy'] });
    expect(rules.filter((r) => r.key === 'ItemAlteration').map((r) => `${r.itemType}:${r.value}`)).toEqual(['melee:holy', 'weapon:holy']);
  });
  it('Hunter Precision is a stance that lasts the encounter, replaces another stance and ends with the combat', async () => {
    const item = stance();
    const { combat, combatant, actor } = scene([item]);
    const other = { id: 'old1', type: 'effect', name: 'Stance: Other', system: { traits: { value: ['stance'] } }, parent: actor };
    actor.effects.push(other);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['old1']);
    expect(effectOf(actor).system.duration.unit).toBe('unlimited');
    expect(effectOf(actor).system.rules.find((r) => r.key === 'DamageDice' && r.diceNumber === 2)).toMatchObject({ dieSize: 'd8', category: 'precision' });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    await endTimedSelfStatesAtCombatEnd(combat);
    expect(effectOf(actor)).toBeUndefined();
  });
});

describe('a troop (#3445)', () => {
  it('Hunter Precision: the stance lands on every segment actor as a plain mirror (no timedSelfState record) and the previous stance ends on every segment', async () => {
    const item = stance();
    const { combat, combatant, actor } = scene([item]);
    actor.system.traits = { value: ['troop'] };
    actor.type = 'npc';
    const oldOn = (a) => ({ id: `${a.id}-old`, type: 'effect', name: 'Stance: Other', system: { traits: { value: ['stance'] }, context: { origin: { item: 'Actor.x.Item.o' } } }, parent: a });
    const seg = { id: 'seg2', uuid: 'Scene.s.Token.t2.Actor.seg2', type: 'npc', system: { traits: { value: ['troop'] } }, itemTypes: { effect: [] }, created: [] };
    seg.itemTypes.effect.push(oldOn(seg));
    seg.createEmbeddedDocuments = vi.fn(async (_t, docs) => { const m = docs.map((d, i) => ({ ...d, id: `seg-fx${i}`, parent: seg })); seg.itemTypes.effect.push(...m); seg.created.push(...m); return m; });
    seg.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { seg.itemTypes.effect = seg.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    actor.otherSegments = [seg];
    combatant.tokens = [combatant.token];
    actor.effects.push(oldOn(actor));
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
    expect(effectOf(actor).flags[MODULE].timedSelfState).toBeTruthy(); // the own actor owns the lifecycle record
    expect(seg.created).toHaveLength(1);
    expect(seg.created[0].flags?.[MODULE]?.timedSelfState).toBeUndefined(); // the mirror only goes with the own effect
    expect(seg.itemTypes.effect.map((e) => e.id)).toEqual(['seg-fx0']); // the other stance is gone from the segment too
  });
});

describe('Monologue: escalates', () => {
  const badge = (actor) => effectOf(actor).system.badge.value;
  it('is a free action offered with no action left; the first use applies +1/+2 (badge 1)', async () => {
    const item = monologue();
    const { combat, combatant, actor } = scene([item]);
    const entries = await computeNpcSelfEntries(combat, combatant, 0);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ cost: 0, name: 'Monologue' });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
    expect(badge(actor)).toBe(1);
    expect(effectOf(actor).system.rules.map((r) => r.value)).toEqual(['@item.badge.value', '2*@item.badge.value']);
    expect(effectOf(actor).flags[MODULE].timedSelfState).toEqual({ entryKey: 'monologue-grachius-alazario', stack: 1, lastRound: combat.round });
  });
  it('a second use in the same round is refused and not offered; the next round raises it to +2/+4', async () => {
    const item = monologue();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(badge(actor)).toBe(1);
    combat.round += 1;
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toHaveLength(1);
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(result).toMatchObject({ performed: true });
    expect(result.text).toMatch(/\+2.*\+4/);
    expect(badge(actor)).toBe(2);
    expect(actor.effects.filter((e) => e.flags?.[MODULE]?.timedSelfState)).toHaveLength(1);
    combat.round += 1;
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(badge(actor)).toBe(3);
  });
  it('a paralyzed or unconscious creature loses it at the next turn change and cannot start it', async () => {
    for (const slug of ['paralyzed', 'unconscious']) {
      const item = monologue('World Ender');
      const { combat, combatant, actor } = scene([item]);
      await executeNpcSelfCandidate(combat, combatant, cand(item));
      await sweepExpiredTimedSelfStates(combat);
      expect(effectOf(actor)).toBeTruthy();
      actor.conditions.push({ slug });
      await sweepExpiredTimedSelfStates(combat);
      expect(effectOf(actor), slug).toBeUndefined();
      expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
      expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    }
  });
  it('ends when its turn passes without taking the action again, and not before', async () => {
    const item = monologue();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const used = combat.round;
    // the same round, whoever's turn: not missed yet; the next round before its turn: not missed
    combat.round = used + 1;
    combat.turn = -1;
    await sweepExpiredTimedSelfStates(combat);
    expect(effectOf(actor)).toBeTruthy();
    // the next round once its own turn (index 0) has passed without a repeat: ended
    combat.turn = 1;
    await sweepExpiredTimedSelfStates(combat);
    expect(effectOf(actor)).toBeUndefined();
  });
  it('a repeat in the next round keeps it alive past that turn', async () => {
    const item = monologue();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    combat.round += 1;
    combat.turn = 0;
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    combat.turn = 1;
    await sweepExpiredTimedSelfStates(combat);
    expect(effectOf(actor)).toBeTruthy();
  });
  it('is gone when the combat ends', async () => {
    const item = monologue();
    const { combat, combatant, actor } = scene([item]);
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    await endTimedSelfStatesAtCombatEnd(combat);
    expect(effectOf(actor)).toBeUndefined();
  });
});
