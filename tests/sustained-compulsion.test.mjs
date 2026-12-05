// tests/sustained-compulsion.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { compulsionOf, compelledCandidates, compulsionRangeEnds, entriesEndedByAttack } from '../scripts/sustained-effects.mjs';
import { flagActor } from './helpers/flag-actor.mjs';

const melody = (targets, over = {}) => ({
  abilityName: 'Haunting Melody', abilitySlug: 'haunting-melody', sourceCombatantId: 'src', targets,
  compulsion: { kind: 'moveToward', criticalFailureOnly: true, endsOnAttack: true }, ...over,
});
const combatWith = (entry) => ({
  combatants: [
    { id: 'src', name: 'Nosoi', actor: flagActor({ sustaining: { 'haunting-melody': entry } }) },
    { id: 'v1', name: 'Victim', actor: flagActor() },
  ],
});
const strideCandidate = { id: 'stride:approach:src', type: 'stride', posture: 'approach', targetId: 'src', summary: 'Move toward Nosoi' };
const candidates = [strideCandidate, { id: 'strike:x', type: 'strike' }, { id: 'endTurn', type: 'endTurn' }];
const ai = { name: 'Victim' };

describe('compulsionOf (#1102)', () => {
  it('only a critical-failure Haunting Melody victim is compelled', () => {
    const combat = combatWith(melody([{ id: 'v1', outcome: 'failure' }, { id: 'v2', outcome: 'criticalFailure', compelled: true }]));
    expect(compulsionOf(combat, 'v1')).toBeNull();
    expect(compulsionOf(combat, 'v2')).toMatchObject({ sourceCombatantId: 'src', abilityName: 'Haunting Melody' });
  });
  it('Hypnosis binds only once the record says the naga has moved', () => {
    const compulsion = { kind: 'moveToward', stayWithin: 30, onlyIfSourceMoved: true, endsOnAttack: true };
    expect(compulsionOf(combatWith(melody([{ id: 'v1' }], { compulsion, sourceMoved: false })), 'v1')).toBeNull();
    expect(compulsionOf(combatWith(melody([{ id: 'v1' }], { compulsion })), 'v1')).toBeNull();
    expect(compulsionOf(combatWith(melody([{ id: 'v1' }], { compulsion, sourceMoved: true })), 'v1')).toMatchObject({ abilitySlug: 'haunting-melody' });
  });
  it('a compulsion without onlyIfSourceMoved binds regardless of the flag', () => {
    const entry = melody([{ id: 'v1', compelled: true }], { sourceMoved: false });
    expect(compulsionOf(combatWith(entry), 'v1')).toMatchObject({ abilityName: 'Haunting Melody' });
  });
  it('an ability with no compulsion yields none', () => {
    expect(compulsionOf(combatWith(melody([{ id: 'v1' }], { compulsion: undefined })), 'v1')).toBeNull();
  });
});

describe('compelledCandidates (#1102)', () => {
  const compulsion = { sourceCombatantId: 'src', abilityName: 'Haunting Melody' };
  it('an AI target strides toward the source and may end its turn', () => {
    const out = compelledCandidates(candidates, ai, { compulsion, isAgentControlled: () => true, isAdjacent: () => false });
    expect(out.map((c) => c.type)).toEqual(['stride', 'endTurn']);
    expect(out[0].targetId).toBe('src');
  });
  it('adjacent to the source it stays still: only ending the turn', () => {
    const out = compelledCandidates(candidates, ai, { compulsion, isAgentControlled: () => true, isAdjacent: () => true });
    expect(out.map((c) => c.type)).toEqual(['endTurn']);
  });
  it('no path to the source reports "can\'t reach" and takes no action', () => {
    const report = vi.fn();
    const out = compelledCandidates([{ id: 'endTurn', type: 'endTurn' }, { id: 'strike:x', type: 'strike' }], ai, { compulsion, isAgentControlled: () => true, isAdjacent: () => false, report });
    expect(out.map((c) => c.type)).toEqual(['endTurn']);
    expect(report).toHaveBeenCalledWith(expect.stringContaining("can't reach"));
  });
  it('a human-driven target and an uncompelled one are not narrowed', () => {
    expect(compelledCandidates(candidates, ai, { compulsion, isAgentControlled: () => false, isAdjacent: () => false })).toBe(candidates);
    expect(compelledCandidates(candidates, ai, { compulsion: null, isAgentControlled: () => true, isAdjacent: () => false })).toBe(candidates);
  });
});

describe('compulsionRangeEnds (#1102)', () => {
  it('ends for a creature that cannot end its turn within the stay-within range', () => {
    expect(compulsionRangeEnds({ distanceFeet: 80, stayWithin: 30, reachFeet: 25 })).toBe(true);
    expect(compulsionRangeEnds({ distanceFeet: 50, stayWithin: 30, reachFeet: 25 })).toBe(false);
    expect(compulsionRangeEnds({ distanceFeet: 20, stayWithin: 30, reachFeet: 0 })).toBe(false);
  });
  it('no stay-within means the range never ends it', () => {
    expect(compulsionRangeEnds({ distanceFeet: 500, stayWithin: undefined, reachFeet: 0 })).toBe(false);
  });
});

describe('entriesEndedByAttack (#1102)', () => {
  it('an attack on a compelled creature finds its record; an attack on someone else does not', () => {
    const combat = combatWith(melody([{ id: 'v1', outcome: 'criticalFailure', compelled: true }]));
    expect(entriesEndedByAttack(combat, 'v1').map((e) => e.slug)).toEqual(['haunting-melody']);
    expect(entriesEndedByAttack(combat, 'bystander')).toEqual([]);
  });
  it('a compulsion that does not end on attack is left alone', () => {
    const combat = combatWith(melody([{ id: 'v1' }], { compulsion: { kind: 'moveToward', endsOnAttack: false } }));
    expect(entriesEndedByAttack(combat, 'v1')).toEqual([]);
  });
});
