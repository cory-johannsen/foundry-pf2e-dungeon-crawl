import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parseSelfAbility, parseRequirementClause } from '../scripts/npc-self-parse.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { computeNpcSelfEntries, __test__npcSelfRequirementHolds as holds } from '../scripts/dungeon-combat.mjs';

// #1671 Task 5: `regenerationActive` and the four Forced Regeneration rows, against the real compiled items
// (the coverage slice; the pf2e 8.7.2 text is identical).
const { entries } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const MODULE_ID = 'pf2e-dungeon-crawl';
const real = (actor) => {
  const e = entries.find((x) => x.actor === actor && x.name === 'Forced Regeneration');
  if (!e) throw new Error(`fixture has no ${actor}: Forced Regeneration`);
  return e.item;
};
const PINNED = {
  'Ravenile Rager': '020688446f3174',
  'Troll Guard': '0dcb0e2012258f',
  'Troll King': '0405468d7264a9',
  'The Misbegotten Troll': '1062db57c13e25',
};
const ROWS = [
  { actor: 'Ravenile Rager', amount: '20' },
  { actor: 'Troll Guard', amount: '20' },
  { actor: 'Troll King', amount: '15' },
  { actor: 'The Misbegotten Troll', amount: '25' },
];

describe('Forced Regeneration rows (#1671)', () => {
  it('are exactly the four rows named Forced Regeneration in the slice', () => {
    expect(entries.filter((e) => e.name === 'Forced Regeneration').map((e) => e.actor).sort()).toEqual(ROWS.map((r) => r.actor).sort());
  });
  for (const { actor, amount } of ROWS) {
    it(`${actor} parses as a selfHeal of ${amount} gated on regenerationActive`, () => {
      expect(parseSelfAbility(real(actor))).toMatchObject({
        family: 'selfHeal', cost: 1, requirements: [{ type: 'regenerationActive' }], params: { formula: amount },
      });
    });
  }
  it('pins the four texts by descriptionHash so a changed text fails', () => {
    const hashes = Object.fromEntries(ROWS.map((r) => [r.actor, descriptionHash(real(r.actor).system.description.value)]));
    expect(hashes).toEqual(PINNED);
  });
});

describe('regenerationActive requirement grammar', () => {
  it.each([
    "The troll king's regeneration is not currently deactivated",
    "The ravenile's regeneration is currently active",
    "the guard king's regeneration is not currently deactivated.",
    "THE TROLL'S REGENERATION IS CURRENTLY ACTIVE",
    "The troll’s regeneration is currently active",
  ])('parses %s', (text) => {
    expect(parseRequirementClause(text)).toEqual({ type: 'regenerationActive' });
  });
  it.each([
    "The troll's regeneration is currently deactivated",
    "The troll's regeneration is active",
    "The troll's regeneration is not deactivated",
    "The troll's regeneration is currently not active",
    "The troll's fast healing is currently active",
    'Its regeneration is currently active and it is dying',
  ])('does not parse %s', (text) => {
    expect(parseRequirementClause(text)).not.toEqual({ type: 'regenerationActive' });
  });
});

const rule = (extra = {}) => ({ key: 'FastHealing', type: 'regeneration', value: 20, deactivatedBy: ['fire', 'acid'], ignored: false, ...extra });
const actorOf = ({ rules = [rule()], flag, hp = 5, max = 20, items = [] } = {}) => ({
  type: 'npc', rules, flags: flag ? { [MODULE_ID]: { regeneration: flag } } : {}, items,
  itemTypes: { action: items, effect: [], melee: [] }, conditions: [],
  system: { attributes: { hp: { value: hp, max } } },
});
const P = { type: 'regenerationActive' };

describe('npcSelfRequirementHolds regenerationActive', () => {
  it('is true for an active regenerator', () => expect(holds(P, actorOf(), [])).toBe(true));
  it('is false when deactivated', () => expect(holds(P, actorOf({ flag: { phase: 'pending' } }), [])).toBe(false));
  it('is false when the rule is ignored', () => expect(holds(P, actorOf({ rules: [rule({ ignored: true })] }), [])).toBe(false));
  it('is false without a regeneration rule', () => {
    expect(holds(P, actorOf({ rules: [] }), [])).toBe(false);
    expect(holds(P, actorOf({ rules: [{ key: 'FastHealing', type: 'fast-healing', value: 5, ignored: false }] }), [])).toBe(false);
  });
});

describe('Forced Regeneration is offered by the vocabulary (#1671)', () => {
  beforeEach(() => { globalThis.fromUuid = vi.fn(async () => null); });
  const run = async (opts) => {
    const item = { ...structuredClone(real('Troll Guard')), id: 'item1', uuid: 'Actor.npc1.Item.item1', slug: null };
    const actor = actorOf({ ...opts, items: [item] });
    const combatant = { id: 'c1', actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 }, isDefeated: false };
    const combat = { round: 1, scene: { grid: { size: 100, distance: 5 } }, combatants: [combatant], getFlag: () => undefined };
    return computeNpcSelfEntries(combat, combatant, 3);
  };
  it('offers a hurt active troll the heal', async () => {
    expect(await run({ hp: 5, max: 40 })).toEqual([expect.objectContaining({ name: 'Forced Regeneration', family: 'selfHeal' })]);
  });
  it('does not offer it at full HP', async () => expect(await run({ hp: 40, max: 40 })).toEqual([]));
  it('does not offer it when deactivated', async () => expect(await run({ hp: 5, max: 40, flag: { phase: 'turn' } })).toEqual([]));
  it('does not offer it when the rule is ignored or absent', async () => {
    expect(await run({ hp: 5, max: 40, rules: [rule({ ignored: true })] })).toEqual([]);
    expect(await run({ hp: 5, max: 40, rules: [] })).toEqual([]);
  });
});

