// tests/reposition-bonus-strides.test.mjs
import { describe, it, expect } from "vitest";
import { isBonusStridePlan, bonusStridePostures, planBonusStrideReposition } from "../scripts/reposition-bonus-strides.mjs";

// #2159: the pure decisions of the bonus Stride-and-Strike reposition. Plans carry the shape the real parser emits
// (npc-move-parse.mjs: plan.strike { limbs, timing }, plan.strikeDamageBonus { amount, type } | null).
const bonusPlan = (timing = "end") => ({ strike: { limbs: ["claw"], timing }, strikeDamageBonus: { amount: 4, type: "circumstance" } });
const plainPlan = () => ({ strike: { limbs: [], timing: "end" }, strikeDamageBonus: null });
const budget = { squares: 6, mode: "land", feet: 30 };
const start = { gx: 3, gy: 3 };

describe("isBonusStridePlan", () => {
  it("is true only for plan.strike with a bonus", () => {
    expect(isBonusStridePlan(bonusPlan())).toBe(true);
    expect(isBonusStridePlan(plainPlan())).toBe(false);
    expect(isBonusStridePlan({ strike: null, strikeDamageBonus: { amount: 4, type: "circumstance" } })).toBe(false);
    expect(isBonusStridePlan(null)).toBe(false);
  });
});

describe("bonusStridePostures", () => {
  it("adds reposition after the existing postures for a bonus plan only", () => {
    expect(bonusStridePostures(bonusPlan("end"))).toEqual(["approach", "reposition"]);
    expect(bonusStridePostures(bonusPlan("any"))).toEqual(["approach", "hitAndRun", "reposition"]);
    expect(bonusStridePostures(plainPlan())).toEqual(["approach"]);
    expect(bonusStridePostures({ strike: { limbs: [], timing: "any" }, strikeDamageBonus: null })).toEqual(["approach", "hitAndRun"]);
  });
});

describe("planBonusStrideReposition", () => {
  const action = { slug: "claw" };
  const walkOk = (steps) => () => ({ status: "ok", waypoint: { steps } });
  it("not adjacent at the start: not-in-reach, no walk attempted", () => {
    let walked = false;
    const r = planBonusStrideReposition({ budget, start, atStart: null, walk: () => { walked = true; return { status: "ok", waypoint: { steps: [{ gx: 4, gy: 3 }] } }; }, strikeAt: () => action });
    expect(r).toEqual({ ok: false, reason: "not-in-reach" });
    expect(walked).toBe(false);
  });
  it("a walk of 1+ steps ending in reach: the strike-kind result", () => {
    const steps = [{ gx: 3, gy: 4 }];
    const r = planBonusStrideReposition({ budget, start, atStart: action, walk: walkOk(steps), strikeAt: () => action });
    expect(r).toEqual({ ok: true, kind: "strike", budget, start, steps, action, retreatSquares: 0, reposition: true });
  });
  it("no route: the walk's status", () => {
    expect(planBonusStrideReposition({ budget, start, atStart: action, walk: () => ({ status: "no-route" }), strikeAt: () => action })).toEqual({ ok: false, reason: "no-route" });
  });
  it("an empty walk (no real Stride) is refused", () => {
    expect(planBonusStrideReposition({ budget, start, atStart: action, walk: walkOk([]), strikeAt: () => action }).ok).toBe(false);
  });
  it("an end cell the Strike cannot reach from is refused", () => {
    expect(planBonusStrideReposition({ budget, start, atStart: action, walk: walkOk([{ gx: 3, gy: 4 }]), strikeAt: () => null })).toEqual({ ok: false, reason: "out-of-reach" });
  });
});
