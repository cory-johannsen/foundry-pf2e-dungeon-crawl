// tests/npc-self-audit.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { validateProseTable } from '../scripts/npc-prose-table.mjs';
import { handlersFor, classifyRemainder, GAP_SHAPES, NON_GAP_SHAPES } from '../tools/npc-self-audit.mjs';

const { entries } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const prose = validateProseTable(JSON.parse(readFileSync(new URL('../data/npc-prose-abilities.json', import.meta.url), 'utf8'))).entries;
const find = (actor, name) => {
  const entry = entries.find((e) => e.actor === actor && e.name === name);
  if (!entry) throw new Error(`no slice row ${actor}: ${name}`);
  return entry;
};

describe('classifyRemainder (#1024)', () => {
  // Real not-offered rows, one per shape (chosen from the audited remainder).
  it.each([
    ['Ragewight (3-4)', 'Rage', 'characterLinkedEffect'],
    ['Corpselight', 'Death Light', 'statefulResource'],
    ['Khurfel', 'Wicked Bite', 'conditionalRider'],
    ['Capstan Swabbie', 'Jury-Rig', 'multiStep'],
  ])('%s: %s -> %s', (actor, name, shape) => {
    const row = find(actor, name);
    expect(parseSelfAbility(row.item)).toBeNull();
    const result = classifyRemainder(row.item, prose);
    expect(result.shape).toBe(shape);
    expect(result.blockedBy).toEqual(expect.any(String));
  });

  it('classifies Strike riders, non-self-buffs, requirement predicates and target/self-effect gaps from real rows', () => {
    const shapeOf = (name) => {
      const row = entries.find((e) => e.name === name && !parseSelfAbility(e.item));
      return classifyRemainder(row.item, prose).shape;
    };
    expect(shapeOf('Break Legs!')).toBe('strikeRider');
    expect(shapeOf('Caustic Mucus')).toBe('notSelfBuff');
    expect(shapeOf('Drink Blood')).toBe('requirementPredicate');
    expect(shapeOf('Harden Chitin')).toBe('selfEffectOutsideGrammar');
    expect(shapeOf('Guiding Words')).toBe('unmodeledTarget');
  });

  it('a row claimed by the save parser is handledElsewhere with no blockedBy', () => {
    const row = find('Vaklish', 'Disturbing Vision');
    expect(classifyRemainder(row.item, prose)).toEqual({ shape: 'handledElsewhere', blockedBy: null, handlers: ['save'] });
  });

  it('lists every claiming handler, sorted, independent of prose-entry order', () => {
    const item = find('Vaklish', 'Disturbing Vision').item;
    const fakeEntry = { name: item.name, fixture: { descriptionHash: 'x' } };
    expect(handlersFor(item, [fakeEntry])).toEqual(['save']);
    // Make the prose entry match by hash: reuse the real hash function.
    return import('../scripts/npc-prose-table.mjs').then(({ descriptionHash }) => {
      const hit = { name: item.name, fixture: { descriptionHash: descriptionHash(item.system.description.value) } };
      const other = { name: 'Other', fixture: { descriptionHash: 'y' } };
      expect(handlersFor(item, [hit, other])).toEqual(['prose', 'save']);
      expect(handlersFor(item, [other, hit])).toEqual(['prose', 'save']);
    });
  });

  it('a throwing parser is not a handler and does not throw', () => {
    const bad = { type: 'action', system: null };
    expect(handlersFor(bad, prose)).toEqual([]);
    expect(() => classifyRemainder(bad, prose)).not.toThrow();
  });

  it('has disjoint gap and non-gap shape lists', () => {
    expect(GAP_SHAPES.filter((s) => NON_GAP_SHAPES.includes(s))).toEqual([]);
  });

  it('classifies no real not-offered slice row as unclassified', () => {
    const unclassified = entries
      .filter((e) => !parseSelfAbility(e.item))
      .filter((e) => classifyRemainder(e.item, prose).shape === 'unclassified')
      .map((e) => `${e.actor}: ${e.name}`);
    expect(unclassified).toEqual([]);
  });
});
