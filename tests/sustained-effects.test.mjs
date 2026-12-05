// tests/sustained-effects.test.mjs
import { describe, it, expect } from 'vitest';
import { targetingExcludes, filterTargets, isImmuneToAbility, escalate, sustainFlags, readSustaining, recordSustaining } from '../scripts/sustained-effects.mjs';
import { flagActor } from './helpers/flag-actor.mjs';

const creature = (name, traits = [], extra = {}) => ({ name, actor: { traits: new Set(traits), ...extra } });

describe('targeting (#1102)', () => {
  const melody = { allowModes: ['living', 'undead'], excludeTraits: ['psychopomp'], affectsMindless: true };
  it('drops a psychopomp, keeps a mindless undead and a plain creature, drops a construct', () => {
    const list = [creature('Psychopomp Usher', ['psychopomp', 'undead']), creature('Zombie', ['undead', 'mindless']), creature('Orc', ['humanoid']), creature('Golem', ['construct'])];
    expect(filterTargets(list, melody).map((c) => c.name)).toEqual(['Zombie', 'Orc']);
  });
  it('Soul Scream spares aberrations only', () => {
    const scream = { excludeTypes: ['aberration'] };
    expect(targetingExcludes(scream, { traits: new Set(['aberration']) })).toBe(true);
    expect(targetingExcludes(scream, { traits: new Set(['humanoid']) })).toBe(false);
  });
  it('includeTypes limits to the listed types; no targeting excludes nothing', () => {
    expect(targetingExcludes({ includeTypes: ['beast'] }, { traits: new Set(['humanoid']) })).toBe(true);
    expect(targetingExcludes({ includeTypes: ['beast'] }, { traits: new Set(['beast']) })).toBe(false);
    expect(targetingExcludes(null, { traits: new Set() })).toBe(false);
  });
  it('affectsMindless ignores a mental-only immunity but not another trait\'s immunity', () => {
    const item = { system: { traits: { value: ['auditory', 'mental', 'divine'] } } };
    const mindless = { attributes: { immunities: [{ type: 'mental' }] }, isImmuneTo: () => true };
    const deaf = { attributes: { immunities: [{ type: 'auditory' }] }, isImmuneTo: () => true };
    expect(isImmuneToAbility(mindless, item, { affectsMindless: true })).toBe(false);
    expect(isImmuneToAbility(deaf, item, { affectsMindless: true })).toBe(true);
    expect(isImmuneToAbility(mindless, item, null)).toBe(true);
  });
});

describe('escalate (#1102)', () => {
  const escalation = { condition: 'stupefied', perFail: 1, perCritFail: 2, max: 4 };
  it('a first failure gives 1, a critical failure 2', () => {
    expect(escalate({ current: 0, degree: 'failure', escalation })).toBe(1);
    expect(escalate({ current: null, degree: 'criticalFailure', escalation })).toBe(2);
  });
  it('a later failure +1, a later critical failure +2, never above 4', () => {
    expect(escalate({ current: 1, degree: 'failure', escalation })).toBe(2);
    expect(escalate({ current: 2, degree: 'criticalFailure', escalation })).toBe(4);
    expect(escalate({ current: 4, degree: 'criticalFailure', escalation })).toBe(4);
    expect(escalate({ current: 3, degree: 'criticalFailure', escalation })).toBe(4);
  });
  it('a success adds nothing; another creature\'s value is independent', () => {
    expect(escalate({ current: 3, degree: 'success', escalation })).toBeNull();
    expect(escalate({ current: 3, degree: 'criticalSuccess', escalation })).toBeNull();
    expect(escalate({ current: 0, degree: 'failure', escalation })).toBe(1);
    expect(escalate({ current: 1, degree: 'failure', escalation: null })).toBeNull();
  });
});

describe('the sustaining record (#1102)', () => {
  it('sustainFlags names the source, ability and cap', () => {
    expect(sustainFlags({ sourceTokenId: 't1', abilitySlug: 'soul-scream', maxRounds: 6 })).toEqual({ sustainable: true, sourceTokenId: 't1', abilitySlug: 'soul-scream', roundsSustained: 0, maxRounds: 6 });
  });
  it('writes, reads and removes a record on the source actor', async () => {
    const actor = flagActor();
    expect(readSustaining(actor)).toEqual({});
    await recordSustaining(actor, 'soul-scream', { abilityName: 'Soul Scream', targets: [{ id: 'a' }] });
    expect(readSustaining(actor)['soul-scream'].targets).toEqual([{ id: 'a' }]);
    await recordSustaining(actor, 'soul-scream', null);
    expect(readSustaining(actor)).toEqual({});
  });
  it('a failing write is swallowed', async () => {
    const actor = { getFlag: () => ({}), update: async () => { throw new Error('boom'); } };
    const orig = console.error;
    console.error = () => {};
    await expect(recordSustaining(actor, 'x', { a: 1 })).resolves.toBe(false);
    console.error = orig;
  });
});
