import { describe, it, expect } from "vitest";
import { counteractRank, counteractOutcome, rollCounteract, parseCounteractStats } from "../scripts/counteract.mjs";

describe("counteractRank (#1021)", () => {
  it("a spell's rank is used directly", () => {
    expect(counteractRank({ rank: 5 })).toBe(5);
    expect(counteractRank({ rank: 0 })).toBe(0);
  });
  it("a non-spell effect uses half its level, rounded up, minimum 0", () => {
    expect(counteractRank({ level: 7 })).toBe(4);
    expect(counteractRank({ level: 8 })).toBe(4);
    expect(counteractRank({ level: 0 })).toBe(0);
    expect(counteractRank({ level: -1 })).toBe(0);
  });
});

describe("counteractOutcome (#1021, the Counteract Table)", () => {
  it("critical success counteracts up to +3 ranks", () => {
    expect(counteractOutcome({ degree: "criticalSuccess", counteractorRank: 5, targetRank: 8 })).toBe("counteracted");
    expect(counteractOutcome({ degree: "criticalSuccess", counteractorRank: 5, targetRank: 9 })).toBe("failed");
  });
  it("success counteracts up to +1 rank", () => {
    expect(counteractOutcome({ degree: "success", counteractorRank: 5, targetRank: 6 })).toBe("counteracted");
    expect(counteractOutcome({ degree: "success", counteractorRank: 5, targetRank: 7 })).toBe("failed");
  });
  it("failure counteracts only a strictly lower rank", () => {
    expect(counteractOutcome({ degree: "failure", counteractorRank: 5, targetRank: 4 })).toBe("counteracted");
    expect(counteractOutcome({ degree: "failure", counteractorRank: 5, targetRank: 5 })).toBe("failed");
  });
  it("critical failure never counteracts", () => {
    expect(counteractOutcome({ degree: "criticalFailure", counteractorRank: 10, targetRank: 0 })).toBe("failed");
  });
  it.each([0, 1, 5, 10])("matches the table for counteractor rank %i across target ranks 0-10", (c) => {
    for (let t = 0; t <= 10; t++) {
      expect(counteractOutcome({ degree: "criticalSuccess", counteractorRank: c, targetRank: t })).toBe(t <= c + 3 ? "counteracted" : "failed");
      expect(counteractOutcome({ degree: "success", counteractorRank: c, targetRank: t })).toBe(t <= c + 1 ? "counteracted" : "failed");
      expect(counteractOutcome({ degree: "failure", counteractorRank: c, targetRank: t })).toBe(t < c ? "counteracted" : "failed");
    }
  });
});

describe("rollCounteract (#1021)", () => {
  it("rolls 1d20+modifier against the DC and reports the degree", () => {
    // face 11 (rng 0.5) + 20 = 31 vs DC 20: a success by 11 -> critical success
    const r = rollCounteract({ modifier: 20, dc: 20, counteractorRank: 5, targetRank: 8, rng: () => 0.5 });
    expect(r).toMatchObject({ roll: 11, total: 31, degree: "criticalSuccess", counteracted: true });
  });
  it("a natural 1 steps the degree down", () => {
    const r = rollCounteract({ modifier: 15, dc: 15, counteractorRank: 5, targetRank: 6, rng: () => 0 });
    expect(r.roll).toBe(1);
    expect(r.degree).toBe("failure"); // 16 vs 15 is a success, nat 1 -> failure
    expect(r.counteracted).toBe(false); // rank 6 is not below 5
  });
  it("a natural 20 steps the degree up", () => {
    const r = rollCounteract({ modifier: 0, dc: 25, counteractorRank: 5, targetRank: 5, rng: () => 0.99 });
    expect(r.roll).toBe(20);
    expect(r.degree).toBe("success"); // 20 vs 25 is a failure; a natural 20 improves it
    expect(r.counteracted).toBe(true); // success counteracts an equal rank
  });
});

describe("parseCounteractStats (#1021)", () => {
  it("reads the rank and enricher modifier from a compendium reaction", () => {
    const html = "<p>(counteract rank 7, counteract modifier [[/r 1d20+28 #Counteract]]{+28}). If successful</p>";
    expect(parseCounteractStats(html)).toEqual({ rank: 7, modifier: 28 });
  });
  it("reads an ordinal rank and a plain modifier", () => {
    expect(parseCounteractStats("(counteract modifier +33, counteract rank 10th)")).toEqual({ rank: 10, modifier: 33 });
  });
  it("reads a modifier whose inline roll is tagged with the ability's own name (Drench, #1078)", () => {
    const html = "<p>attempts to counteract magical fires ([[/r 1d20+7 #Drench]]{+7} counteract modifier).</p>";
    expect(parseCounteractStats(html)).toEqual({ rank: null, modifier: 7 });
  });
  it("is null where the text states no number", () => {
    expect(parseCounteractStats("The lich then attempts to counteract the triggering spell.")).toEqual({ rank: null, modifier: null });
  });
});
