import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseRequirementClause, parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { __test__npcSelfRequirementHolds as holds } from '../scripts/dungeon-combat.mjs';

// #1674: the inhabitingBody / notInhabitingBody requirement predicates on the real vermlek texts.
const MODULE = 'pf2e-dungeon-crawl';
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-inhabit-slice.json', import.meta.url), 'utf8'));
const actorWith = (flag) => ({ getFlag: (m, k) => (m === MODULE && k === 'inhabiting' ? flag : undefined) });
const body = { tokenId: 't1', name: 'Bob', kind: 'body', option: 'inhabit-body' };
const centaur = { tokenId: 't2', name: 'Chiron', kind: 'centaur', option: 'inhabit-centaur' };

describe('parseRequirementClause', () => {
  it('parses the three Abandon wordings and the Inhabit requirement', () => {
    expect(parseRequirementClause('The vermlek is Inhabiting a Body')).toEqual({ type: 'inhabitingBody', kind: 'body' });
    expect(parseRequirementClause('The worm demon is Inhabiting a Body')).toEqual({ type: 'inhabitingBody', kind: 'body' });
    expect(parseRequirementClause('The vermlek is Inhabiting a Centaur Body')).toEqual({ type: 'inhabitingBody', kind: 'centaur' });
    expect(parseRequirementClause("The vermlek isn't already Inhabiting a Body")).toEqual({ type: 'notInhabitingBody' });
  });
  it('leaves other clauses alone', () => {
    expect(parseRequirementClause('The vermlek is Inhabiting a Cow')).toBeNull();
    expect(parseRequirementClause('The ghoul is grabbed')).toEqual({ type: 'hasCondition', slug: 'grabbed' });
  });
});

describe('real Abandon Body items', () => {
  it.each(slice.creatures.map((c) => [c.actor, c]))('%s parses as a self heal gated on the right kind', (_n, c) => {
    const d = parseSelfAbility(c.abandon.item);
    expect(d.family).toBe('selfHeal');
    expect(d.requirements).toEqual([{ type: 'inhabitingBody', kind: /Centaur/.test(c.actor) ? 'centaur' : 'body' }]);
  });
});

describe('npcSelfRequirementHolds', () => {
  it('inhabitingBody follows the record and its kind', () => {
    expect(holds({ type: 'inhabitingBody', kind: 'body' }, actorWith(body), [])).toBe(true);
    expect(holds({ type: 'inhabitingBody', kind: 'centaur' }, actorWith(body), [])).toBe(false);
    expect(holds({ type: 'inhabitingBody', kind: 'centaur' }, actorWith(centaur), [])).toBe(true);
    expect(holds({ type: 'inhabitingBody', kind: null }, actorWith(centaur), [])).toBe(true);
    expect(holds({ type: 'inhabitingBody', kind: 'body' }, actorWith(undefined), [])).toBe(false);
  });
  it('notInhabitingBody is the opposite for any kind', () => {
    expect(holds({ type: 'notInhabitingBody' }, actorWith(undefined), [])).toBe(true);
    expect(holds({ type: 'notInhabitingBody' }, actorWith(body), [])).toBe(false);
    expect(holds({ type: 'notInhabitingBody' }, actorWith(centaur), [])).toBe(false);
  });
});
