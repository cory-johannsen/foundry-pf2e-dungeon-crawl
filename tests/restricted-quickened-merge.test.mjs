// #2960: several restricted Quickened sources are one extra action usable for any single action ANY source allows.
import { describe, it, expect } from "vitest";
import { mergeExtraActionSeeds, permitsCandidate } from "../scripts/restricted-quickened-merge.mjs";
import { seedRestrictedExtraActions } from "../scripts/combat-leaves.mjs";
import { initAgentTurnState, extraActionPermits, applyCandidateToTurnState, liveExtraActions, buildCandidateList } from "../scripts/agent-candidates.mjs";

const MODULE = "pf2e-dungeon-crawl";
// live shape: effect items in actor.itemTypes.effect carrying the module's restrictedQuickened flag
const eff = (restrictedQuickened) => ({ slug: "q", type: "effect", flags: { [MODULE]: { restrictedQuickened } } });
const combatWith = (effects, { round = 3, turn = 2 } = {}) => ({ round, turn, combatants: [{ id: "npc", actor: { itemTypes: { effect: effects } } }] });
const strike = (name = "Jaws") => ({ cost: 1, type: "npcMove", kind: "strike", name });
const stride = () => ({ cost: 1, type: "stride", name: "Stride" });
const demoralize = () => ({ cost: 1, type: "demoralize", name: "Demoralize" });
const A = { restrictTo: ["strike"], recurring: true };
const B = { restrictTo: ["stride"], recurring: true };

describe("mergeExtraActionSeeds", () => {
  const at = { round: 3, turn: 2 };
  it("none is [], one is returned unchanged (no permits)", () => {
    expect(mergeExtraActionSeeds([])).toEqual([]);
    expect(mergeExtraActionSeeds(undefined)).toEqual([]);
    const one = { count: 1, restrictTo: ["strike"], expiresAt: at };
    expect(mergeExtraActionSeeds([one])).toEqual([one]);
    expect(mergeExtraActionSeeds([one])[0]).not.toHaveProperty("permits");
  });
  it("two or more become one entry with a per-source permits list (names kept per source)", () => {
    const m = mergeExtraActionSeeds([
      { count: 1, restrictTo: ["strike"], restrictToActions: ["Ravenous Bites"], expiresAt: at },
      { count: 1, restrictTo: ["stride"], expiresAt: at },
    ]);
    expect(m).toEqual([{ count: 1, permits: [{ restrictTo: ["strike"], restrictToActions: ["Ravenous Bites"] }, { restrictTo: ["stride"] }], expiresAt: at }]);
  });
});

describe("permitsCandidate", () => {
  it("is the AND of the source's names and kinds; no fields admits anything", () => {
    expect(permitsCandidate({ restrictTo: ["strike"] }, strike())).toBe(true);
    expect(permitsCandidate({ restrictTo: ["strike"] }, stride())).toBe(false);
    expect(permitsCandidate({ restrictTo: ["strike"], restrictToActions: ["Ravenous Bites"] }, strike("Jaws"))).toBe(false);
    expect(permitsCandidate({ restrictToActions: ["Jaws"], restrictTo: [] }, strike("Jaws"))).toBe(true);
    expect(permitsCandidate({}, demoralize())).toBe(true);
    expect(permitsCandidate(null, strike())).toBe(false);
  });
});

describe("seedRestrictedExtraActions with several sources", () => {
  it("two recurring sources seed ONE entry with two permits; a one-shot for another round is ignored", () => {
    const state = seedRestrictedExtraActions(combatWith([eff(A), eff(B), eff({ restrictTo: ["step"], round: 9 })]), "npc", initAgentTurnState());
    expect(state.extraActions).toEqual([{ count: 1, permits: [{ restrictTo: ["strike"] }, { restrictTo: ["stride"] }], expiresAt: { round: 3, turn: 2 } }]);
  });
  it("a single source seeds today's exact entry", () => {
    expect(seedRestrictedExtraActions(combatWith([eff(A)]), "npc", initAgentTurnState()).extraActions).toEqual([{ count: 1, restrictTo: ["strike"], expiresAt: { round: 3, turn: 2 } }]);
  });
  it("a source that ended drops out of the next turn's merge", () => {
    const both = seedRestrictedExtraActions(combatWith([eff(A), eff(B)]), "npc", initAgentTurnState());
    const one = seedRestrictedExtraActions(combatWith([eff(B)], { round: 4 }), "npc", initAgentTurnState());
    expect(both.extraActions[0].permits).toHaveLength(2);
    expect(one.extraActions).toEqual([{ count: 1, restrictTo: ["stride"], expiresAt: { round: 4, turn: 2 } }]);
  });
  it("a merged entry survives a JSON round-trip (the stored turn state)", () => {
    const state = seedRestrictedExtraActions(combatWith([eff(A), eff(B)]), "npc", initAgentTurnState());
    expect(JSON.parse(JSON.stringify(state)).extraActions).toEqual(state.extraActions);
  });
});

describe("the permit check and the spend read a merged entry the same way", () => {
  const merged = () => seedRestrictedExtraActions(combatWith([eff(A), eff(B)]), "npc", { ...initAgentTurnState(), actionsRemaining: 3 });
  it("a Strike (source A only) and a Stride (source B only) are each admitted; a Demoralize is not", () => {
    const [e] = merged().extraActions;
    expect(extraActionPermits(e, strike())).toBe(true);
    expect(extraActionPermits(e, stride())).toBe(true);
    expect(extraActionPermits(e, demoralize())).toBe(false);
  });
  it("one source's names never leak into the other's kind check", () => {
    const [e] = seedRestrictedExtraActions(combatWith([eff({ restrictTo: ["strike"], restrictToActions: ["Ravenous Bites"], recurring: true }), eff(B)]), "npc", initAgentTurnState()).extraActions;
    expect(extraActionPermits(e, strike("Ravenous Bites"))).toBe(true);
    expect(extraActionPermits(e, strike("Jaws"))).toBe(false); // Jaws is a strike (A's kind) but not A's named action; B admits only Stride
    expect(extraActionPermits(e, stride())).toBe(true);
  });
  it("the cost and Fly-posture gates still apply to a merged entry", () => {
    const [e] = merged().extraActions;
    expect(extraActionPermits(e, { ...strike(), cost: 2 })).toBe(false);
    expect(extraActionPermits(e, { ...stride(), posture: "takeoff" })).toBe(false);
  });
  it("either kind spends the ONE extra action, then the second action costs a normal action", () => {
    for (const first of [strike(), stride()]) {
      const s1 = applyCandidateToTurnState(merged(), first);
      expect(s1.actionsRemaining).toBe(3);
      expect(liveExtraActions(s1.extraActions)).toEqual([]);
      const s2 = applyCandidateToTurnState(s1, stride());
      expect(s2.actionsRemaining).toBe(2);
    }
  });
  it("with no normal action left, the offer admits a Stride (source B) and never a non-permitted action from the merged entry", () => {
    const state = { ...merged(), actionsRemaining: 0 };
    const types = buildCandidateList({ opponents: [{ id: "pc", name: "pc", distanceSquares: 6 }], readyActions: [], turnState: state }).map((c) => c.type);
    expect(types).toContain("stride");
    expect(types).toContain("endTurn");
    expect(types).not.toContain("demoralize");
  });
  it("an old stored entry with no permits works exactly as before", () => {
    const old = { count: 1, restrictTo: ["strike"], expiresAt: { round: 3, turn: 2 } };
    expect(extraActionPermits(old, strike())).toBe(true);
    expect(extraActionPermits(old, stride())).toBe(false);
  });
});
