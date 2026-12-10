import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseDamageCard } from "../scripts/surgical-wound.mjs";

const fx = JSON.parse(readFileSync(new URL("./fixtures/pf2e-damage-card.json", import.meta.url), "utf8"));

describe("parseDamageCard (#1763)", () => {
  it("reads target token, outcome and damage types from a Strike damage card", () => {
    expect(parseDamageCard(fx.success)).toEqual({
      targetTokenId: "target-token",
      outcome: "success",
      damageTypes: ["slashing"],
    });
  });
  it("falls back to the roll's base damage type", () => {
    expect(parseDamageCard(fx.criticalSuccess)).toEqual({
      targetTokenId: "target-token",
      outcome: "criticalSuccess",
      damageTypes: ["piercing"],
    });
  });
  it("returns null with no target, or for a non-damage message", () => {
    expect(parseDamageCard(fx.noTarget)).toBeNull();
    expect(parseDamageCard({ flags: { pf2e: { context: { type: "attack-roll" } } } })).toBeNull();
    expect(parseDamageCard(null)).toBeNull();
  });
});
