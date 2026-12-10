// tests/dungeon-combat-flag-merge.test.mjs
import { describe, it, expect } from "vitest";
import { refreshDisplayCondition, setAgentTurnState, getAgentTurnState } from "../scripts/dungeon-combat.mjs";

// #1385 audit follow-up: Foundry's setFlag MERGES plain objects, so a map key
// that a later write omits stays stored. This mock applies the same merge
// (and `-=key` deletion markers) so the writers are tested against it.

function merge(stored, incoming) {
  const out = { ...(stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}) };
  for (const [k, v] of Object.entries(incoming)) {
    if (k.startsWith("-=")) delete out[k.slice(2)];
    else if (v && typeof v === "object" && !Array.isArray(v)) out[k] = merge(out[k], v);
    else out[k] = v;
  }
  return out;
}
function makeCombat() {
  const flags = {};
  return {
    round: 1,
    turn: 0,
    combatants: [],
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value && typeof value === "object" && !Array.isArray(value) ? merge(flags[key], value) : value;
    },
    unsetFlag: async (_m, key) => { delete flags[key]; },
  };
}

describe("appliedConditions writes survive the flag merge", () => {
  it("a removed display condition leaves no stale record, so it can be applied again", async () => {
    const combat = makeCombat();
    const sneaker = { id: "s1", actor: { id: "a1" } };
    const conditions = new Set();
    const deps = {
      hasCondition: (_actor, slug) => conditions.has(slug),
      setCondition: async (_actor, slug, on) => { if (on) conditions.add(slug); else conditions.delete(slug); },
    };
    const hidden = { s1: { h1: "undetected" } };
    const seen = { s1: { h1: "observed" } };
    await refreshDisplayCondition(combat, sneaker, hidden, deps);
    expect(conditions.has("undetected")).toBe(true);
    await refreshDisplayCondition(combat, sneaker, seen, deps);
    expect(conditions.has("undetected")).toBe(false);
    expect(combat.getFlag("pf2e-dungeon-crawl", "appliedConditions")).toEqual({});
    await refreshDisplayCondition(combat, sneaker, hidden, deps);
    expect(conditions.has("undetected")).toBe(true);
  });
});

describe("agentTurnState writes survive the flag merge", () => {
  it("a new turn's usedOnTargets does not inherit the previous turn's entries", async () => {
    const combat = makeCombat();
    const turn = (usedOnTargets) => ({ actionsRemaining: 3, mapIncrement: 0, usedOnTargets });
    await setAgentTurnState(combat, "npc", turn({ "Focus Beauty": ["t1", "t2"] }));
    combat.turn = 1;
    combat.round = 2;
    await setAgentTurnState(combat, "npc", turn({}));
    expect(getAgentTurnState(combat, "npc").usedOnTargets).toEqual({});
  });
});
