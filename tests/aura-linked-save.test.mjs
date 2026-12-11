// tests/aura-linked-save.test.mjs
import { describe, it, expect, vi } from 'vitest';
import {
  evaluatePriorState,
  pickBlock,
  collectGmNotes,
  resolveBlockDurations,
  roundGuard,
  requiresHolds,
} from '../scripts/aura-linked-save.mjs';

// #1097: the pure half of aura-linked save abilities.
const MODULE = 'pf2e-dungeon-crawl';
const source = { id: 'queen', actor: { uuid: 'Actor.queen' }, token: { uuid: 'Scene.s.Token.queen' } };
const targetWith = ({ conditions = [], effects = [] } = {}) => ({
  actor: {
    hasCondition: (slug) => conditions.includes(slug),
    getCondition: (slug) => (conditions.includes(slug) ? { slug } : null),
    itemTypes: { effect: effects },
  },
});
const auraEffect = (origin, slug = 'nymphs-beauty') => ({
  slug: 'nymphs-beauty-effect',
  flags: { [MODULE]: { auraSlug: slug, auraSourceTokenUuid: origin } },
});

describe('evaluatePriorState', () => {
  it('a condition predicate is true only while the target has the condition', () => {
    const priorState = { kind: 'condition', slug: 'slowed' };
    expect(evaluatePriorState({ target: targetWith({ conditions: ['slowed'] }), priorState, source })).toEqual({ affected: true });
    expect(evaluatePriorState({ target: targetWith({ conditions: ['frightened'] }), priorState, source })).toEqual({ affected: false });
  });

  it('reads getCondition when the actor has no hasCondition', () => {
    const target = { actor: { getCondition: (s) => (s === 'frightened' ? { slug: s } : null) } };
    expect(evaluatePriorState({ target, priorState: { kind: 'condition', slug: 'frightened' }, source }).affected).toBe(true);
  });

  it('an aura predicate needs the aura effect with the right source', () => {
    const priorState = { kind: 'auraEffect', auraSlug: 'nymphs-beauty' };
    const right = targetWith({ effects: [auraEffect('Scene.s.Token.queen')] });
    const wrong = targetWith({ effects: [auraEffect('Scene.s.Token.other')] });
    const otherAura = targetWith({ effects: [auraEffect('Scene.s.Token.queen', 'something-else')] });
    expect(evaluatePriorState({ target: right, priorState, source }).affected).toBe(true);
    expect(evaluatePriorState({ target: wrong, priorState, source }).affected).toBe(false);
    expect(evaluatePriorState({ target: otherAura, priorState, source }).affected).toBe(false);
    expect(evaluatePriorState({ target: targetWith(), priorState, source }).affected).toBe(false);
  });

  it('a thrown error is not-affected plus an error string, never affected', () => {
    const target = { actor: { hasCondition: () => { throw new Error('boom'); } } };
    const result = evaluatePriorState({ target, priorState: { kind: 'condition', slug: 'slowed' }, source });
    expect(result.affected).toBe(false);
    expect(result.error).toContain('boom');
  });

  it('an unknown prior-state kind is not-affected with an error', () => {
    const result = evaluatePriorState({ target: targetWith(), priorState: { kind: 'weird' }, source });
    expect(result).toMatchObject({ affected: false });
    expect(result.error).toBeTruthy();
  });

  it('no prior state is simply not affected', () => {
    expect(evaluatePriorState({ target: targetWith(), priorState: undefined, source })).toEqual({ affected: false });
  });
});

describe('evaluatePriorState taggedBy (#1607)', () => {
  const tagged = (family) => ({ slug: 'slowed', value: 1, flags: { [MODULE]: { sourceFamily: family } } });
  const withItems = (items) => ({ actor: { itemTypes: { condition: items }, hasCondition: (s) => items.some((i) => i.slug === s) } });
  const priorState = { kind: 'condition', slug: 'slowed', taggedBy: 'petrifyingGaze' };

  it('a Slowed tagged by the family is affected', () => {
    expect(evaluatePriorState({ target: withItems([tagged('petrifyingGaze')]), priorState, source })).toEqual({ affected: true });
  });
  it('an untagged Slowed is not affected', () => {
    expect(evaluatePriorState({ target: withItems([{ slug: 'slowed', value: 1 }]), priorState, source }).affected).toBe(false);
  });
  it('a Slowed tagged by another family is not affected', () => {
    expect(evaluatePriorState({ target: withItems([tagged('somethingElse')]), priorState, source }).affected).toBe(false);
  });
  it('no Slowed is not affected', () => {
    expect(evaluatePriorState({ target: withItems([]), priorState, source }).affected).toBe(false);
  });
  it('a tagged Slowed of another condition slug does not count', () => {
    expect(evaluatePriorState({ target: withItems([{ slug: 'frightened', flags: { [MODULE]: { sourceFamily: 'petrifyingGaze' } } }]), priorState, source }).affected).toBe(false);
  });
  it('scans every Slowed item, not just the first', () => {
    const items = [{ slug: 'slowed', value: 1 }, tagged('petrifyingGaze')];
    expect(evaluatePriorState({ target: withItems(items), priorState, source }).affected).toBe(true);
  });
  it('without taggedBy any Slowed still counts (Focus Gaze unchanged)', () => {
    const target = withItems([{ slug: 'slowed', value: 1 }]);
    expect(evaluatePriorState({ target, priorState: { kind: 'condition', slug: 'slowed' }, source }).affected).toBe(true);
  });
  it('a malformed actor is not affected and never throws', () => {
    expect(evaluatePriorState({ target: { actor: { itemTypes: { condition: 7 } } }, priorState, source }).affected).toBe(false);
    expect(evaluatePriorState({ target: { actor: null }, priorState, source }).affected).toBe(false);
    expect(evaluatePriorState({ target: {}, priorState, source }).affected).toBe(false);
  });
});

describe('evaluatePriorState sameSource (#1785)', () => {
  const flagged = (family, by) => ({ slug: 'slowed', value: 1, flags: { [MODULE]: { sourceFamily: family, sourceActorId: by } } });
  const withItems = (items) => ({ actor: { itemTypes: { condition: items }, hasCondition: (s) => items.some((i) => i.slug === s) } });
  const priorState = { kind: 'condition', slug: 'slowed', taggedBy: 'paralyzingGaze', sameSource: true };
  const me = { id: 'shem', actor: { id: 'actorShem' } };

  it("this creature's own flagged Slowed is affected", () => {
    expect(evaluatePriorState({ target: withItems([flagged('paralyzingGaze', 'actorShem')]), priorState, source: me })).toEqual({ affected: true });
  });
  it("the same family flagged by another creature is not affected", () => {
    expect(evaluatePriorState({ target: withItems([flagged('paralyzingGaze', 'otherActor')]), priorState, source: me }).affected).toBe(false);
  });
  it("#2145: the Slowed the Paralyzing Gaze aura itself applied (flagged by the aura's executor) is read as the gaze's", () => {
    expect(evaluatePriorState({ target: withItems([flagged('paralyzingGaze', 'actorShem')]), priorState, source: me })).toEqual({ affected: true });
  });
  it('an unflagged Slowed (a spell, say) is not affected', () => {
    expect(evaluatePriorState({ target: withItems([{ slug: 'slowed', value: 1 }]), priorState, source: me }).affected).toBe(false);
  });
  it('a Slowed flagged by this creature but another family is not affected', () => {
    expect(evaluatePriorState({ target: withItems([flagged('petrifyingGaze', 'actorShem')]), priorState, source: me }).affected).toBe(false);
  });
  it('a flagged Slowed with no actor id (a #1607 flag) is not this creature\'s', () => {
    expect(evaluatePriorState({ target: withItems([flagged('paralyzingGaze', undefined)]), priorState, source: me }).affected).toBe(false);
  });
  it('a source with no actor id never matches', () => {
    expect(evaluatePriorState({ target: withItems([flagged('paralyzingGaze', undefined)]), priorState, source: { id: 'x', actor: {} } }).affected).toBe(false);
  });
  it('scans every Slowed item', () => {
    const items = [flagged('paralyzingGaze', 'otherActor'), flagged('paralyzingGaze', 'actorShem')];
    expect(evaluatePriorState({ target: withItems(items), priorState, source: me }).affected).toBe(true);
  });
  it('without sameSource the family flag alone still counts (Petrifying Gaze unchanged)', () => {
    const noSame = { kind: 'condition', slug: 'slowed', taggedBy: 'paralyzingGaze' };
    expect(evaluatePriorState({ target: withItems([flagged('paralyzingGaze', 'otherActor')]), priorState: noSame, source: me }).affected).toBe(true);
  });
});

describe('roundGuard (#1785)', () => {
  it('is allowed with no earlier use', () => {
    expect(roundGuard(null, 3)).toEqual({ allowed: true });
    expect(roundGuard(undefined, 3)).toEqual({ allowed: true });
  });
  it('refuses a second use in the same round', () => {
    expect(roundGuard(3, 3)).toEqual({ allowed: false });
  });
  it('allows the next round', () => {
    expect(roundGuard(3, 4)).toEqual({ allowed: true });
  });
  it('treats round 0 as a round, not as no use', () => {
    expect(roundGuard(0, 0)).toEqual({ allowed: false });
  });
});

describe('requiresHolds (#1795)', () => {
  const req = { kind: 'rollOption', option: 'solar-flare' };
  it('is true with no requirement', () => {
    expect(requiresHolds(null, new Set())).toBe(true);
    expect(requiresHolds(undefined, [])).toBe(true);
  });
  it('is true only while the roll option is on (Set or array)', () => {
    expect(requiresHolds(req, new Set(['solar-flare', 'x']))).toBe(true);
    expect(requiresHolds(req, ['solar-flare'])).toBe(true);
    expect(requiresHolds(req, new Set(['other']))).toBe(false);
    expect(requiresHolds(req, [])).toBe(false);
  });
  it('an unreadable option set counts as off', () => {
    expect(requiresHolds(req, null)).toBe(false);
    expect(requiresHolds(req, undefined)).toBe(false);
  });
  it('an unknown kind or a missing option never holds', () => {
    expect(requiresHolds({ kind: 'mystery', option: 'solar-flare' }, ['solar-flare'])).toBe(false);
    expect(requiresHolds({ kind: 'rollOption' }, ['solar-flare'])).toBe(false);
  });
});

describe('pickBlock', () => {
  const descriptor = {
    degrees: { criticalSuccess: { n: 'cs' }, success: { n: 's' }, failure: { n: 'f' }, criticalFailure: { n: 'cf' } },
    greater: { failure: { n: 'gf' } },
  };
  it('failure with the prior state takes the greater block; without it the normal block', () => {
    expect(pickBlock({ descriptor, degree: 'failure', affected: true })).toEqual({ n: 'gf' });
    expect(pickBlock({ descriptor, degree: 'failure', affected: false })).toEqual({ n: 'f' });
  });
  it('a success or critical success is never greater', () => {
    expect(pickBlock({ descriptor, degree: 'success', affected: true })).toEqual({ n: 's' });
    expect(pickBlock({ descriptor, degree: 'criticalSuccess', affected: true })).toEqual({ n: 'cs' });
  });
  it('critical failure falls back to the failure greater block when none is defined, else uses its own', () => {
    expect(pickBlock({ descriptor, degree: 'criticalFailure', affected: true })).toEqual({ n: 'gf' });
    const own = { ...descriptor, greater: { failure: { n: 'gf' }, criticalFailure: { n: 'gcf' } } };
    expect(pickBlock({ descriptor: own, degree: 'criticalFailure', affected: true })).toEqual({ n: 'gcf' });
  });
  it('a descriptor with no greater block always uses the normal one', () => {
    expect(pickBlock({ descriptor: { degrees: descriptor.degrees }, degree: 'failure', affected: true })).toEqual({ n: 'f' });
  });
  it('no block for an unknown degree', () => {
    expect(pickBlock({ descriptor, degree: 'bogus', affected: false })).toBeNull();
  });
});

describe('collectGmNotes', () => {
  it('lists the block\'s gmNote, nothing otherwise', () => {
    expect(collectGmNotes({ gmNote: 'do it by hand' })).toEqual(['do it by hand']);
    expect(collectGmNotes({})).toEqual([]);
    expect(collectGmNotes(null)).toEqual([]);
  });
});

describe('resolveBlockDurations', () => {
  it('rolls a dice duration once and turns the rounds into seconds', async () => {
    const roll = vi.fn(async () => 3);
    const block = { none: false, conditions: [{ slug: 'fleeing', value: null, durationSeconds: { dice: '1d4', unit: 'rounds' } }], penalties: [], effects: [] };
    const { block: resolved, notes } = await resolveBlockDurations(block, roll);
    expect(roll).toHaveBeenCalledWith('1d4');
    expect(resolved.conditions[0].durationSeconds).toBe(18);
    expect(notes).toEqual(['fleeing for 3 rounds']);
    expect(block.conditions[0].durationSeconds).toEqual({ dice: '1d4', unit: 'rounds' });
  });
  it('leaves plain durations alone', async () => {
    const block = { none: false, conditions: [{ slug: 'slowed', value: 1, durationSeconds: 60 }] };
    expect((await resolveBlockDurations(block, vi.fn())).block).toEqual(block);
  });
  it('a failed roll falls back to the maximum and says so', async () => {
    const block = { none: false, conditions: [{ slug: 'fleeing', value: null, durationSeconds: { dice: '1d4', unit: 'rounds' } }] };
    const { block: resolved, notes } = await resolveBlockDurations(block, async () => { throw new Error('x'); });
    expect(resolved.conditions[0].durationSeconds).toBe(24);
    expect(notes[0]).toMatch(/maximum/);
  });
});
