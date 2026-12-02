import { describe, it, expect } from "vitest";
import { approachTriggerIndex, withinFeet, isAdjacentSquares } from "../scripts/npc-reactions.mjs";

// #1344: pure geometry for the proximity reaction triggers.
describe("approachTriggerIndex", () => {
  it("is the first in-range index when the move starts beyond range", () => {
    expect(approachTriggerIndex([false, false, true, true])).toBe(2);
  });
  it("is -1 when the move starts within range", () => {
    expect(approachTriggerIndex([true, true])).toBe(-1);
  });
  it("is -1 when no square is within range", () => {
    expect(approachTriggerIndex([false, false])).toBe(-1);
  });
  it("fires at the first crossing when the path leaves and re-enters", () => {
    expect(approachTriggerIndex([false, true, false, true])).toBe(1);
  });
  it("is -1 for an empty path", () => {
    expect(approachTriggerIndex([])).toBe(-1);
  });
});

describe("withinFeet", () => {
  it("compares squares * grid feet against the range, inclusive", () => {
    expect(withinFeet(2, 10, 5)).toBe(true);
    expect(withinFeet(3, 10, 5)).toBe(false);
    expect(withinFeet(2, 10, 10)).toBe(false);
  });
});

describe("isAdjacentSquares", () => {
  it("is Chebyshev distance <= 1 (diagonals count)", () => {
    expect(isAdjacentSquares(1)).toBe(true);
    expect(isAdjacentSquares(2)).toBe(false);
    expect(isAdjacentSquares(0)).toBe(true);
  });
});
