// tests/dungeon-combat-restricted-quickened-seed.test.mjs
import { describe, it, expect } from 'vitest';
import { seedRestrictedExtraActions, getAgentTurnState } from '../scripts/dungeon-combat.mjs';
import { initAgentTurnState, buildCandidateList } from '../scripts/agent-candidates.mjs';

// #1772: Bellowing Command's module-side restricted Quickened.
const MODULE_ID = 'pf2e-dungeon-crawl';
const effect = (round, restrictTo = ['step', 'stride']) => ({ slug: 'q', flags: { [MODULE_ID]: { restrictedQuickened: { restrictTo, round } } } });

function combatWith({ effects = [], round = 3, turn = 2, stored = null } = {}) {
  const flags = stored ? { agentTurnState: stored } : {};
  const combatant = { id: 'ogre', actor: { itemTypes: { effect: effects } } };
  return {
    round,
    turn,
    combatants: [combatant],
    getFlag: (_m, key) => flags[key],
  };
}

describe('seedRestrictedExtraActions (#1772)', () => {
  it('seeds one extra action for an effect of the current round', () => {
    const combat = combatWith({ effects: [effect(3)] });
    const state = seedRestrictedExtraActions(combat, 'ogre', initAgentTurnState());
    expect(state.extraActions).toEqual([{ count: 1, restrictTo: ['step', 'stride'], expiresAt: { round: 3, turn: 2 } }]);
  });
  it('ignores an effect for another round or without the flag', () => {
    const combat = combatWith({ effects: [effect(4), { slug: 'plain' }] });
    expect(seedRestrictedExtraActions(combat, 'ogre', initAgentTurnState()).extraActions).toEqual([]);
  });
  it('does not mutate the passed state', () => {
    const combat = combatWith({ effects: [effect(3)] });
    const base = initAgentTurnState();
    seedRestrictedExtraActions(combat, 'ogre', base);
    expect(base.extraActions).toEqual([]);
  });
  it('getAgentTurnState seeds a fresh state, not the next round, and not a stored one', () => {
    const fresh = getAgentTurnState(combatWith({ effects: [effect(3)] }), 'ogre');
    expect(fresh.extraActions).toHaveLength(1);
    expect(getAgentTurnState(combatWith({ effects: [effect(3)], round: 4 }), 'ogre').extraActions).toEqual([]);
    const stored = { combatantId: 'ogre', round: 3, turn: 2, actionsRemaining: 1, mapIncrement: 0, extraActions: [] };
    expect(getAgentTurnState(combatWith({ effects: [effect(3)], stored }), 'ogre').extraActions).toEqual([]);
  });
  it('with the seeded state and no actions left, Stride and end turn are offered', () => {
    const state = { ...seedRestrictedExtraActions(combatWith({ effects: [effect(3)] }), 'ogre', initAgentTurnState()), actionsRemaining: 0 };
    state.extraActions = state.extraActions.map((e) => ({ ...e, expiresAt: { round: 3, turn: 0 } }));
    const opponents = [{ id: 'h', name: 'Hero', distanceSquares: 6 }];
    const list = buildCandidateList({ opponents, readyActions: [], turnState: state });
    expect(list.map((c) => c.type).sort()).toEqual(['endTurn', 'stride']);
  });
});

// #1967: Chaotic Spawning's recurring form: the flag carries no `round`, it seeds on every turn while the effect
// exists (the pack's 1-minute effect), restricted to named abilities. Live shape: the flag sits at
// effect.flags["pf2e-dungeon-crawl"].restrictedQuickened on an effect Item in the actor's itemTypes.effect Array.
describe('seedRestrictedExtraActions: recurring and named (#1967)', () => {
  const recurring = (names = ['Ravenous Bites']) => ({ slug: 'effect-chaotic-spawning', flags: { [MODULE_ID]: { restrictedQuickened: { restrictTo: [], restrictToActions: names, recurring: true } } } });
  it('seeds one named extra action in every round while the effect exists', () => {
    for (const round of [3, 4, 9]) {
      const state = seedRestrictedExtraActions(combatWith({ effects: [recurring()], round }), 'ogre', initAgentTurnState());
      expect(state.extraActions).toEqual([{ count: 1, restrictTo: [], restrictToActions: ['Ravenous Bites'], expiresAt: { round, turn: 2 } }]);
    }
  });
  it('seeds nothing once the effect is gone or for a swarm without it', () => {
    expect(seedRestrictedExtraActions(combatWith({ effects: [] }), 'ogre', initAgentTurnState()).extraActions).toEqual([]);
    expect(seedRestrictedExtraActions(combatWith({ effects: [{ slug: 'plain' }] }), 'ogre', initAgentTurnState()).extraActions).toEqual([]);
  });
  it('#2960: two recurring effects seed ONE merged entry (one extra action, a permit per source); a recurring flag beside a one-shot for this round merges too', () => {
    const two = seedRestrictedExtraActions(combatWith({ effects: [recurring(), recurring(['Claw'])] }), 'ogre', initAgentTurnState()).extraActions;
    expect(two).toHaveLength(1);
    expect(two[0].permits).toHaveLength(2);
    const mixed = seedRestrictedExtraActions(combatWith({ effects: [recurring(), effect(3)] }), 'ogre', initAgentTurnState());
    expect(mixed.extraActions).toHaveLength(1);
    expect(mixed.extraActions[0].permits.map((p) => p.restrictTo)).toEqual([[], ['step', 'stride']]);
  });
  it('a one-shot flag still seeds only in its own round, and a recurring flag with recurring false is one-shot', () => {
    expect(seedRestrictedExtraActions(combatWith({ effects: [effect(4)] }), 'ogre', initAgentTurnState()).extraActions).toEqual([]);
    const off = { slug: 'x', flags: { [MODULE_ID]: { restrictedQuickened: { restrictTo: ['stride'], round: 4, recurring: false } } } };
    expect(seedRestrictedExtraActions(combatWith({ effects: [off] }), 'ogre', initAgentTurnState()).extraActions).toEqual([]);
  });
  it('getAgentTurnState seeds a fresh turn of a later round, and not a stored one', () => {
    expect(getAgentTurnState(combatWith({ effects: [recurring()], round: 5 }), 'ogre').extraActions).toHaveLength(1);
    const stored = { combatantId: 'ogre', round: 5, turn: 2, actionsRemaining: 1, mapIncrement: 0, extraActions: [] };
    expect(getAgentTurnState(combatWith({ effects: [recurring()], round: 5, stored }), 'ogre').extraActions).toEqual([]);
  });
});
