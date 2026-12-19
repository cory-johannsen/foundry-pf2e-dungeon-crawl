import { describe, it, expect, vi } from "vitest";
import { COVER_PICK, pickCoverSegments, coverTokensOf } from "../scripts/troop-cover.mjs";
import { segmentViews } from "../scripts/troop-segments.mjs";
import { troopCombatant, plainCombatant } from "./helpers/troop-fixture.mjs";

// #2530: the pure segment-pair choice behind coverInputFor. COVER_PICK = "leastCover" is the dispatcher-confirmed
// reading of "measure cover using the center of any segment"; "mostCover" is the spec's looser "best cover".
const rank = (table) => (input) => table[`${input.a}${input.t}`];
const inputFor = (a, t) => ({ a, t });

describe("pickCoverSegments", () => {
  it("the default is leastCover", () => { expect(COVER_PICK).toBe("leastCover"); });
  it("3 x 1: picks the attacker segment with the least cover", () => {
    const out = pickCoverSegments(["a1", "a2", "a3"], ["t"], inputFor, rank({ a1t: 2, a2t: 0, a3t: 1 }));
    expect(out).toEqual({ attacker: "a2", target: "t" });
  });
  it("1 x 3: picks the target segment with the least cover", () => {
    expect(pickCoverSegments(["a"], ["t1", "t2", "t3"], inputFor, rank({ at1: 4, at2: 1, at3: 2 }))).toEqual({ attacker: "a", target: "t2" });
  });
  it("2 x 2: picks the pair with the least cover", () => {
    const out = pickCoverSegments(["a1", "a2"], ["t1", "t2"], inputFor, rank({ a1t1: 2, a1t2: 2, a2t1: 1, a2t2: 4 }));
    expect(out).toEqual({ attacker: "a2", target: "t1" });
  });
  it("ties keep the first pair", () => {
    expect(pickCoverSegments(["a1", "a2"], ["t1", "t2"], inputFor, () => 2)).toEqual({ attacker: "a1", target: "t1" });
  });
  it("one by one returns the pair without calling coverOf", () => {
    const coverOf = vi.fn(() => 9);
    expect(pickCoverSegments(["a"], ["t"], inputFor, coverOf)).toEqual({ attacker: "a", target: "t" });
    expect(coverOf).not.toHaveBeenCalled();
  });
  it("mostCover (injected) picks the highest", () => {
    const out = pickCoverSegments(["a1", "a2", "a3"], ["t"], inputFor, rank({ a1t: 2, a2t: 0, a3t: 1 }), "mostCover");
    expect(out).toEqual({ attacker: "a1", target: "t" });
  });
  it("a non-finite rank (no line) is only picked when every pair has none, in either mode", () => {
    const table = rank({ a1t: Infinity, a2t: 2 });
    expect(pickCoverSegments(["a1", "a2"], ["t"], inputFor, table)).toEqual({ attacker: "a2", target: "t" });
    expect(pickCoverSegments(["a1", "a2"], ["t"], inputFor, table, "mostCover")).toEqual({ attacker: "a2", target: "t" });
    expect(pickCoverSegments(["a1", "a2"], ["t"], inputFor, () => Infinity)).toEqual({ attacker: "a1", target: "t" });
  });
  it("a throwing coverOf for a pair counts as no line and never throws", () => {
    const coverOf = (input) => { if (input.a === "a1") throw new Error("boom"); return 1; };
    expect(pickCoverSegments(["a1", "a2"], ["t"], inputFor, coverOf)).toEqual({ attacker: "a2", target: "t" });
  });
  it("an empty side returns null tokens", () => {
    expect(pickCoverSegments([], ["t"], inputFor, () => 0)).toEqual({ attacker: undefined, target: "t" });
  });
});

describe("coverTokensOf", () => {
  it("a whole troop: every segment token; a segment view: just its token; a plain combatant: its token; pseudo: its token", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    expect(coverTokensOf(ant.combatant).map((t) => t.id).sort()).toEqual(ant.tokens.map((t) => t.id).sort());
    const views = segmentViews(ant.combatant);
    expect(coverTokensOf(views[1])).toEqual([ant.tokens[1]]);
    const p = plainCombatant("p", 1, 1);
    expect(coverTokensOf(p)).toEqual([p.token]);
    expect(coverTokensOf({ token: p.token })).toEqual([p.token]);
  });
});
