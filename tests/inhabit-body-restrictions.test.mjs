import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { dropInhabitRestricted, inhabitExecutionRefusal, reconcileInhabit } from '../scripts/inhabit-body.mjs';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { realItem, corpseToken, rec, scene, installGlobals, cleanup } from './helpers/inhabit-harness.mjs';

// #1674: the bite is lost while inhabiting, and the record and roll option are kept consistent.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);
const body = { tokenId: 'c', name: 'Bob', kind: 'body', option: 'inhabit-body' };
const centaurFlag = { tokenId: 'c', name: 'Chiron', kind: 'centaur', option: 'inhabit-centaur' };
const bite = { id: 'strike:bite:o1', type: 'strike', actionSlug: 'bite', targetId: 'o1', cost: 1 };
const fist = { id: 'strike:fist:o1', type: 'strike', actionSlug: 'fist', targetId: 'o1', cost: 1 };
const npcBite = { id: 'npcStrike:x:o1', type: 'npcStrike', slug: 'bite', name: 'Bite', targetId: 'o1', cost: 1 };
const jaws = { id: 'strike:jaws:o1', type: 'strike', actionSlug: 'jaws', targetId: 'o1', cost: 1 };
const bundle = { id: 'multiStrike:m:o1', type: 'multiStrike', strikes: ['fist', 'bite'], targetId: 'o1', cost: 2 };
const stride = { id: 'stride:1', type: 'stride', cost: 1 };
const all = [bite, fist, npcBite, jaws, bundle, stride];

describe('dropInhabitRestricted', () => {
  it('drops only the bite while inhabiting a body, keeping other Strikes', () => {
    const { actor } = scene([realItem('Vermlek', 'inhabit')], { flag: body });
    expect(dropInhabitRestricted(all, actor).map((c) => c.id)).toEqual(['strike:fist:o1', 'strike:jaws:o1', 'stride:1']);
  });
  it('drops the jaws, not the hoof, while inhabiting a centaur body', () => {
    const { actor } = scene([realItem('Vermlek Centaur (3-4)', 'inhabit')], { flag: centaurFlag });
    expect(dropInhabitRestricted(all, actor).map((c) => c.id)).toEqual(['strike:bite:o1', 'strike:fist:o1', 'npcStrike:x:o1', 'multiStrike:m:o1', 'stride:1']);
  });
  it('leaves the list untouched when not inhabiting (the same array) or without the item', () => {
    const a = scene([realItem('Vermlek', 'inhabit')], {}).actor;
    expect(dropInhabitRestricted(all, a)).toBe(all);
    const b = scene([], { flag: body }).actor;
    expect(dropInhabitRestricted(all, b)).toBe(all);
  });
  it('the bite returns after Abandon', () => {
    const { actor } = scene([realItem('Vermlek', 'inhabit')], { flag: body });
    expect(dropInhabitRestricted(all, actor)).not.toBe(all);
    delete actor.flags.inhabiting;
    expect(dropInhabitRestricted(all, actor)).toBe(all);
  });
});

describe('inhabitExecutionRefusal', () => {
  it('refuses a stale chosen bite while inhabiting, and nothing else', () => {
    const { actor } = scene([realItem('Vermlek', 'inhabit')], { flag: body });
    expect(inhabitExecutionRefusal(actor, bite)).toMatch(/bite/i);
    expect(inhabitExecutionRefusal(actor, fist)).toBeNull();
    const idle = scene([realItem('Vermlek', 'inhabit')], {}).actor;
    expect(inhabitExecutionRefusal(idle, bite)).toBeNull();
  });
});

describe('reconcileInhabit', () => {
  const live = () => corpseToken('c', 100, 0, rec(state.worldTime - 60));
  it('no record but the roll option on: the option is switched off', async () => {
    const item = realItem('Vermlek', 'inhabit');
    const { combat, actor } = scene([item], { options: ['inhabit-body'] });
    await reconcileInhabit(actor, combat);
    expect(actor.toggleRollOption).toHaveBeenCalledWith('all', 'inhabit-body', item.id, false);
    expect(actor.on.size).toBe(0);
  });
  it('a record with its option off: the record is cleared', async () => {
    const { combat, actor } = scene([realItem('Vermlek', 'inhabit')], { flag: body, tokens: [live()] });
    await reconcileInhabit(actor, combat);
    expect(actor.flags.inhabiting).toBeUndefined();
  });
  it('a record whose corpse token is gone: record cleared and option off', async () => {
    const { combat, actor } = scene([realItem('Vermlek', 'inhabit')], { flag: body, options: ['inhabit-body'], tokens: [] });
    await reconcileInhabit(actor, combat);
    expect(actor.flags.inhabiting).toBeUndefined();
    expect(actor.on.size).toBe(0);
  });
  it('consistent state is left alone', async () => {
    const { combat, actor } = scene([realItem('Vermlek', 'inhabit')], { flag: body, options: ['inhabit-body'], tokens: [live()] });
    await reconcileInhabit(actor, combat);
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
    expect(actor.unsetFlag).not.toHaveBeenCalled();
  });
  it('never throws', async () => {
    const { combat, actor } = scene([realItem('Vermlek', 'inhabit')], { options: ['inhabit-body'] });
    actor.toggleRollOption.mockRejectedValue(new Error('boom'));
    await expect(reconcileInhabit(actor, combat)).resolves.toBeUndefined();
  });
  it('runs when the self entries are built: a hand-toggled option is corrected', async () => {
    const { combat, combatant, actor } = scene([realItem('Vermlek', 'inhabit')], { options: ['inhabit-body'], tokens: [] });
    await computeNpcSelfEntries(combat, combatant, 3);
    expect(actor.on.size).toBe(0);
  });
});
