// #1120: `pendingSpellshape` in the per-turn agent state, at the three
// enumeration points (initAgentTurnState, getAgentTurnState, setAgentTurnState),
// with the #1188 fields (excludedCandidates, pendingConfirm) undisturbed.
import { describe, it, expect, beforeEach } from "vitest";
import { initAgentTurnState, applyCandidateToTurnState, MAX_ACTIONS_PER_TURN } from "../scripts/agent-candidates.mjs";
import { getAgentTurnState, setAgentTurnState } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const RECORD = { slug: "test-reach", modification: { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } }, setAtAction: 1 };

function setup() {
  const a = makeCombatant({ id: "caster", gx: 0, gy: 0, disposition: -1, type: "character" });
  const combat = makeCombat(a, [], { picks: null });
  return { a, combat };
}
beforeEach(() => installGlobals());

describe("pendingSpellshape turn state (#1120)", () => {
  it("point 1: initAgentTurnState starts with no pending spellshape and every other field as before", () => {
    expect(initAgentTurnState()).toEqual({
      actionsRemaining: MAX_ACTIONS_PER_TURN, mapIncrement: 0, maneuverPicks: null, flourishUsed: false, stanceUsed: false, finisherUsed: false, lastAction: null, extraActions: [], commanded: [], divineSlotCastThisTurn: false, excludedCandidates: [], pendingConfirm: null,
      pendingSpellshape: null,
      pendingInfusion: null, // #2169
      usedOnTargets: {},
      attackActionUsed: false, // #1686
    });
  });

  it("point 2: getAgentTurnState reads the stored record, and null for state stored before this field existed", () => {
    const { combat } = setup();
    // the fixture's stored state predates the field
    expect(combat.getFlag(MODULE_ID, "agentTurnState")).not.toHaveProperty("pendingSpellshape");
    expect(getAgentTurnState(combat, "caster").pendingSpellshape).toBeNull();
    combat.getFlag(MODULE_ID, "agentTurnState").pendingSpellshape = RECORD;
    expect(getAgentTurnState(combat, "caster").pendingSpellshape).toEqual(RECORD);
    // another combatant (no stored state for them) gets the fresh default
    expect(getAgentTurnState(combat, "someone-else").pendingSpellshape).toBeNull();
  });

  it("point 3: setAgentTurnState persists the record and defaults it to null when absent", async () => {
    const { combat } = setup();
    await setAgentTurnState(combat, "caster", { actionsRemaining: 2, mapIncrement: 0 });
    expect(turnState(combat).pendingSpellshape).toBeNull();
    await setAgentTurnState(combat, "caster", { actionsRemaining: 2, mapIncrement: 0, pendingSpellshape: RECORD });
    expect(turnState(combat)).toMatchObject({ pendingSpellshape: RECORD, counter: 3 });
  });

  it("round trip: the record survives set -> get with every other field (incl. the #1188 ones) unchanged", async () => {
    const { combat } = setup();
    const full = {
      ...initAgentTurnState(), actionsRemaining: 1, mapIncrement: 2, flourishUsed: true, commanded: ["x"],
      excludedCandidates: [{ abilitySlug: "a", targetId: "t" }], pendingConfirm: "k", pendingSpellshape: RECORD,
    };
    await setAgentTurnState(combat, "caster", full);
    expect(getAgentTurnState(combat, "caster")).toEqual({ ...full, extraActions: [], extraGranted: false }); // #3972: the stored flag adds extraGranted
    // and the persisted flag has exactly the previous keys plus the new one
    const { combatantId, round, turn, counter, ...rest } = turnState(combat);
    expect(Object.keys(rest).sort()).toEqual([...Object.keys(initAgentTurnState()), "extraGranted"].sort()); // #3972
    expect({ combatantId, round, turn }).toEqual({ combatantId: "caster", round: 1, turn: 0 });
  });

  it("the record belongs to one turn: a stored record from another turn reads as the fresh default", async () => {
    const { combat } = setup();
    await setAgentTurnState(combat, "caster", { ...initAgentTurnState(), pendingSpellshape: RECORD });
    expect(getAgentTurnState(combat, "caster").pendingSpellshape).toEqual(RECORD);
    combat.turn = 1; // the turn moved on: the unused spellshape is gone with the old turn's state
    expect(getAgentTurnState(combat, "caster").pendingSpellshape).toBeNull();
  });

  it("ending the turn or taking any other action clears an unused record in the pure transition", () => {
    const ts = { ...initAgentTurnState(), pendingSpellshape: RECORD };
    expect(applyCandidateToTurnState(ts, { type: "endTurn", cost: 0 }).pendingSpellshape).toBeNull();
    expect(applyCandidateToTurnState(ts, { type: "stride", cost: 1 }).pendingSpellshape).toBeNull();
  });
});
