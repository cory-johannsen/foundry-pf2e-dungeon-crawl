import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { realItem, corpseToken, rec, scene, installGlobals, cleanup, MODULE } from './helpers/inhabit-harness.mjs';

// #1674: executing Inhabit and Abandon, state kept consistent.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);
const cand = (item, family, targetId = null) => ({ type: 'npcSelf', itemId: item.id, family, targetId });
const fresh = (extra = {}) => rec(state.worldTime - 60, extra);

describe('Inhabit', () => {
  it('turns the roll option on, writes the record and marks the corpse inhabited', async () => {
    const item = realItem('Vermlek', 'inhabit');
    const corpse = corpseToken('c', 100, 0, fresh());
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item, 'inhabit', 'c'));
    expect(result).toMatchObject({ performed: true });
    expect(actor.toggleRollOption).toHaveBeenCalledWith('all', 'inhabit-body', item.id, true);
    expect(actor.flags.inhabiting).toEqual({ tokenId: 'c', name: 'Bob the Guard', kind: 'body', option: 'inhabit-body' });
    expect(corpse.flag.inhabitedBy).toBe('Actor.npc');
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('the centaur text sets the centaur option and kind', async () => {
    const item = realItem('Vermlek Centaur (3-4)', 'inhabit');
    const corpse = corpseToken('c', 100, 0, fresh({ name: 'Chiron', size: 'lg', traits: ['centaur'] }));
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    await executeNpcSelfCandidate(combat, combatant, cand(item, 'inhabit', 'c'));
    expect(actor.flags.inhabiting).toMatchObject({ kind: 'centaur', option: 'inhabit-centaur' });
  });
  it('a failed record write rolls the toggle back and changes nothing', async () => {
    const item = realItem('Vermlek', 'inhabit');
    const corpse = corpseToken('c', 100, 0, fresh());
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    actor.setFlag.mockRejectedValueOnce(new Error('boom'));
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'inhabit', 'c'))).toEqual({ performed: false });
    expect(actor.toggleRollOption.mock.calls.map((c) => c[3])).toEqual([true, false]);
    expect(actor.on.size).toBe(0);
    expect(actor.flags.inhabiting).toBeUndefined();
    expect(corpse.setFlag).not.toHaveBeenCalled();
  });
  it('a failed toggle changes nothing', async () => {
    const item = realItem('Vermlek', 'inhabit');
    const { combat, combatant, actor } = scene([item], { tokens: [corpseToken('c', 100, 0, fresh())] });
    actor.toggleRollOption.mockRejectedValueOnce(new Error('boom'));
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'inhabit', 'c'))).toEqual({ performed: false });
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
  it.each([
    ['vanished', () => []],
    ['became a husk', () => [corpseToken('c', 100, 0, fresh({ husk: true }))]],
    ['became too old', () => [corpseToken('c', 100, 0, rec(state.worldTime - 700000))]],
  ])('a corpse that %s between offer and execution refuses', async (_n, tokens) => {
    const item = realItem('Vermlek', 'inhabit');
    const { combat, combatant, actor } = scene([item], { tokens: tokens() });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'inhabit', 'c'))).toEqual({ performed: false });
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('refuses while already inhabiting', async () => {
    const item = realItem('Vermlek', 'inhabit');
    const flag = { tokenId: 'z', name: 'Z', kind: 'body', option: 'inhabit-body' };
    const { combat, combatant, actor } = scene([item], { tokens: [corpseToken('c', 100, 0, fresh())], flag });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'inhabit', 'c'))).toEqual({ performed: false });
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
  });
});

describe('Abandon', () => {
  const inhabited = { tokenId: 'c', name: 'Bob the Guard', kind: 'body', option: 'inhabit-body' };
  it('heals 10, clears the record and option, husks the corpse', async () => {
    const item = realItem('Vermlek', 'abandon');
    const corpse = corpseToken('c', 100, 0, fresh({ inhabitedBy: 'Actor.npc' }));
    const { combat, combatant, actor } = scene([item], { hp: 10, tokens: [corpse], flag: inhabited, options: ['inhabit-body'] });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item, 'abandon'));
    expect(result).toMatchObject({ performed: true, healed: 10 });
    expect(actor.system.attributes.hp.value).toBe(20);
    expect(actor.flags.inhabiting).toBeUndefined();
    expect(actor.on.has('inhabit-body')).toBe(false);
    expect(corpse.flag.husk).toBe(true);
    expect(corpse.flag.inhabitedBy).toBeUndefined();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('heals 15 for the centaur text, capped at max HP', async () => {
    const item = realItem('Vermlek Centaur (5-6)', 'abandon');
    const flag = { tokenId: 'c', name: 'Chiron', kind: 'centaur', option: 'inhabit-centaur' };
    const { combat, combatant, actor } = scene([item], { hp: 20, maxHp: 30, tokens: [corpseToken('c', 100, 0, fresh())], flag, options: ['inhabit-centaur'] });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'abandon'))).toMatchObject({ performed: true, healed: 10 });
    expect(actor.system.attributes.hp.value).toBe(30);
  });
  it('a husked corpse is no longer offered to anything', async () => {
    const item = realItem('Vermlek', 'abandon');
    const corpse = corpseToken('c', 100, 0, fresh());
    const { combat, combatant } = scene([item], { tokens: [corpse], flag: inhabited });
    await executeNpcSelfCandidate(combat, combatant, cand(item, 'abandon'));
    const { corpsesNear } = await import('../scripts/corpses.mjs');
    expect(corpsesNear([corpse], combatant.token, { adjacent: true, now: state.worldTime })).toEqual([]);
  });
  it('tolerates a missing corpse token', async () => {
    const item = realItem('Vermlek', 'abandon');
    const { combat, combatant, actor } = scene([item], { tokens: [], flag: inhabited, options: ['inhabit-body'] });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'abandon'))).toMatchObject({ performed: true });
    expect(actor.flags.inhabiting).toBeUndefined();
  });
  it('a failed heal changes no state', async () => {
    const item = realItem('Vermlek', 'abandon');
    const { combat, combatant, actor } = scene([item], { tokens: [corpseToken('c', 100, 0, fresh())], flag: inhabited, options: ['inhabit-body'] });
    actor.applyDamage.mockRejectedValueOnce(new Error('boom'));
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'abandon'))).toEqual({ performed: false });
    expect(actor.flags.inhabiting).toEqual(inhabited);
    expect(actor.on.has('inhabit-body')).toBe(true);
  });
  it('refuses when not inhabiting, or inhabiting the wrong kind', async () => {
    const item = realItem('Vermlek', 'abandon');
    const a = scene([item], {});
    expect(await executeNpcSelfCandidate(a.combat, a.combatant, cand(item, 'abandon'))).toEqual({ performed: false });
    const wrong = { tokenId: 'c', name: 'Chiron', kind: 'centaur', option: 'inhabit-centaur' };
    const b = scene([item], { flag: wrong });
    expect(await executeNpcSelfCandidate(b.combat, b.combatant, cand(item, 'abandon'))).toEqual({ performed: false });
  });
});
