// #4159: allocateReduction splits ONE fixed reduction over a hit's per-type amounts.
import { describe, it, expect } from "vitest";
import { allocateReduction } from "../scripts/damage-reduction-allocation.mjs";

describe("allocateReduction (#4159)", () => {
  it("16 over 20 fire + 5 cold is all fire (the ticket's case)", () => {
    expect(allocateReduction(16, { fire: 20, cold: 5 })).toEqual({ fire: 16 });
  });
  it("30 over 20 fire + 5 cold covers both types fully", () => {
    expect(allocateReduction(30, { fire: 20, cold: 5 })).toEqual({ fire: 20, cold: 5 });
  });
  it("one instance caps at its amount", () => {
    expect(allocateReduction(16, { fire: 20 })).toEqual({ fire: 16 });
    expect(allocateReduction(16, { fire: 9 })).toEqual({ fire: 9 });
  });
  it("a critical double spills into the next largest", () => {
    expect(allocateReduction(32, { fire: 20, cold: 5, slashing: 10 })).toEqual({ fire: 20, slashing: 10, cold: 2 });
  });
  it("ties keep the order given", () => {
    expect(allocateReduction(4, { cold: 6, fire: 6 })).toEqual({ cold: 4 });
    expect(allocateReduction(4, { fire: 6, cold: 6 })).toEqual({ fire: 4 });
  });
  it("zero and bad totals give nothing", () => {
    for (const t of [0, -3, NaN, undefined, "x", null]) expect(allocateReduction(t, { fire: 5 })).toEqual({});
  });
  it("bad amounts give nothing; a good type beside a bad one is allocated from the good one", () => {
    for (const a of [null, undefined, {}, { fire: NaN }, { fire: -4 }, { fire: 0 }]) expect(allocateReduction(5, a)).toEqual({});
    expect(allocateReduction(5, { fire: NaN, cold: 3, acid: -1 })).toEqual({ cold: 3 });
  });
  it("shares sum to min(total, sum of positive amounts)", () => {
    const cases = [[16, { fire: 20, cold: 5 }], [30, { fire: 20, cold: 5 }], [1, { a: 4, b: 4 }], [9, { a: 4, b: 4, c: 4 }], [100, { a: 1 }], [7, { a: 3, b: 9, c: 2 }]];
    for (const [t, amounts] of cases) {
      const out = allocateReduction(t, amounts);
      const sum = Object.values(out).reduce((x, y) => x + y, 0);
      expect(sum).toBe(Math.min(t, Object.values(amounts).reduce((x, y) => x + y, 0)));
      for (const [k, v] of Object.entries(out)) expect(v).toBeLessThanOrEqual(amounts[k]);
    }
  });
});
