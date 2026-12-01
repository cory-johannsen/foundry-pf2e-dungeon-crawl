// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { patchDegreeInFlavor } from "../scripts/reaction-intercept-html.mjs";

const FLAVOR =
  '<div class="target-dc-result" data-tooltip-class="pf2e"><div class="target-dc">vs AC <span class="success">18</span></div>' +
  '<div class="result degree-of-success">Result: <span class="success">Hit</span> <span class="offset">by +2</span></div></div>';

describe("patchDegreeInFlavor (#963)", () => {
  it("rewrites only the degree element inside .result.degree-of-success", () => {
    const out = patchDegreeInFlavor(FLAVOR, "failure");
    expect(out).toContain('<span class="failure">Miss</span>');
    expect(out).toContain('vs AC <span class="success">18</span>'); // DC sibling untouched
    expect(out).toContain("by +2");
  });
  it("returns the input unchanged without a result element or for a bad degree", () => {
    const plain = '<div class="dice-roll">nothing</div>';
    expect(patchDegreeInFlavor(plain, "failure")).toBe(plain);
    expect(patchDegreeInFlavor(FLAVOR, "bogus")).toBe(FLAVOR);
    expect(patchDegreeInFlavor(undefined, "failure")).toBeUndefined();
  });
  it("handles every degree and custom labels", () => {
    for (const d of ["criticalFailure", "failure", "success", "criticalSuccess"]) {
      expect(patchDegreeInFlavor(FLAVOR, d)).toContain(`class="${d}"`);
    }
    expect(patchDegreeInFlavor(FLAVOR, "failure", { failure: "Whiff" })).toContain("Whiff");
  });
});
