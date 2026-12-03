import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { TIME_OF_DAY_SETTING } from "../scripts/time-of-day.mjs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));

describe("#903 timeOfDayAffectsEncounters setting", () => {
  it("is a visible, world-scoped Boolean defaulting to on", () => {
    expect(TIME_OF_DAY_SETTING).toBe("timeOfDayAffectsEncounters");
    const block = src.match(/game\.settings\.register\(MODULE_ID, TIME_OF_DAY_SETTING, \{[\s\S]*?\}\);/);
    expect(block).not.toBeNull();
    expect(block[0]).toMatch(/scope: "world"/);
    expect(block[0]).toMatch(/config: true/);
    expect(block[0]).toMatch(/type: Boolean/);
    expect(block[0]).toMatch(/default: true/);
  });
  it("has localized name, hint and phase strings", () => {
    for (const k of [
      "PF2EDC.Settings.TimeOfDay.Name",
      "PF2EDC.Settings.TimeOfDay.Hint",
      "PF2EDC.TimeOfDay.Dawn",
      "PF2EDC.TimeOfDay.Day",
      "PF2EDC.TimeOfDay.Dusk",
      "PF2EDC.TimeOfDay.Night",
      "PF2EDC.TimeOfDay.Chip",
    ]) expect(typeof lang[k]).toBe("string");
  });
});
