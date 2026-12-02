// tests/agent-candidates-stage-info.test.mjs (#1009)
import { describe, it, expect } from 'vitest';
import {
  CANDIDATE_STAGE_ID_CAP,
  CANDIDATE_STAGE_DROPPED_CAP,
  summarizeVocabulary,
  classifyPicks,
  buildCandidateStageInfo,
} from '../scripts/agent-candidates.mjs';

function bigVocab() {
  const v = [];
  for (let i = 0; i < 6; i++) v.push({ type: 'maneuver', slug: `m${i}`, targetId: 'opp1' });
  for (let i = 0; i < 9; i++) v.push({ type: 'feat', slug: `f${i}`, targetId: null });
  for (let i = 0; i < 2; i++) v.push({ type: 'npcAbility', slug: `a${i}`, targetId: null });
  for (let i = 0; i < 14; i++) v.push({ type: 'npcSelf', slug: `s${i}`, targetId: null });
  return v;
}

describe('caps', () => {
  it('are 12', () => {
    expect(CANDIDATE_STAGE_ID_CAP).toBe(12);
    expect(CANDIDATE_STAGE_DROPPED_CAP).toBe(12);
  });
});

describe('summarizeVocabulary', () => {
  it('counts by type and caps the id list', () => {
    const out = summarizeVocabulary(bigVocab());
    expect(out.total).toBe(31);
    expect(out.byType).toEqual({ maneuver: 6, feat: 9, npcAbility: 2, npcSelf: 14 });
    expect(out.ids).toHaveLength(12);
    expect(out.ids[0]).toBe('maneuver:m0:opp1');
    expect(out.ids[6]).toBe('feat:f0');
    expect(out.moreCount).toBe(19);
  });
  it('falls back to baseSlug/name and tolerates a non-array', () => {
    expect(summarizeVocabulary([{ type: 'feat', baseSlug: 'rage' }, { type: 'feat', name: 'Fury' }]).ids).toEqual(['feat:rage', 'feat:Fury']);
    expect(summarizeVocabulary(null)).toEqual({ total: 0, byType: {}, ids: [], moreCount: 0 });
  });
});

describe('classifyPicks', () => {
  const vocab = [
    { type: 'maneuver', slug: 'trip', targetId: 'opp1' },
    { type: 'npcSelf', slug: 'heal', targetId: null },
  ];
  it('accepts a legal pick', () => {
    expect(classifyPicks([{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }], vocab)).toEqual({ returned: 1, accepted: 1, dropped: [], droppedMore: 0 });
  });
  it('unknown-id', () => {
    const r = classifyPicks([{ type: 'maneuver', slug: 'shove', targetId: 'opp1' }], vocab);
    expect(r.dropped).toEqual([{ id: 'maneuver:shove:opp1', reason: 'unknown-id' }]);
    expect(r.accepted).toBe(0);
  });
  it('wrong-target', () => {
    const r = classifyPicks([{ type: 'maneuver', slug: 'trip', targetId: 'opp9' }], vocab);
    expect(r.dropped).toEqual([{ id: 'maneuver:trip:opp9', reason: 'wrong-target' }]);
  });
  it('duplicate', () => {
    const p = { type: 'maneuver', slug: 'trip', targetId: 'opp1' };
    const r = classifyPicks([p, { ...p }], vocab);
    expect(r.accepted).toBe(1);
    expect(r.dropped).toEqual([{ id: 'maneuver:trip:opp1', reason: 'duplicate' }]);
  });
  it('not-legal for junk picks', () => {
    const r = classifyPicks([null, 'x', { type: 'feat' }], vocab);
    expect(r.returned).toBe(3);
    expect(r.dropped.map((d) => d.reason)).toEqual(['not-legal', 'not-legal', 'not-legal']);
    expect(r.dropped[0].id).toBe('?');
  });
  it('accepts a null-target pick against a self-targeting entry', () => {
    expect(classifyPicks([{ type: 'npcSelf', slug: 'heal', targetId: null }], vocab).accepted).toBe(1);
    expect(classifyPicks([{ type: 'npcSelf', slug: 'heal' }], vocab).accepted).toBe(1);
    expect(classifyPicks([{ type: 'npcSelf', slug: 'heal', targetId: '' }], vocab).accepted).toBe(1);
  });
  it('caps dropped and counts the rest', () => {
    const r = classifyPicks(Array(15).fill(null), vocab);
    expect(r.returned).toBe(15);
    expect(r.dropped).toHaveLength(12);
    expect(r.droppedMore).toBe(3);
  });
  it('non-array picks', () => {
    expect(classifyPicks(undefined, vocab)).toEqual({ returned: 0, accepted: 0, dropped: [], droppedMore: 0 });
  });
});

describe('buildCandidateStageInfo', () => {
  const vocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];
  const picks = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];
  it('merges meta with clientMs', () => {
    const out = buildCandidateStageInfo({ meta: { model: 'reasoning', serverMs: 5 }, clientMs: 9, vocabulary, picks });
    expect(out.meta).toEqual({ model: 'reasoning', serverMs: 5, clientMs: 9 });
    expect(out.vocabulary.total).toBe(1);
    expect(out.picks.accepted).toBe(1);
  });
  it('ignores non-object meta and NaN clientMs, omitting meta when empty', () => {
    for (const meta of ['x', [], null, undefined]) {
      const out = buildCandidateStageInfo({ meta, clientMs: NaN, vocabulary, picks });
      expect(out).not.toHaveProperty('meta');
    }
  });
  it('keeps clientMs alone', () => {
    expect(buildCandidateStageInfo({ meta: 'x', clientMs: 4, vocabulary, picks }).meta).toEqual({ clientMs: 4 });
  });
});
