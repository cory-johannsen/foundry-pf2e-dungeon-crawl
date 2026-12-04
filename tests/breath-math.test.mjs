import { describe, it, expect } from "vitest";
import { maxAirRounds, subtractAir, endOfTurnLoss, suffocationDc, suffocationDamageFormula, extensionFactor } from "../scripts/breath-math.mjs";

// #1095: pure breath arithmetic. Breath Control (pf2e.feats-srd, slug
// breath-control): "hold your breath for 25 times as long as usual".

describe("breath math (#1095)", () => {
  it("max air is 5 + Con rounds, floored at 1, times the extension factor", () => {
    expect(maxAirRounds({ conMod: 2 })).toBe(7);
    expect(maxAirRounds({ conMod: 0 })).toBe(5);
    expect(maxAirRounds({ conMod: -5 })).toBe(1);
    expect(maxAirRounds({ conMod: -9 })).toBe(1);
    expect(maxAirRounds({ conMod: 2, extensionFactor: 25 })).toBe(175);
    expect(maxAirRounds({ conMod: -5, extensionFactor: 25 })).toBe(1);
    expect(maxAirRounds({ conMod: undefined })).toBe(5);
  });
  it("subtractAir clamps at 0", () => {
    expect(subtractAir(5, 1)).toBe(4);
    expect(subtractAir(1, 2)).toBe(0);
    expect(subtractAir(undefined, 1)).toBe(0);
  });
  it("end-of-turn loss is 1, or 2 after attacking or casting", () => {
    expect(endOfTurnLoss(false)).toBe(1);
    expect(endOfTurnLoss(true)).toBe(2);
  });
  it("suffocation DC and damage progress together", () => {
    expect([0, 1, 2, 3].map(suffocationDc)).toEqual([20, 25, 30, 35]);
    expect([0, 1, 2, 3].map(suffocationDamageFormula)).toEqual(["1d10", "2d10", "3d10", "4d10"]);
  });
  it("extensionFactor reads Breath Control by slug and never throws", () => {
    expect(extensionFactor({ itemTypes: { feat: [{ slug: "breath-control" }] } })).toBe(25);
    expect(extensionFactor({ itemTypes: { feat: [{ slug: "toughness" }] } })).toBe(1);
    expect(extensionFactor({ itemTypes: {} })).toBe(1);
    expect(extensionFactor(null)).toBe(1);
    expect(extensionFactor({ get itemTypes() { throw new Error("x"); } })).toBe(1);
  });
});
