import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { realItem, corpseToken, rec, scene, installGlobals, cleanup } from './helpers/inhabit-harness.mjs';

// #1674: which Inhabit / Abandon entries are offered, on the real vermlek texts.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);
const WEEK = 604800;
const body = { tokenId: 'cx', name: 'Bob the Guard', kind: 'body', option: 'inhabit-body' };
const centaurFlag = { tokenId: 'cx', name: 'Chiron', kind: 'centaur', option: 'inhabit-centaur' };
// An inhabited state is consistent (roll option on, the inhabited corpse's token present) so reconcile leaves it alone.
const offered = async (items, opts, actions = 3) => {
  const inhabited = opts.flag ? { options: [opts.flag.option], tokens: [...(opts.tokens ?? []), corpseToken(opts.flag.tokenId, 400, 400, rec(state.worldTime - 60, { husk: false }))] } : {};
  const ctx = scene(items, { ...opts, ...inhabited });
  return { ...ctx, entries: await computeNpcSelfEntries(ctx.combat, ctx.combatant, actions) };
};
const fresh = (extra = {}) => rec(state.worldTime - 60, extra);

describe('Inhabit Body (Vermlek)', () => {
  const inhabit = () => realItem('Vermlek', 'inhabit');
  it('is offered once per fresh adjacent Medium humanoid corpse for 3 actions', async () => {
    const c1 = corpseToken('c1', 100, 0, fresh());
    const c2 = corpseToken('c2', 0, 100, fresh({ name: 'Jane' }));
    const { entries } = await offered([inhabit()], { tokens: [c1, c2] });
    expect(entries.map((e) => [e.family, e.targetId, e.cost])).toEqual([['inhabit', 'c1', 3], ['inhabit', 'c2', 3]]);
    expect(entries[0].summary).toMatch(/Bob the Guard/);
  });
  it.each([
    ['a two-week-old corpse', () => corpseToken('c', 100, 0, rec(state.worldTime - 2 * WEEK))],
    ['a Large corpse', () => corpseToken('c', 100, 0, fresh({ size: 'lg' }))],
    ['a non-humanoid', () => corpseToken('c', 100, 0, fresh({ traits: ['beast'] }))],
    ['a non-adjacent corpse', () => corpseToken('c', 300, 0, fresh())],
    ['a husk', () => corpseToken('c', 100, 0, fresh({ husk: true }))],
    ['an already inhabited corpse', () => corpseToken('c', 100, 0, fresh({ inhabitedBy: 'Actor.other' }))],
  ])('is not offered for %s', async (_n, make) => {
    expect((await offered([inhabit()], { tokens: [make()] })).entries).toEqual([]);
  });
  it('never offers the vermlek\'s own token', async () => {
    const own = corpseToken('tk', 0, 0, fresh(), { x: 0, y: 0 });
    expect((await offered([inhabit()], { tokens: [own] })).entries).toEqual([]);
  });
  it('is not offered with fewer than 3 actions left', async () => {
    expect((await offered([inhabit()], { tokens: [corpseToken('c', 100, 0, fresh())] }, 2)).entries).toEqual([]);
  });
  it('is not offered while already inhabiting', async () => {
    expect((await offered([inhabit()], { tokens: [corpseToken('c', 100, 0, fresh())], flag: body })).entries).toEqual([]);
  });
});

describe('Inhabit Centaur Body', () => {
  const inhabit = () => realItem('Vermlek Centaur (3-4)', 'inhabit');
  it('is offered only for a centaur corpse (no age limit in the text)', async () => {
    const centaur = corpseToken('c1', 100, 0, rec(state.worldTime - 3 * WEEK, { name: 'Chiron', size: 'lg', traits: ['beast', 'centaur'] }));
    const human = corpseToken('c2', 0, 100, fresh());
    const { entries } = await offered([inhabit()], { tokens: [centaur, human] });
    expect(entries.map((e) => e.targetId)).toEqual(['c1']);
  });
});

describe('Veteran Vermlek (worm demon text, no age limit)', () => {
  it('offers a month-old Medium humanoid corpse', async () => {
    const old = corpseToken('c1', 100, 0, rec(state.worldTime - 4 * WEEK));
    expect((await offered([realItem('Veteran Vermlek', 'inhabit')], { tokens: [old] })).entries.map((e) => e.targetId)).toEqual(['c1']);
  });
});

describe('Abandon Body', () => {
  const abandon = () => realItem('Vermlek', 'abandon');
  it('is offered while inhabiting a body (2 actions) and below full HP', async () => {
    const { entries } = await offered([abandon()], { flag: body, options: ['inhabit-body'] });
    expect(entries.map((e) => [e.family, e.cost, e.targetId])).toEqual([['abandon', 2, null]]);
  });
  it('is not offered when not inhabiting', async () => {
    expect((await offered([abandon()], {})).entries).toEqual([]);
  });
  it('is not offered at full HP (the heal is the only gain)', async () => {
    expect((await offered([abandon()], { flag: body, hp: 30 })).entries).toEqual([]);
  });
  it('is not offered with one action left', async () => {
    expect((await offered([abandon()], { flag: body }, 1)).entries).toEqual([]);
  });
  it('a centaur-body inhabitant has no Abandon offered under a body-kind text, and the centaur text does offer it', async () => {
    expect((await offered([abandon()], { flag: centaurFlag })).entries).toEqual([]);
    const { entries } = await offered([realItem('Vermlek Centaur (5-6)', 'abandon')], { flag: centaurFlag });
    expect(entries.map((e) => e.family)).toEqual(['abandon']);
  });
});
