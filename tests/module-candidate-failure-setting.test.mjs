import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));

describe("#1234 candidateFailureWhisperThreshold setting", () => {
  const block = src.match(/game\.settings\.register\(MODULE_ID, "candidateFailureWhisperThreshold", \{[\s\S]*?\n {2}\}\);/);
  it("is registered as a configurable world Number, default 3, range 0-20", () => {
    expect(block).not.toBeNull();
    expect(block[0]).toMatch(/scope: "world"/);
    expect(block[0]).toMatch(/config: true/);
    expect(block[0]).toMatch(/type: Number/);
    expect(block[0]).toMatch(/default: 3/);
    expect(block[0]).toMatch(/range: \{ min: 0, max: 20, step: 1 \}/);
  });
  it("has localized name and hint", () => {
    expect(lang["PF2EDC.Settings.CandidateFailureWhisperThreshold.Name"]).toBeTruthy();
    expect(lang["PF2EDC.Settings.CandidateFailureWhisperThreshold.Hint"]).toMatch(/0/);
  });
});
