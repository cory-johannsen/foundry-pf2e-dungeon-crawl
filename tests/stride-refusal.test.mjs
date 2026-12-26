import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  STRIDE_REFUSALS, MAX_REFUSED_STRIDES, isStrideRefusal, recordRefusedStride, withoutRefusedStrides,
} from "../scripts/stride-refusal.mjs";
import { STRIDE_RESULT_STRINGS } from "../scripts/hazard-action-trigger.mjs";

const NINE = ["no-speed", "already-there", "no-route", "blocked", "no-closer", "carry-blocked", "no-clear-square", "blocked-by-forbidden-zone", "blocked-by-terrain"];
const approach = (id) => ({ id: `stride:approach:${id}`, type: "stride", posture: "approach", targetId: id, cost: 1 });
const retreat = (id) => ({ id: `stride:retreat:${id}`, type: "stride", posture: "retreat", targetId: id, cost: 1 });
const reposition = { id: "stride:reposition", type: "stride", posture: "reposition", targetId: null, cost: 1 };
// the live turn state getAgentTurnState returns: no refusedStrides until one is recorded
const liveState = (extra = {}) => ({ actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null, extraActions: [], excludedCandidates: [], usedOnTargets: {}, ...extra });

describe("STRIDE_REFUSALS", () => {
  it("is exactly the nine refusals, frozen", () => {
    expect([...STRIDE_REFUSALS].sort()).toEqual([...NINE].sort());
    expect(Object.isFrozen(STRIDE_REFUSALS)).toBe(true);
  });
  it("equals STRIDE_RESULT_STRINGS minus moved and disrupted", () => {
    expect([...STRIDE_REFUSALS].sort()).toEqual(STRIDE_RESULT_STRINGS.filter((s) => s !== "moved" && s !== "disrupted").sort());
  });
  it("the leaf imports nothing", () => {
    expect(readFileSync(new URL("../scripts/stride-refusal.mjs", import.meta.url), "utf8")).not.toMatch(/^\s*import\s/m);
  });
});

describe("isStrideRefusal", () => {
  it.each(NINE)("%s (a bare string) is a refusal", (s) => expect(isStrideRefusal(s)).toBe(true));
  it.each(["moved", "disrupted"])("%s is not", (s) => expect(isStrideRefusal(s)).toBe(false));
  it("objects, arrays, numbers, null, undefined and unknown strings are not", () => {
    for (const v of [{ performed: false }, { skipped: "x" }, { status: "no-route" }, ["no-route"], 1, null, undefined, "", "elsewhere"]) expect(isStrideRefusal(v)).toBe(false);
  });
});

describe("recordRefusedStride", () => {
  it("appends the pair once and does not mutate", () => {
    const ts = liveState();
    const a = recordRefusedStride(ts, approach("c1"));
    expect(a.refusedStrides).toEqual([{ posture: "approach", targetId: "c1" }]);
    expect(ts.refusedStrides).toBeUndefined();
    const b = recordRefusedStride(a, approach("c1"));
    expect(b.refusedStrides).toHaveLength(1);
    const c = recordRefusedStride(b, retreat("c1"));
    expect(c.refusedStrides).toHaveLength(2);
    expect(a.refusedStrides).toHaveLength(1);
  });
  it("records a reposition with a null target", () => {
    expect(recordRefusedStride(liveState(), reposition).refusedStrides).toEqual([{ posture: "reposition", targetId: null }]);
  });
  it("keeps every other turn state field", () => {
    expect(recordRefusedStride(liveState({ mapIncrement: 2 }), approach("c1"))).toMatchObject({ actionsRemaining: 3, mapIncrement: 2 });
  });
});

describe("withoutRefusedStrides", () => {
  const all = [approach("c1"), approach("c2"), retreat("c1"), reposition, { id: "strike:claw:c1", type: "strike", targetId: "c1", cost: 1 }, { id: "endTurn", type: "endTurn", cost: 0 }];
  it("removes only the matching (posture, target)", () => {
    const ts = recordRefusedStride(liveState(), approach("c1"));
    expect(withoutRefusedStrides(all, ts).map((c) => c.id)).toEqual(["stride:approach:c2", "stride:retreat:c1", "stride:reposition", "strike:claw:c1", "endTurn"]);
  });
  it("matches reposition by posture", () => {
    const ts = recordRefusedStride(liveState(), reposition);
    expect(withoutRefusedStrides(all, ts).some((c) => c.posture === "reposition")).toBe(false);
    expect(withoutRefusedStrides(all, ts)).toHaveLength(all.length - 1);
  });
  it("keeps the fly postures (they refuse through a different path)", () => {
    const fly = [{ id: "fly:takeoff", type: "stride", posture: "takeoff", targetId: null, cost: 1 }, { id: "fly:hover", type: "stride", posture: "hover", targetId: null, cost: 1 }, { id: "fly:land", type: "stride", posture: "land", targetId: null, cost: 1 }, { id: "fly:land-mount", type: "stride", posture: "landMount", targetId: null, cost: 1 }];
    let ts = liveState();
    for (let i = 0; i < MAX_REFUSED_STRIDES; i++) ts = recordRefusedStride(ts, approach(`c${i}`));
    expect(withoutRefusedStrides([...fly, approach("c9")], ts)).toEqual(fly);
  });
  it("with 8 recorded pairs every walking Stride goes, everything else stays", () => {
    let ts = liveState();
    for (let i = 0; i < MAX_REFUSED_STRIDES; i++) ts = recordRefusedStride(ts, approach(`c${i}`));
    expect(ts.refusedStrides).toHaveLength(8);
    expect(withoutRefusedStrides(all, ts).map((c) => c.id)).toEqual(["strike:claw:c1", "endTurn"]);
  });
  it("a missing or empty refusedStrides changes nothing (same array)", () => {
    expect(withoutRefusedStrides(all, liveState())).toBe(all);
    expect(withoutRefusedStrides(all, liveState({ refusedStrides: [] }))).toBe(all);
    expect(withoutRefusedStrides(all, null)).toBe(all);
    expect(withoutRefusedStrides(all, undefined)).toBe(all);
  });
  it("does not mutate its input", () => {
    const copy = JSON.parse(JSON.stringify(all));
    withoutRefusedStrides(all, recordRefusedStride(liveState(), approach("c1")));
    expect(all).toEqual(copy);
  });
});
