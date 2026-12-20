// #2169: the pure rules of Two-Element Infusion (pf2e 8.7.2, pack text read in ~/pf2e-data/packs/pf2e/feats/class/kineticist/level-6).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { TWO_ELEMENT_INFUSION_SLUG, TWO_ELEMENT_INFUSION_HASH, isReviewedTwoElementInfusion, combineConfigs, splitTotal, splitFormula } from "../scripts/two-element-infusion.mjs";
import { liveConfig, schemaConfig, dts } from "./helpers/elemental-blast-fixture.mjs";

const audit = JSON.parse(readFileSync(new URL("./fixtures/kineticist-feat-audit.json", import.meta.url), "utf8"));
const auditText = audit.entries.find((e) => e.slug === "two-element-infusion").description;

describe("the pinned feat text", () => {
  it("pins the slug and the hash", () => {
    expect(TWO_ELEMENT_INFUSION_SLUG).toBe("two-element-infusion");
    expect(TWO_ELEMENT_INFUSION_HASH).toBe("1c408053e12f17");
  });
  it("accepts the audit fixture's description", () => expect(isReviewedTwoElementInfusion(auditText)).toBe(true));
  it("rejects an edited description and non-strings", () => {
    expect(isReviewedTwoElementInfusion(auditText.replace("two of your", "three of your"))).toBe(false);
    for (const v of [undefined, null, 5, {}, ""]) expect(isReviewedTwoElementInfusion(v)).toBe(false);
  });
});

describe("splitTotal: the odd-total choice", () => {
  it("an even total splits equally", () => expect(splitTotal(10, 0)).toEqual([5, 5]));
  it("an odd total gives the higher half to the chosen element", () => {
    expect(splitTotal(9, 0)).toEqual([5, 4]);
    expect(splitTotal(9, 1)).toEqual([4, 5]);
  });
  it("a one-point total is 1 and 0", () => {
    expect(splitTotal(1, 0)).toEqual([1, 0]);
    expect(splitTotal(1, 1)).toEqual([0, 1]);
  });
  it("parts always sum to the total", () => { for (let t = 0; t < 30; t++) for (const h of [0, 1]) expect(splitTotal(t, h).reduce((a, b) => a + b, 0)).toBe(t); });
});

describe("splitFormula", () => {
  it("builds one typed instance per part", () => expect(splitFormula([5, 4], ["fire", "cold"])).toBe("(5)[fire],(4)[cold]"));
  it("drops a part of 0 (a single instance)", () => {
    expect(splitFormula([1, 0], ["fire", "cold"])).toBe("(1)[fire]");
    expect(splitFormula([0, 1], ["fire", "cold"])).toBe("(1)[cold]");
  });
});

describe("combineConfigs: highest range and damage die", () => {
  it("takes the larger die and the larger range; both configs are the larger-die one", () => {
    const a = schemaConfig({ element: "air", dieFaces: 6, range: 60 });
    const b = schemaConfig({ element: "earth", dieFaces: 8, range: 30 });
    const c = combineConfigs(a, b);
    expect(c).toMatchObject({ elements: ["air", "earth"], dieFaces: 8, rangeMax: 60 });
    expect(c.damageConfig).toBe(b);
    expect(c.attackConfig).toBe(b);
  });
  it("reads the live range shape {max} and a null range when either is unreadable", () => {
    const a = liveConfig({ element: "fire", dieFaces: 6, range: { increment: null, max: 60, label: "" } });
    const b = liveConfig({ element: "water", dieFaces: 8, range: { max: 30 }, damageTypes: dts("cold") });
    expect(combineConfigs(a, b).rangeMax).toBe(60);
    expect(combineConfigs(a, { ...b, range: undefined }).rangeMax).toBeNull();
  });
  it("equal dice pick the first", () => {
    const a = schemaConfig({ element: "air" }); const b = schemaConfig({ element: "fire" });
    expect(combineConfigs(a, b).damageConfig).toBe(a);
  });
});
