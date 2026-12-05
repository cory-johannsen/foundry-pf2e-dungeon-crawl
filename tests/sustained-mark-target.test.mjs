// tests/sustained-mark-target.test.mjs
import { describe, it, expect, vi } from 'vitest';
import {
  designateAllies, shouldDismissMark, buildDismissCandidates, executeDismissMark, executeSustain,
  buildSustainCandidates, extendMarkEffect, markAllyRules, lapseReason, readSustaining,
  applyAllyEdit, planDismissal,
} from '../scripts/sustained-effects.mjs';
import { flagActor } from './helpers/flag-actor.mjs';

const markEntry = (over = {}) => ({
  abilityName: 'Mark Target', actionName: 'Sustain', abilitySlug: 'mark-target', combatId: 'c1', sourceCombatantId: 'v',
  targets: [{ id: 't1', effectId: 'e1' }], roundsSustained: 0, maxRounds: null, repeatsWithoutSave: false, until: null,
  dismissible: true, allyDesignation: { max: 5 }, trustedAllies: [], ...over,
});
const venator = (e) => ({ id: 'v', name: 'Venator', actor: flagActor({ sustaining: { 'mark-target': e } }) });

describe('designateAllies (#1102)', () => {
  const near = (n) => Array.from({ length: n }, (_, i) => ({ tokenId: `a${i}`, name: `A${i}`, distance: (n - i) * 5 }));
  it('picks allies nearest first and caps at 5; a sixth is refused', () => {
    const out = designateAllies({ candidates: near(8), max: 5 });
    expect(out).toHaveLength(5);
    expect(out[0]).toBe('a7');
  });
  it('keeps existing designations, de-duplicates and never exceeds the cap', () => {
    const out = designateAllies({ candidates: near(8), max: 5, existing: ['x', 'y', 'x', 'a7'] });
    expect(out).toHaveLength(5);
    expect(out.slice(0, 3)).toEqual(['x', 'y', 'a7']);
    expect(designateAllies({ candidates: near(3), max: 5, existing: ['1', '2', '3', '4', '5', '6', '7'] })).toHaveLength(5);
  });
});

describe('Dismiss (#1102)', () => {
  it('shouldDismissMark only when no marked enemy is still hostile and alive', () => {
    expect(shouldDismissMark(markEntry(), () => true)).toBe(false);
    expect(shouldDismissMark(markEntry(), () => false)).toBe(true);
    expect(shouldDismissMark(markEntry({ targets: [] }), () => false)).toBe(false);
  });
  it('the AI candidate is offered only when the mark is no longer useful', () => {
    const v = venator(markEntry());
    expect(buildDismissCandidates(v.actor, { isHostileAlive: () => true })).toEqual([]);
    const c = buildDismissCandidates(v.actor, { isHostileAlive: () => false });
    expect(c).toEqual([expect.objectContaining({ id: 'dismiss:mark-target', type: 'dismissMark', cost: 1 })]);
  });
  it('executing it removes the mark effect and the record', async () => {
    const v = venator(markEntry());
    const removeMark = vi.fn(async () => {});
    const r = await executeDismissMark(v, { abilitySlug: 'mark-target' }, { targetOf: (id) => ({ id }), removeMark });
    expect(r.performed).toBe(true);
    expect(removeMark).toHaveBeenCalledTimes(1);
    expect(readSustaining(v.actor)).toEqual({});
  });
});

describe('the Mark Target Sustain (#1102)', () => {
  const deps = (over = {}) => ({
    targetOf: (id) => ({ id, name: id }), isAlive: () => true,
    alliesInView: () => [{ tokenId: 'a1', distance: 10 }, { tokenId: 'a2', distance: 5 }],
    extendMark: vi.fn(async () => {}), whisper: vi.fn(), ...over,
  });
  it('is offered only with a marked enemy and room for more trusted allies', () => {
    const v = venator(markEntry());
    expect(buildSustainCandidates(v.actor, { alliesAvailable: () => 2 })).toHaveLength(1);
    expect(buildSustainCandidates(v.actor, { alliesAvailable: () => 0 })).toEqual([]);
    expect(buildSustainCandidates(venator(markEntry({ trustedAllies: ['1', '2', '3', '4', '5'] })).actor, { alliesAvailable: () => 2 })).toEqual([]);
  });
  it('designates the nearest allies, extends each mark and records them', async () => {
    const v = venator(markEntry());
    const d = deps();
    const r = await executeSustain(v, { abilitySlug: 'mark-target' }, d);
    expect(r.performed).toBe(true);
    expect(d.extendMark).toHaveBeenCalledWith({ id: 't1', name: 't1' }, expect.objectContaining({ id: 't1' }), expect.anything(), ['a2', 'a1']);
    expect(readSustaining(v.actor)['mark-target'].trustedAllies).toEqual(['a2', 'a1']);
  });
  it('refuses a sixth ally', async () => {
    const v = venator(markEntry({ trustedAllies: ['1', '2', '3', '4', '5'] }));
    expect(await executeSustain(v, { abilitySlug: 'mark-target' }, deps())).toEqual({ performed: false });
  });
});

describe('the mark lasts a day (#1102)', () => {
  it('has no turn-end lapse, even when the source dies', () => {
    expect(lapseReason(markEntry(), { sourceAlive: false, now: { round: 50, turn: 0 } })).toBeNull();
  });
});

describe('extending the effect (#1102)', () => {
  it('adds attack and save penalties predicated on each ally\'s signature, replacing earlier extensions', () => {
    const rules = markAllyRules(['sigA', 'sigB']);
    expect(rules).toEqual([
      expect.objectContaining({ selector: ['attack'], value: -1, type: 'status', predicate: [{ or: ['target:signature:sigA', 'target:signature:sigB'] }] }),
      expect.objectContaining({ selector: ['saving-throw'], value: -1, predicate: [{ or: ['origin:signature:sigA', 'origin:signature:sigB'] }] }),
    ]);
    expect(markAllyRules([])).toEqual([]);
    const base = { key: 'FlatModifier', selector: ['attack'], value: -1, predicate: [{ or: ['target:trait:aeon'] }] };
    const effect = { system: { rules: [base, ...markAllyRules(['old']).map((r) => ({ ...r, slug: 'trusted-ally' }))] } };
    const update = extendMarkEffect(effect, ['sigA'], ['tokA']);
    expect(update['system.rules']).toHaveLength(3);
    expect(update['system.rules'][0]).toBe(base);
    expect(JSON.stringify(update['system.rules'])).not.toContain('old');
    expect(update['flags.pf2e-dungeon-crawl.trustedAllies']).toEqual(['tokA']);
  });
});

describe('applyAllyEdit (#1625)', () => {
  const entry = markEntry({ allyDesignation: { max: 3 } });
  it('caps at max', () => expect(applyAllyEdit(entry, ['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c']));
  it('de-duplicates, preserving order', () => expect(applyAllyEdit(entry, ['b', 'a', 'b'], new Set(['a', 'b']))).toEqual(['b', 'a']));
  it('returns a shorter list as given', () => expect(applyAllyEdit(entry, ['a'], ['a', 'b'])).toEqual(['a']));
  it('drops unknown ids', () => expect(applyAllyEdit(entry, ['a', 'x'], ['a'])).toEqual(['a']));
  it('handles empty / undefined', () => {
    expect(applyAllyEdit(entry, [], ['a'])).toEqual([]);
    expect(applyAllyEdit(entry, undefined, ['a'])).toEqual([]);
  });
  it('absent or 0 max gives []', () => {
    expect(applyAllyEdit({}, ['a'], ['a'])).toEqual([]);
    expect(applyAllyEdit({ allyDesignation: { max: 0 } }, ['a'], ['a'])).toEqual([]);
  });
  it('does not mutate', () => {
    const e = markEntry({ trustedAllies: ['a'] });
    const snap = JSON.stringify(e);
    applyAllyEdit(e, ['a', 'b'], ['a', 'b']);
    expect(JSON.stringify(e)).toBe(snap);
  });
});

describe('planDismissal (#1624)', () => {
  it('returns each target effect id and skips ones without', () => {
    const plan = planDismissal(markEntry({ targets: [{ id: 't1', effectId: 'e1' }, { id: 't2' }, { id: 't3', effectId: 'e3' }] }));
    expect(plan.targets).toEqual([{ id: 't1', effectId: 'e1' }, { id: 't3', effectId: 'e3' }]);
  });
  it('empty for a non-dismissible or null entry', () => {
    expect(planDismissal(markEntry({ dismissible: false }))).toEqual({ targets: [], note: '' });
    expect(planDismissal(null)).toEqual({ targets: [], note: '' });
  });
  it('pluralizes the note', () => {
    expect(planDismissal(markEntry()).note).toBe('dismissed Mark Target (1 mark)');
    const two = planDismissal(markEntry({ targets: [{ id: 'a', effectId: 'x' }, { id: 'b', effectId: 'y' }] }));
    expect(two.note).toBe('dismissed Mark Target (2 marks)');
  });
});
