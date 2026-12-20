import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { turnState, lowerHpOnDamage } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #978: applyAgentDecision writes `lastAction` after every executed candidate.

beforeEach(() => installStrikeGlobals());

describe("lastAction record (#978)", () => {
  it("a Strike records hit/degree from the returned outcome and damageTypes from the weapon's own static data", async () => {
    const fist = strike("fist", { outcomes: ["criticalSuccess"], damageTypes: ["bludgeoning", "fire"] });
    const pc = lowerHpOnDamage(opponent("pc", 2, 1)); // #3058: dealtDamage is the damage really dealt
    const { combat } = setup({ item: ability({ name: "Filler", description: "<p>Flavor.</p>" }), strikes: [fist], opponents: [pc], picks: [] });
    await applyAgentDecision(combat, "npc", "strike:fist:pc", "r");
    expect(turnState(combat).lastAction).toEqual({
      type: "strike",
      index: 0,
      strike: { limb: "fist", targetId: "pc", hit: true, degree: "criticalSuccess", dealtDamage: true, damageTypes: ["bludgeoning", "fire"], anyHit: true, allHit: true },
    });
  });

  it("is overwritten by the next action (a Stride leaves no Strike) and indexes the turn's actions", async () => {
    const fist = strike("fist");
    const pc = opponent("pc", 2, 1);
    const far = opponent("far", 9, 1);
    const { combat } = setup({ item: ability({ name: "Filler", description: "<p>Flavor.</p>" }), strikes: [fist], opponents: [pc, far], picks: [] });
    await applyAgentDecision(combat, "npc", "strike:fist:pc", "r");
    await applyAgentDecision(combat, "npc", "stride:approach:far", "r");
    expect(turnState(combat).lastAction).toEqual({ type: "stride", index: 1, strike: null });
  });

  it("a stored record from another turn is never read: the new turn starts with no last action", async () => {
    const fist = strike("fist");
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item: ability({ name: "Filler", description: "<p>Flavor.</p>" }), strikes: [fist], opponents: [pc], picks: [] });
    await applyAgentDecision(combat, "npc", "strike:fist:pc", "r");
    expect(turnState(combat).lastAction).not.toBeNull();
    combat.round = 2;
    await getPendingAgentTurn(combat);
    // the next decision (round 2) starts from a fresh state: no carried lastAction, so index restarts at 0
    await applyAgentDecision(combat, "npc", "endTurn", "r");
    expect(turnState(combat).lastAction).toEqual({ type: "other", index: 0, strike: null });
  });

  it("a Strike hit is also recorded as the attacker's harm to its target (#992), a miss is not", async () => {
    const hit = strike("fist", { outcomes: ["success"] });
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item: ability({ name: "Filler", description: "<p>Flavor.</p>" }), strikes: [hit], opponents: [pc], picks: [] });
    await applyAgentDecision(combat, "npc", "strike:fist:pc", "r");
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentFeatureState").harmed).toEqual({ npc: ["pc"] });
  });

  it("a missed Strike records no harm (#992)", async () => {
    const miss = strike("fist", { outcomes: ["failure"] });
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item: ability({ name: "Filler", description: "<p>Flavor.</p>" }), strikes: [miss], opponents: [pc], picks: [] });
    await applyAgentDecision(combat, "npc", "strike:fist:pc", "r");
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentFeatureState")).toBeUndefined();
  });
});
