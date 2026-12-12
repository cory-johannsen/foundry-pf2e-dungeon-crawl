import { describe, it, expect } from "vitest";
import { riderDegreeBlock, riderDamageFormula, clumsyValueOf, clumsyToRemove } from "../scripts/npc-carry-rider.mjs";

// #1862: pure helpers for the carry table's dragRider block.
const RIDER = {
  dice: "11d6", type: "bludgeoning", save: "fortitude", dc: 48,
  onFailure: { slug: "clumsy", value: 2 }, onCriticalFailure: { slug: "clumsy", value: 3 },
};

describe("riderDegreeBlock", () => {
  it("a failure applies Clumsy 2 with no duration", () => {
    expect(riderDegreeBlock(RIDER, "failure")).toEqual({ conditions: [{ slug: "clumsy", value: 2, durationSeconds: null }] });
  });
  it("a critical failure applies Clumsy 3", () => {
    expect(riderDegreeBlock(RIDER, "criticalFailure")).toEqual({ conditions: [{ slug: "clumsy", value: 3, durationSeconds: null }] });
  });
  it("a success or critical success applies none", () => {
    expect(riderDegreeBlock(RIDER, "success")).toEqual({ conditions: [] });
    expect(riderDegreeBlock(RIDER, "criticalSuccess")).toEqual({ conditions: [] });
  });
  it("an absent degree condition or outcome applies none", () => {
    expect(riderDegreeBlock({ ...RIDER, onCriticalFailure: undefined }, "criticalFailure")).toEqual({ conditions: [] });
    expect(riderDegreeBlock(RIDER, undefined)).toEqual({ conditions: [] });
    expect(riderDegreeBlock(null, "failure")).toEqual({ conditions: [] });
  });
});

describe("riderDamageFormula", () => {
  it("is the dice string", () => expect(riderDamageFormula(RIDER)).toBe("11d6"));
});

describe("clumsyValueOf", () => {
  it("reads getCondition, else the conditions list, else 0", () => {
    expect(clumsyValueOf({ getCondition: () => ({ value: 2 }) })).toBe(2);
    expect(clumsyValueOf({ conditions: [{ slug: "clumsy", value: 3 }] })).toBe(3);
    expect(clumsyValueOf({ conditions: [{ slug: "grabbed" }] })).toBe(0);
    expect(clumsyValueOf(null)).toBe(0);
  });
});

describe("clumsyToRemove", () => {
  it("never removes more than the actor has", () => {
    expect(clumsyToRemove(3, 2)).toBe(2);
    expect(clumsyToRemove(1, 2)).toBe(1);
    expect(clumsyToRemove(0, 2)).toBe(0);
    expect(clumsyToRemove(2, 0)).toBe(0);
  });
});
