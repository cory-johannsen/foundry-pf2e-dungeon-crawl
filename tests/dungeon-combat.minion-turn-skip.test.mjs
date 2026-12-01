import { describe, it, expect, vi, beforeEach } from "vitest";
import { autoPlayCombatantTurnIfDue, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";

function minionCombatant() {
  const flags = { agentControlled: true, minionOf: "cb1" };
  return {
    id: "cb2",
    isDefeated: false,
    actor: { id: "a2" },
    getFlag: (_ns, k) => flags[k],
  };
}

function makeCombat(combatant, nextTurn = vi.fn()) {
  return {
    id: "c1",
    combatant,
    nextTurn,
    scene: { id: "s1" },
    combatants: [],
    getFlag: (_ns, k) => (k === "encounterId" ? "e1" : undefined),
  };
}

describe("minion turn-skip (#983)", () => {
  beforeEach(() => {
    globalThis.game = {
      user: { isGM: true },
      paused: false,
      combats: new Map(),
      actors: { party: { members: [] } },
    };
  });

  it("autoPlayCombatantTurnIfDue advances past a minion combatant without running the agent loop or the heuristic", async () => {
    const nextTurn = vi.fn();
    const combat = makeCombat(minionCombatant(), nextTurn);
    await autoPlayCombatantTurnIfDue(combat);
    expect(nextTurn).toHaveBeenCalledTimes(1);
  });

  it("getPendingAgentTurn returns null for a minion combatant even though agentControlled is true", async () => {
    const combat = makeCombat(minionCombatant());
    expect(await getPendingAgentTurn(combat)).toBeNull();
  });
});
