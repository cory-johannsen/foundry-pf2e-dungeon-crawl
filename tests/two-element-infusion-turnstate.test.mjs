// #2169: pendingInfusion on the per-turn agent state (the pendingSpellshape pattern): set by the free action, dropped by the next
// action that is not the combined blast. Stored shape = the agentTurnState combat flag (module data); the field is new, so a stored
// state without it must read null.
import { describe, it, expect, beforeEach } from "vitest";
import { initAgentTurnState, applyCandidateToTurnState } from "../scripts/agent-candidates.mjs";
import { getAgentTurnState, setAgentTurnState } from "../scripts/dungeon-combat.mjs";
import { pendingInfusionRecord, TWO_ELEMENT_INFUSION_SLUG } from "../scripts/two-element-infusion.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

const infusion = { type: "feat", kind: "twoElementInfusion", cost: 0, slug: TWO_ELEMENT_INFUSION_SLUG };
const RECORD = { slug: "two-element-infusion", setAtAction: 1 };

beforeEach(() => installGlobals());

describe("pendingInfusionRecord", () => {
  it("records the slug and the 1-based ordinal of the action that set it", () => {
    expect(pendingInfusionRecord(infusion, { actionsRemaining: 3 })).toEqual({ slug: "two-element-infusion", setAtAction: 1 });
    expect(pendingInfusionRecord(infusion, { actionsRemaining: 1 })).toEqual({ slug: "two-element-infusion", setAtAction: 3 });
  });
});

describe("the pure transition", () => {
  it("a fresh turn state has no pending infusion", () => expect(initAgentTurnState().pendingInfusion).toBeNull());
  it("the free action sets the record and spends no action and no MAP", () => {
    const ts = { ...initAgentTurnState(), actionsRemaining: 2, mapIncrement: 1 };
    const next = applyCandidateToTurnState(ts, infusion);
    expect(next.pendingInfusion).toEqual({ slug: "two-element-infusion", setAtAction: 2 });
    expect(next.actionsRemaining).toBe(2);
    expect(next.mapIncrement).toBe(1);
  });
  it.each([
    ["a Stride", { type: "stride", cost: 1 }],
    ["a Strike", { type: "strike", cost: 1 }],
    ["a spell cast", { type: "cast", cost: 2 }],
    ["another feat", { type: "feat", kind: "clearAsAir", cost: 2 }],
    ["end turn", { type: "endTurn", cost: 0 }],
  ])("%s drops an unused record and gains nothing", (_n, candidate) => {
    const next = applyCandidateToTurnState({ ...initAgentTurnState(), pendingInfusion: RECORD }, candidate);
    expect(next.pendingInfusion).toBeNull();
  });
  it("the combined blast consumes the record (and counts its attack toward MAP)", () => {
    const next = applyCandidateToTurnState({ ...initAgentTurnState(), actionsRemaining: 2, pendingInfusion: RECORD }, { type: "feat", kind: "twoElementBlast", cost: 1, attacks: 1 });
    expect(next.pendingInfusion).toBeNull();
    expect(next.actionsRemaining).toBe(1);
    expect(next.mapIncrement).toBe(1);
  });
  it("pendingSpellshape behaviour is unchanged", () => {
    const rec = { slug: "r", modification: { kind: "extendRange" }, setAtAction: 1 };
    expect(applyCandidateToTurnState({ ...initAgentTurnState(), pendingSpellshape: rec }, { type: "stride", cost: 1 }).pendingSpellshape).toBeNull();
    expect(applyCandidateToTurnState({ ...initAgentTurnState(), pendingSpellshape: rec }, { type: "endTurn", cost: 0 }).pendingSpellshape).toBeNull();
    expect(applyCandidateToTurnState({ ...initAgentTurnState(), pendingSpellshape: rec }, infusion).pendingSpellshape).toBeNull();
  });
});

describe("the stored state", () => {
  const setup = () => makeCombat(makeCombatant({ id: "caster", gx: 0, gy: 0, disposition: -1, type: "character" }), [], { picks: null });
  it("a state stored before the field existed reads null", () => {
    const combat = setup();
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentTurnState")).not.toHaveProperty("pendingInfusion");
    expect(getAgentTurnState(combat, "caster").pendingInfusion).toBeNull();
  });
  it("set then get round-trips the record", async () => {
    const combat = setup();
    await setAgentTurnState(combat, "caster", { ...initAgentTurnState(), actionsRemaining: 2, pendingInfusion: RECORD });
    expect(turnState(combat).pendingInfusion).toEqual(RECORD);
    expect(getAgentTurnState(combat, "caster").pendingInfusion).toEqual(RECORD);
  });
  it("defaults to null when absent on write, and belongs to one turn", async () => {
    const combat = setup();
    await setAgentTurnState(combat, "caster", { actionsRemaining: 2, mapIncrement: 0 });
    expect(turnState(combat).pendingInfusion).toBeNull();
    await setAgentTurnState(combat, "caster", { ...initAgentTurnState(), pendingInfusion: RECORD });
    combat.turn = 1;
    expect(getAgentTurnState(combat, "caster").pendingInfusion).toBeNull();
  });
});
