import { describe, it, expect } from 'vitest';
import { mapSuggestion, stripHtml, truncateText } from '../scripts/journal-encounter.mjs';
import { ENVIRONMENTS } from '../scripts/environments.mjs';

const known = { knownTraits: ['goblin', 'undead', 'fire', 'humanoid'], environments: ENVIRONMENTS };
const r = (value, reason = 'why') => ({ value, reason });

describe('mapSuggestion (#1719)', () => {
  it('maps a clean response to a prefill with reasons', () => {
    const out = mapSuggestion(
      { traits: [r('goblin')], excludeTraits: [r('undead')], environments: [r('cave')], boss: r(true), difficulty: r('severe') },
      known
    );
    expect(out.prefill).toEqual({ traits: ['goblin'], excludeTraits: ['undead'], environments: ['cave'], boss: true, difficulty: 'severe' });
    expect(out.reasons).toEqual(expect.arrayContaining([
      { field: 'traits', value: 'goblin', reason: 'why' },
      { field: 'excludeTraits', value: 'undead', reason: 'why' },
      { field: 'environments', value: 'cave', reason: 'why' },
      { field: 'difficulty', value: 'severe', reason: 'why' },
      { field: 'boss', value: 'true', reason: 'why' }
    ]));
    expect(out.dropped).toEqual([]);
  });

  it('drops unknown traits, environments and difficulty, and lists them', () => {
    const out = mapSuggestion(
      { traits: [r('goblin'), r('dragonkin')], excludeTraits: [], environments: [r('moon'), r('forest')], boss: null, difficulty: r('brutal') },
      known
    );
    expect(out.prefill.traits).toEqual(['goblin']);
    expect(out.prefill.environments).toEqual(['forest']);
    expect(out.prefill.difficulty).toBeNull();
    expect(out.dropped).toEqual(expect.arrayContaining(['dragonkin', 'moon', 'brutal']));
    expect(out.dropped).toHaveLength(3);
  });

  it('normalizes case to the known spelling and removes duplicates', () => {
    const out = mapSuggestion({ traits: [r('GOBLIN'), r('goblin'), r('Fire')], excludeTraits: [], environments: [r('Cave'), r('cave')] }, known);
    expect(out.prefill.traits).toEqual(['goblin', 'fire']);
    expect(out.prefill.environments).toEqual(['cave']);
    expect(out.dropped).toEqual([]);
  });

  it('drops a trait that is both included and excluded from both', () => {
    const out = mapSuggestion({ traits: [r('goblin'), r('fire')], excludeTraits: [r('goblin'), r('undead')], environments: [] }, known);
    expect(out.prefill.traits).toEqual(['fire']);
    expect(out.prefill.excludeTraits).toEqual(['undead']);
    expect(out.dropped).toContain('goblin');
    expect(out.reasons.some((x) => x.value === 'goblin')).toBe(false);
  });

  it('passes boss through only when boolean', () => {
    expect(mapSuggestion({ boss: r(false) }, known).prefill.boss).toBe(false);
    expect(mapSuggestion({ boss: r('yes') }, known).prefill.boss).toBeNull();
    expect(mapSuggestion({ boss: null }, known).prefill.boss).toBeNull();
  });

  it('returns an all-empty prefill for an empty or malformed response', () => {
    const empty = { prefill: { traits: [], excludeTraits: [], environments: [], boss: null, difficulty: null }, reasons: [], dropped: [] };
    expect(mapSuggestion({}, known)).toEqual(empty);
    expect(mapSuggestion(null, known)).toEqual(empty);
    expect(mapSuggestion({ traits: 'goblin', environments: [null, 5] }, known)).toEqual(empty);
  });
});

describe('stripHtml / truncateText', () => {
  it('strips tags and entities and collapses whitespace', () => {
    expect(stripHtml('<h1>Job</h1><p>Clear the&nbsp;cellar &amp; <b>win</b></p>')).toBe('Job Clear the cellar & win');
    expect(stripHtml(null)).toBe('');
  });
  it('truncates at 4000 by default', () => {
    expect(truncateText('a'.repeat(5000))).toHaveLength(4000);
    expect(truncateText('short')).toBe('short');
    expect(truncateText('abcdef', 3)).toBe('abc');
  });
});
