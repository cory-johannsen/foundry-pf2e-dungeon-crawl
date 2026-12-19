import { describe, it, expect } from 'vitest';
import { buildFeatVocabulary, buildFeatCandidates } from '../scripts/agent-candidates.mjs';
import { FEAT_KIND_CLASS } from '../scripts/form-state.mjs';

// #1991: the wallOfFire feat-vocabulary kind: the entry carries the placement and the castKey through to the candidate.
const entry = (over = {}) => ({
  itemId: 'wf1', spellId: 'wf1', entryId: 'e1', slug: 'wall-of-fire', name: 'Wall of Fire', cost: 3, targetId: null,
  traits: ['concentrate', 'fire', 'manipulate'], effectSummary: '60-foot wall of fire, 4d6 fire to a creature that crosses or starts in it',
  start: { gx: 7, gy: 0 }, dir: 2, castKey: 's:caster:wf1:1:0:wall:2:7:0', ...over,
});

describe('buildFeatVocabulary: wallOfFire', () => {
  it('a wallOfFire entry becomes one vocabulary row of kind wallOfFire carrying the placement', () => {
    const vocab = buildFeatVocabulary({ wallOfFireEntries: [entry()] });
    expect(vocab).toHaveLength(1);
    expect(vocab[0]).toMatchObject({ type: 'feat', kind: 'wallOfFire', itemId: 'wf1', slug: 'wall-of-fire', cost: 3, targetId: null, spellId: 'wf1', entryId: 'e1', dir: 2, start: { gx: 7, gy: 0 }, castKey: 's:caster:wf1:1:0:wall:2:7:0' });
  });
  it('no entries, no rows; a hostile-action trait does not drop it (the wall has no flourish, stance or finisher trait)', () => {
    expect(buildFeatVocabulary({})).toEqual([]);
    expect(buildFeatVocabulary({ wallOfFireEntries: [entry()], turnState: { flourishUsed: true, stanceUsed: true, finisherUsed: true } })).toHaveLength(1);
  });
  it('the pick becomes a candidate that carries the placement, the spell and the castKey', () => {
    const featVocabulary = buildFeatVocabulary({ wallOfFireEntries: [entry()] });
    const [c] = buildFeatCandidates({ featVocabulary, picks: [{ type: 'feat', slug: 'wall-of-fire', targetId: null, rationale: 'split them' }] });
    expect(c).toMatchObject({ id: 'feat:wf1', type: 'feat', kind: 'wallOfFire', itemId: 'wf1', slug: 'wall-of-fire', cost: 3, spellId: 'wf1', entryId: 'e1', dir: 2, start: { gx: 7, gy: 0 }, castKey: 's:caster:wf1:1:0:wall:2:7:0' });
    expect(c.summary).toMatch(/Wall of Fire/);
  });
  it('the kind has a form class', () => {
    expect(FEAT_KIND_CLASS.wallOfFire).toBe('other');
  });
});
