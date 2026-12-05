// tests/agent-candidates-stage-info.test.mjs (#1009)
import { describe, it, expect } from 'vitest';
import {
  CANDIDATE_STAGE_ID_CAP,
  CANDIDATE_STAGE_DROPPED_CAP,
  summarizeVocabulary,
  classifyPicks,
  buildCandidateStageInfo,
  classifyCandidateStage,
  isFallbackStatus,
  CANDIDATE_STAGE_MESSAGE_CAP,
  nextFailureRun,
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

// ---- #1148: failure classification ----
const err = (kind, extra = {}, message = 'm') => Object.assign(new Error(message), { kind, ...extra });

describe('classifyCandidateStage (#1148)', () => {
  it('timeout uses the supplied seconds', () => {
    expect(classifyCandidateStage({ error: err('timeout'), timeoutSeconds: 20 })).toEqual({ status: 'timeout', message: 'no response after 20 s' });
  });
  it('network keeps the error text', () => {
    expect(classifyCandidateStage({ error: err('network', {}, 'fetch failed') })).toEqual({ status: 'network', message: 'fetch failed' });
  });
  it('http with and without serviceMessage', () => {
    expect(classifyCandidateStage({ error: err('http', { status: 502, serviceMessage: 'boom' }) })).toEqual({ status: 'http', message: 'boom', httpStatus: 502 });
    expect(classifyCandidateStage({ error: err('http', { status: 500 }) })).toEqual({ status: 'http', message: 'unknown error', httpStatus: 500 });
  });
  it('malformed json', () => {
    expect(classifyCandidateStage({ error: err('malformed') })).toEqual({ status: 'malformed', message: 'response was not JSON' });
  });
  it('other thrown values default to network and never throw', () => {
    expect(classifyCandidateStage({ error: new Error('weird') })).toEqual({ status: 'network', message: 'Error: weird' });
    expect(classifyCandidateStage({ error: 'str' })).toEqual({ status: 'network', message: 'str' });
    expect(classifyCandidateStage({ error: { toString() { throw new Error('x'); } } }).status).toBe('network');
  });
  it('200 responses: non-array, empty, non-empty', () => {
    expect(classifyCandidateStage({ response: { picks: 'x' } })).toEqual({ status: 'malformed', message: 'response had no picks array' });
    expect(classifyCandidateStage({ response: {} })).toEqual({ status: 'malformed', message: 'response had no picks array' });
    expect(classifyCandidateStage({ response: { picks: [] } })).toEqual({ status: 'ok-empty' });
    expect(classifyCandidateStage({ response: { picks: [{}] } })).toEqual({ status: 'ok' });
  });
  it('ok-empty is never confused with malformed', () => {
    expect(classifyCandidateStage({ response: { picks: [] } }).status).not.toBe('malformed');
  });
  it('messages collapse to one line and cap at 160 chars', () => {
    expect(CANDIDATE_STAGE_MESSAGE_CAP).toBe(160);
    const out = classifyCandidateStage({ error: err('http', { status: 500, serviceMessage: 'a\n\n  b\tc' }) });
    expect(out.message).toBe('a b c');
    const big = classifyCandidateStage({ error: err('network', {}, 'x'.repeat(500)) });
    expect(big.message).toHaveLength(160);
  });
  it('isFallbackStatus is true exactly for timeout/network/http/malformed', () => {
    for (const s of ['timeout', 'network', 'http', 'malformed']) expect(isFallbackStatus(s)).toBe(true);
    for (const s of ['ok', 'ok-empty', undefined, 'bogus']) expect(isFallbackStatus(s)).toBe(false);
  });
});

describe('buildCandidateStageInfo with classification (#1148)', () => {
  const vocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'o1' }];
  it('existing call shape is unchanged (no new fields)', () => {
    const out = buildCandidateStageInfo({ meta: { a: 1 }, clientMs: 5, vocabulary, picks: [] });
    expect(Object.keys(out).sort()).toEqual(['meta', 'picks', 'vocabulary']);
  });
  it('failure: meta is clientMs only, zero picks, vocabulary summarized, flags set', () => {
    const out = buildCandidateStageInfo({
      clientMs: 20000, vocabulary, picks: [],
      classification: { status: 'http', message: 'boom', httpStatus: 502 },
    });
    expect(out.meta).toEqual({ clientMs: 20000 });
    expect(out.picks).toEqual({ returned: 0, accepted: 0, dropped: [], droppedMore: 0 });
    expect(out.vocabulary.total).toBe(1);
    expect(out).toMatchObject({ status: 'http', reason: 'boom', httpStatus: 502, fallback: true, deterministicUsed: true });
  });
  it('ok-empty and ok are not fallbacks and null out missing fields', () => {
    const out = buildCandidateStageInfo({ clientMs: 1, vocabulary, picks: [], classification: { status: 'ok-empty' } });
    expect(out).toMatchObject({ status: 'ok-empty', reason: null, httpStatus: null, fallback: false, deterministicUsed: false });
  });
  it('merges response meta when present', () => {
    const out = buildCandidateStageInfo({ meta: { model: 'm' }, clientMs: 3, vocabulary, picks: [], classification: { status: 'ok-empty' } });
    expect(out.meta).toEqual({ model: 'm', clientMs: 3 });
  });
});

describe('nextFailureRun (#1234)', () => {
  const fail = { status: 'timeout', fallback: true };
  const ok = { status: 'ok', fallback: false };
  const empty = { status: 'ok-empty', fallback: false };
  function feed(stages, threshold, start) {
    let state = start;
    const whispers = [];
    for (const s of stages) {
      const r = nextFailureRun(state, s, threshold);
      state = r.state;
      whispers.push(r.whisper);
    }
    return { state, whispers };
  }
  it('whispers once when the run reaches the threshold, then keeps counting silently', () => {
    const { state, whispers } = feed([fail, fail, fail, fail, fail], 3);
    expect(whispers).toEqual([false, false, true, false, false]);
    expect(state).toEqual({ run: 5, notified: true });
  });
  it('ok and ok-empty reset, and a later run whispers again', () => {
    for (const reset of [ok, empty]) {
      const { state, whispers } = feed([fail, fail, fail, reset, fail, fail, fail], 3);
      expect(whispers).toEqual([false, false, true, false, false, false, true]);
      expect(state).toEqual({ run: 3, notified: true });
      expect(nextFailureRun({ run: 4, notified: true }, reset, 3).state).toEqual({ run: 0, notified: false });
    }
  });
  it('threshold 0 never whispers; threshold 1 whispers on the first failure', () => {
    expect(feed([fail, fail, fail, fail], 0).whispers).toEqual([false, false, false, false]);
    expect(feed([fail, fail], 1).whispers).toEqual([true, false]);
  });
  it('null or signal-less stages leave the state unchanged', () => {
    const prev = { run: 2, notified: false };
    for (const stage of [null, undefined, {}, { status: 'weird' }]) {
      expect(nextFailureRun(prev, stage, 3)).toEqual({ state: prev, whisper: false });
    }
  });
  it('malformed prev behaves as fresh', () => {
    for (const prev of [undefined, null, 'x', { run: NaN, notified: 'yes' }, { run: -2 }]) {
      expect(nextFailureRun(prev, fail, 3)).toEqual({ state: { run: 1, notified: false }, whisper: false });
    }
  });
  it('does not mutate prev', () => {
    const prev = Object.freeze({ run: 2, notified: false });
    expect(nextFailureRun(prev, fail, 3).whisper).toBe(true);
    expect(prev).toEqual({ run: 2, notified: false });
  });
});
