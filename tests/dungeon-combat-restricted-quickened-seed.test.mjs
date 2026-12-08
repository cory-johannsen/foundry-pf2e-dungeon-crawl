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
