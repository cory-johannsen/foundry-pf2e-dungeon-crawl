import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const leaf = readFileSync(new URL("../scripts/player-misfire-button.mjs", import.meta.url), "utf8");

describe("player misfire button lang key (#2734)", () => {
  it("PF2EDC.Misfire.Button is in lang/en.json and equals the English fallback the leaf uses", () => {
    const fallback = /text\("Button",\s*"([^"]+)"\)/.exec(leaf)?.[1];
    expect(fallback).toBeTruthy();
    expect(lang["PF2EDC.Misfire.Button"]).toBe(fallback);
  });
});
