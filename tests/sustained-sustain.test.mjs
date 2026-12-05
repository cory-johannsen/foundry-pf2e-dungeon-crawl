// tests/sustained-sustain.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { buildSustainCandidates, executeSustain, lapseReason, readSustaining } from '../scripts/sustained-effects.mjs';
import { flagActor } from './helpers/flag-actor.mjs';

const entry = (over = {}) => ({
  abilityName: 'Soul Scream', actionName: 'Sustain', itemId: 'i1', abilitySlug: 'soul-scream', combatId: 'c1', sourceCombatantId: 's',
  targets: [{ id: 'a', outcome: 'failure' }, { id: 'b', outcome: 'success' }],
  roundsSustained: 0, maxRounds: 6, repeatsWithoutSave: true, until: { round: 2, turn: 1 }, shape: { areaType: 'emanation', distanceFeet: 10 },
  ...over,
});
const source = (e) => ({ id: 's', name: 'Irnakurse', actor: flagActor({ sustaining: { 'soul-scream': e } }) });

describe('buildSustainCandidates (#1102)', () => {
  it('is offered with a live record and an affected enemy, scored by the affected count', () => {
    const c = buildSustainCandidates(source(entry()).actor, { isAffectedEnemy: () => true });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ id: 'sustain:soul-scream', type: 'sustain', cost: 1, abilitySlug: 'soul-scream', affectedCount: 2, score: 2 });
  });
  it('scores higher with more affected enemies, lower at the penultimate round', () => {
    const one = buildSustainCandidates(source(entry({ targets: [{ id: 'a' }] })).actor, {})[0];
    const two = buildSustainCandidates(source(entry()).actor, {})[0];
    expect(two.score).toBeGreaterThan(one.score);
    const last = buildSustainCandidates(source(entry({ roundsSustained: 5 })).actor, {})[0];
    expect(last.score).toBe(1);
  });
  it('is not offered with no record, no affected enemy, at the cap, or with no action left', () => {
    expect(buildSustainCandidates(flagActor(), {})).toEqual([]);
    expect(buildSustainCandidates(source(entry()).actor, { isAffectedEnemy: () => false })).toEqual([]);
    expect(buildSustainCandidates(source(entry({ roundsSustained: 6 })).actor, {})).toEqual([]);
    expect(buildSustainCandidates(source(entry()).actor, { actionsRemaining: 0 })).toEqual([]);
  });
  it('an uncapped ability (Haunting Melody) is never capped', () => {
    expect(buildSustainCandidates(source(entry({ maxRounds: null, roundsSustained: 99 })).actor, {})).toHaveLength(1);
  });
});

const depsFor = (over = {}) => ({
  combat: {},
  targetOf: (id) => ({ id, name: `T-${id}` }),
  isAlive: () => true,
  inArea: () => true,
  hasEffect: () => true,
  refreshTarget: vi.fn(async () => 'ok'),
  nextUntil: () => ({ round: 3, turn: 1 }),
  whisper: vi.fn(async () => {}),
  ...over,
});

describe('executeSustain (#1102)', () => {
  it('refreshes every live target without a roll, moves the expiry and counts the round', async () => {
    const s = source(entry());
    const deps = depsFor();
    const r = await executeSustain(s, { abilitySlug: 'soul-scream' }, deps);
    expect(r).toMatchObject({ performed: true, refreshed: 2, dropped: [] });
    expect(deps.refreshTarget).toHaveBeenCalledTimes(2);
    const next = readSustaining(s.actor)['soul-scream'];
    expect(next.roundsSustained).toBe(1);
    expect(next.until).toEqual({ round: 3, turn: 1 });
  });
  it('drops a target that died, left the area or lost the effect; the others go on', async () => {
    const s = source(entry({ targets: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }));
    const deps = depsFor({ isAlive: (t) => t.id !== 'a', inArea: (t) => t.id !== 'b' });
    const r = await executeSustain(s, { abilitySlug: 'soul-scream' }, deps);
    expect(r.dropped.sort()).toEqual(['a', 'b']);
    expect(readSustaining(s.actor)['soul-scream'].targets.map((t) => t.id)).toEqual(['c']);
  });
  it('one failing refresh is logged and reported, the rest still refresh', async () => {
    const s = source(entry());
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refresh = vi.fn(async (t) => { if (t.id === 'a') throw new Error('nope'); });
    const deps = depsFor({ refreshTarget: refresh });
    const r = await executeSustain(s, { abilitySlug: 'soul-scream' }, deps);
    err.mockRestore();
    expect(r.performed).toBe(true);
    expect(r.refreshed).toBe(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(deps.whisper).toHaveBeenCalled();
  });
  it('keeps sourceMoved as is and no longer refreshes a position snapshot (#1626)', async () => {
    const moved = source(entry({ sourceMoved: true, sourcePos: { x: 1, y: 1 } }));
    await executeSustain(moved, { abilitySlug: 'soul-scream' }, depsFor({ sourcePos: () => ({ x: 9, y: 9 }) }));
    expect(readSustaining(moved.actor)['soul-scream']).toMatchObject({ sourceMoved: true });
    expect(readSustaining(moved.actor)['soul-scream'].sourcePos).toEqual({ x: 1, y: 1 }); // never refreshed
    const still = source(entry({ sourceMoved: false }));
    await executeSustain(still, { abilitySlug: 'soul-scream' }, depsFor());
    expect(readSustaining(still.actor)['soul-scream'].sourceMoved).toBe(false);
  });
  it('clears the record when nothing is left to sustain', async () => {
    const s = source(entry());
    await executeSustain(s, { abilitySlug: 'soul-scream' }, depsFor({ isAlive: () => false }));
    expect(readSustaining(s.actor)).toEqual({});
  });
  it('at the cap the use is refused (and the entry is no longer offered)', async () => {
    const s = source(entry({ roundsSustained: 6 }));
    expect(await executeSustain(s, { abilitySlug: 'soul-scream' }, depsFor())).toEqual({ performed: false });
    const last = source(entry({ roundsSustained: 5 }));
    const r = await executeSustain(last, { abilitySlug: 'soul-scream' }, depsFor());
    expect(r.text).toContain('last allowed round');
    expect(buildSustainCandidates(last.actor, {})).toEqual([]);
  });
  it('a missing record does nothing', async () => {
    expect(await executeSustain({ actor: flagActor() }, { abilitySlug: 'x' }, depsFor())).toEqual({ performed: false });
  });
});

describe('lapseReason (#1102)', () => {
  const e = entry();
  it('lapses once the source\'s next turn end has passed without a Sustain', () => {
    expect(lapseReason(e, { sourceAlive: true, now: { round: 2, turn: 0 } })).toBeNull();
    expect(lapseReason(e, { sourceAlive: true, now: { round: 2, turn: 1 } })).toBe('expired');
    expect(lapseReason(e, { sourceAlive: true, now: { round: 3, turn: 0 } })).toBe('expired');
  });
  it('a dead or gone source ends the effects at once', () => {
    expect(lapseReason(e, { sourceAlive: false, now: { round: 1, turn: 0 } })).toBe('sourceLost');
  });
  it('a record with no turn clock (Mark Target) never lapses on it', () => {
    expect(lapseReason(entry({ until: null }), { sourceAlive: false, now: { round: 99, turn: 0 } })).toBeNull();
  });
});
