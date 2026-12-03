import { describe, it, expect } from "vitest";
import {
  splitBudget,
  validateShares,
  TIERS,
  perForceCaps,
  combinedBudget,
  tierForTotal,
  normalizeBudgetMode,
  budgetTableModel,
} from "../scripts/force-budget.mjs";
import { xpBudget } from "../scripts/encounter-roster.mjs";

describe("splitBudget", () => {
  it("a single 100% force gets the whole budget (legacy parity)", () => {
    expect(splitBudget(xpBudget("moderate", 4), [100])).toEqual([80]);
  });
  it("splits by percentage, flooring", () => {
    expect(splitBudget(80, [50, 50])).toEqual([40, 40]);
    expect(splitBudget(100, [33, 33, 34])).toEqual([33, 33, 34]);
    expect(splitBudget(xpBudget("low", 5), [50, 50])).toEqual([37, 37]); // 75 → 37,37
  });
  it("never returns negative or NaN", () => {
    expect(splitBudget(-5, [100])).toEqual([0]);
    expect(splitBudget(80, [NaN, 100])).toEqual([0, 80]);
  });
});

describe("validateShares", () => {
  it("accepts shares summing to 100", () => {
    expect(validateShares([60, 40])).toEqual({ ok: true, total: 100 });
  });
  it("rejects wrong sum, zero, negative and NaN shares", () => {
    expect(validateShares([60, 30]).ok).toBe(false);
    expect(validateShares([100, 0]).ok).toBe(false);
    expect(validateShares([120, -20]).ok).toBe(false);
    expect(validateShares([NaN, 100]).ok).toBe(false);
    expect(validateShares([]).ok).toBe(false);
  });
});

describe("#1226 perForceCaps", () => {
  it("TIERS lists the five PF2e tiers in order", () => {
    expect(TIERS).toEqual(["trivial", "low", "moderate", "severe", "extreme"]);
  });
  it.each([1, 4, 6])("matches xpBudget per tier at party size %i", (n) => {
    expect(perForceCaps(TIERS, n)).toEqual(TIERS.map((t) => xpBudget(t, n)));
  });
  it("unknown tier reads as moderate; never negative/NaN", () => {
    expect(perForceCaps(["bogus", undefined], 4)).toEqual([80, 80]);
    expect(perForceCaps(["extreme"], -50)).toEqual([0]);
    expect(perForceCaps([], 4)).toEqual([]);
  });
});

describe("#1226 combinedBudget", () => {
  it("sums finite non-negative values", () => {
    expect(combinedBudget([80, 120])).toBe(200);
    expect(combinedBudget([80, NaN, -5, 20])).toBe(100);
    expect(combinedBudget([])).toBe(0);
  });
});

describe("#1226 tierForTotal", () => {
  it.each([1, 4, 6])("boundaries at party size %i", (n) => {
    for (const t of TIERS) {
      const b = xpBudget(t, n);
      expect(tierForTotal(b, n)).toBe(t);
    }
    expect(tierForTotal(xpBudget("moderate", n) - 1, n)).toBe("low");
    expect(tierForTotal(xpBudget("severe", n) - 1, n)).toBe("moderate");
    expect(tierForTotal(xpBudget("extreme", n) + 1, n)).toBe("beyond");
    expect(tierForTotal(xpBudget("trivial", n) - 1, n)).toBe("under");
  });
  it("in-between values take the tier at or below", () => {
    expect(tierForTotal(100, 4)).toBe("moderate");
    expect(tierForTotal(200, 4)).toBe("beyond");
  });
  it("non-finite is under", () => {
    expect(tierForTotal(NaN, 4)).toBe("under");
    expect(tierForTotal(undefined, 4)).toBe("under");
  });
});

describe("#1226 normalizeBudgetMode", () => {
  it("falls back to split", () => {
    expect(normalizeBudgetMode("perForce")).toBe("perForce");
    expect(normalizeBudgetMode("split")).toBe("split");
    expect(normalizeBudgetMode(undefined)).toBe("split");
    expect(normalizeBudgetMode("weird")).toBe("split");
  });
});

describe("#1226 budgetTableModel", () => {
  const forces = [
    { id: "f1", name: "Goblins", tier: "moderate", share: 50 },
    { id: "f2", name: "", tier: "severe", share: 50 },
  ];
  it("perForce: one row per force, combined beyond Extreme", () => {
    const m = budgetTableModel({ forces, partySize: 4, mode: "perForce", difficulty: "low" });
    expect(m.rows).toEqual([
      { id: "f1", name: "Goblins", tier: "moderate", xp: 80 },
      { id: "f2", name: "", tier: "severe", xp: 120 },
    ]);
    expect(m.combined).toEqual({ xp: 200, tier: "beyond", warning: "beyond" });
  });
  it("perForce: combined within range has no warning", () => {
    const m = budgetTableModel({ forces: [{ id: "a", tier: "low" }, { id: "b", tier: "trivial" }], partySize: 4, mode: "perForce" });
    expect(m.combined).toEqual({ xp: 100, tier: "moderate", warning: null });
  });
  it("perForce: under Trivial warns", () => {
    const m = budgetTableModel({ forces: [{ id: "a", tier: "trivial" }], partySize: 4, mode: "perForce" });
    expect(m.combined).toEqual({ xp: 40, tier: "trivial", warning: null });
    const m2 = budgetTableModel({ forces: [], partySize: 4, mode: "perForce" });
    expect(m2.combined).toEqual({ xp: 0, tier: "under", warning: "under" });
  });
  it("split: rows follow shares of the overall tier", () => {
    const m = budgetTableModel({ forces, partySize: 4, mode: "split", difficulty: "moderate" });
    expect(m.rows.map((r) => r.xp)).toEqual([40, 40]);
    expect(m.rows.every((r) => r.tier === "moderate")).toBe(true);
    expect(m.combined.xp).toBe(80);
    expect(m.combined.tier).toBe("moderate");
  });
});
