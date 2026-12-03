import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { EMPTY_LIBRARY, FORCE_PRESETS_SETTING } from "../scripts/force-presets.mjs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");

describe("#1223 encounterForcePresets setting", () => {
  it("defaults to an empty version-1 library", () => {
    expect(FORCE_PRESETS_SETTING).toBe("encounterForcePresets");
    expect(EMPTY_LIBRARY).toEqual({ version: 1, presets: [] });
  });
  it("is registered as a hidden, restricted world Object setting with that default", () => {
    const block = src.match(/game\.settings\.register\(MODULE_ID, FORCE_PRESETS_SETTING, \{[\s\S]*?\}\);/);
    expect(block).not.toBeNull();
    expect(block[0]).toMatch(/scope: "world"/);
    expect(block[0]).toMatch(/config: false/);
    expect(block[0]).toMatch(/restricted: true/);
    expect(block[0]).toMatch(/type: Object/);
    expect(block[0]).toMatch(/default: EMPTY_LIBRARY/);
  });
});
