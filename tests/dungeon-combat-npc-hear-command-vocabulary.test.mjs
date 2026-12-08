// tests/dungeon-combat-npc-hear-command-vocabulary.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach } from 'vitest';
import { computeNpcSelfEntries, resolveHearCommandTargets } from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';

// #1772: the Foundry-touching half of the Bellowing Command / Tactician of
// Cocytus vocabulary, against the two real compendium items.
const fx = JSON.parse(readFileSync(new URL('./fixtures/npc-hear-command-items.json', import.meta.url), 'utf8'));
const bellowing = { ...structuredClone(fx.bellowing.item), id: 'bc1', uuid: 'Actor.boss.Item.bc1', slug: 'bellowing-command' };
const tactician = { ...structuredClone(fx.tactician.item), id: 'tc1', uuid: 'Actor.gel.Item.tc1', slug: 'tactician-of-cocytus' };
const MODULE_ID = 'pf2e-dungeon-crawl';

beforeEach(() => {
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.game = { time: { worldTime: 1000 } };
  globalThis.fromUuid = async () => null;
});

function actorOf({ name = 'x', traits = [], languages = ['common', 'jotun'], details = '', conditions = [], effects = [], items = [], melee = [] } = {}) {
  return {
    type: 'npc',
    name,
    items,
    itemTypes: { action: items.filter((i) => i.type === 'action'), effect: effects, melee },
    conditions,
    flags: {},
    traits: new Set(traits),
    system: {
      traits: { value: traits },
      details: { level: { value: 1 }, languages: { value: languages, details } },
      attributes: { hp: { value: 10, max: 10 } },
    },
  };
}
const at = (gx, gy, disposition = -1) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1, disposition });
const mate = (id, gx, gy, opts = {}) => ({ id, name: id, actor: actorOf(opts), isDefeated: false, token: at(gx, gy, opts.disposition ?? -1) });
const ogre = (id, gx, gy, opts = {}) => mate(id, gx, gy, { name: 'Ogre Warrior', traits: ['giant', 'humanoid'], languages: ['common', 'jotun'], ...opts });
const foe = (id, gx, gy) => mate(id, gx, gy, { name: 'Hero', traits: ['human'], disposition: 1 });

function setup(item, { self = {}, others = [], walls = [] } = {}) {
  const actor = actorOf({ name: 'Boss', items: [item], ...self });
  const combatant = { id: 'cmd', name: 'cmd', actor, token: at(0, 0), isDefeated: false };
  const combat = {
    round: 1,
    scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } },
    combatants: [combatant, ...others],
    getFlag: () => undefined,
  };
  return { combat, combatant };
}
const entriesOf = (ctx) => computeNpcSelfEntries(ctx.combat, ctx.combatant, 3);

describe('Bellowing Command vocabulary (#1772)', () => {
  it('offers one entry affecting both ogre allies in range', async () => {
    const ctx = setup(bellowing, { others: [ogre('o1', 2, 0), ogre('o2', 0, 3)] });
    const entries = await entriesOf(ctx);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'hearCommandQuickened', name: 'Bellowing Command', affectedIds: ['o1', 'o2'] });
    expect(entries[0].summary).toContain('o1');
    expect(entries[0].summary).toContain('o2');
  });
  it('needs no line of sight', async () => {
    const wall = { move: 20, door: 0, ds: 0, c: [100, -100, 100, 200] };
    const ctx = setup(bellowing, { walls: [wall], others: [ogre('o1', 2, 0)] });
    expect(await entriesOf(ctx)).toHaveLength(1);
  });
  it('does not offer when the only ogre is Deafened', async () => {
    const ctx = setup(bellowing, { others: [ogre('o1', 2, 0, { conditions: [{ slug: 'deafened' }] })] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('does not offer when the Deafened state is unreadable', async () => {
    const ctx = setup(bellowing, { others: [ogre('o1', 2, 0, { conditions: null })] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('does not offer beyond 60 ft (13 squares) but does at 60 ft (12)', async () => {
    expect(await entriesOf(setup(bellowing, { others: [ogre('o1', 13, 0)] }))).toEqual([]);
    expect(await entriesOf(setup(bellowing, { others: [ogre('o1', 12, 0)] }))).toHaveLength(1);
  });
  it('does not offer without a shared language', async () => {
    const ctx = setup(bellowing, { others: [ogre('o1', 2, 0, { languages: ['elven'] })] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('does not offer when the user is silenced', async () => {
    const ctx = setup(bellowing, { self: { conditions: [{ slug: 'silenced' }] }, others: [ogre('o1', 2, 0)] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('skips an ogre already carrying the effect, keeps the other', async () => {
    const carrying = { slug: 'effect-x', flags: { [MODULE_ID]: { restrictedQuickened: { restrictTo: ['step', 'stride'], round: 1 } } } };
    const ctx = setup(bellowing, { others: [ogre('o1', 2, 0, { effects: [carrying] }), ogre('o2', 3, 0)] });
    const entries = await entriesOf(ctx);
    expect(entries[0].affectedIds).toEqual(['o2']);
    const only = setup(bellowing, { others: [ogre('o1', 2, 0, { effects: [carrying] })] });
    expect(await entriesOf(only)).toEqual([]);
  });
  it('skips a non-ogre giant and opponents', async () => {
    const giant = mate('g1', 2, 0, { name: 'Hill Giant', traits: ['giant'], languages: ['jotun'] });
    const enemyOgre = ogre('o9', 2, 1, { disposition: 1 });
    expect(await entriesOf(setup(bellowing, { others: [giant, enemyOgre] }))).toEqual([]);
  });
  it('skips downed ogres', async () => {
    const ctx = setup(bellowing, { others: [ogre('o1', 2, 0, { conditions: [{ slug: 'dying' }] })] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('resolveHearCommandTargets returns the combatants', () => {
    const ctx = setup(bellowing, { others: [ogre('o1', 2, 0)] });
    const d = parseSelfAbility(bellowing);
    expect(resolveHearCommandTargets(ctx.combat, ctx.combatant, d).map((c) => c.id)).toEqual(['o1']);
  });
});

describe('Tactician of Cocytus vocabulary (#1772)', () => {
  const gel = { self: { name: 'Gelugon', traits: ['devil', 'evil'], details: 'telepathy 100 feet' } };
  const devil = (id, gx, gy, opts = {}) => mate(id, gx, gy, { name: 'Imp', traits: ['devil', 'evil'], languages: [], ...opts });
  it('offers with an evil ally in telepathy range regardless of language and Deafened', async () => {
    const ctx = setup(tactician, { ...gel, others: [devil('d1', 10, 0, { conditions: [{ slug: 'deafened' }] }), foe('h1', 15, 0)] });
    const entries = await entriesOf(ctx);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'telepathicStride', name: 'Tactician of Cocytus', affectedIds: ['d1'] });
  });
  it('does not offer beyond telepathy range (100 ft = 20 squares)', async () => {
    const ctx = setup(tactician, { ...gel, others: [devil('d1', 21, 0), foe('h1', 25, 0)] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('does not offer when the user has no readable telepathy range', async () => {
    const ctx = setup(tactician, { self: { ...gel.self, details: '' }, others: [devil('d1', 5, 0), foe('h1', 15, 0)] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('does not offer when allies are not evil', async () => {
    const ctx = setup(tactician, { ...gel, others: [mate('d1', 5, 0, { traits: ['animal'] }), foe('h1', 15, 0)] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('does not offer when the only ally is adjacent to an opponent', async () => {
    const ctx = setup(tactician, { ...gel, others: [devil('d1', 5, 0), foe('h1', 6, 0)] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('does not offer when no opponent is on the board', async () => {
    const ctx = setup(tactician, { ...gel, others: [devil('d1', 5, 0)] });
    expect(await entriesOf(ctx)).toEqual([]);
  });
  it('never includes the user', async () => {
    const ctx = setup(tactician, { ...gel, others: [devil('d1', 5, 0), foe('h1', 15, 0)] });
    const targets = resolveHearCommandTargets(ctx.combat, ctx.combatant, parseSelfAbility(tactician));
    expect(targets.map((c) => c.id)).toEqual(['d1']);
  });
});
