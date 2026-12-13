// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { patchDegreeInFlavor, CHECK_DEGREE_LABELS } from "../scripts/reaction-intercept-html.mjs";
import { LIVE_SAVE_FLAVOR } from "./helpers/save-card-live-shape.mjs";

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

// #1392: a save card carries the CHECK labels (PF2E.Check.Result.Degree.Check.*), not the attack ones.
describe("patchDegreeInFlavor on a live saving-throw card (#1392)", () => {
  it("exports the English check labels", () => {
    expect(CHECK_DEGREE_LABELS).toEqual({ criticalFailure: "Critical Failure", failure: "Failure", success: "Success", criticalSuccess: "Critical Success" });
  });
  it("rewrites the degree span of the live flavor with the check label and leaves the DC and offset", () => {
    const out = patchDegreeInFlavor(LIVE_SAVE_FLAVOR("failure", "Failure"), "criticalSuccess", CHECK_DEGREE_LABELS);
    expect(out).toContain('<span class="criticalSuccess">Critical Success</span>');
    expect(out).toContain("DC 20");
    expect(out).toContain('<span data-whose="opposer">by -8</span>');
  });
});
