import { describe, it, expect } from "vitest";
import {
  allyInChampionAura,
  championAllyResistance,
  championAuraFeet,
  isEncumbered,
  resistedDamageTotal,
  DEFAULT_CHAMPION_AURA_FEET,
} from "../scripts/npc-reactions-ally.mjs";

describe("npc-reactions-ally (#962)", () => {
  it("resistance is 2 + the champion's level", () => {
    expect(championAllyResistance(5)).toBe(7);
    expect(championAllyResistance(1)).toBe(3);
    expect(championAllyResistance(undefined)).toBe(2);
  });

  it("resisted damage never drops below 0, including damage smaller than the resistance", () => {
    expect(resistedDamageTotal(10, 7)).toBe(3);
    expect(resistedDamageTotal(4, 7)).toBe(0);
    expect(resistedDamageTotal("x", 7)).toBe(0);
  });

  it("the aura defaults to 15 feet and reads a champion Aura rule's radius", () => {
    expect(championAuraFeet({ items: [] })).toBe(DEFAULT_CHAMPION_AURA_FEET);
    const actor = { items: [{ name: "Champion's Aura", system: { rules: [{ key: "Aura", radius: 30 }] } }] };
    expect(championAuraFeet(actor)).toBe(30);
    expect(championAuraFeet({ items: [{ name: "Other", system: { rules: [{ key: "Aura", radius: 60 }] } }] })).toBe(15);
  });

  it("an ally is in the aura at or inside the radius only", () => {
    expect(allyInChampionAura(15, 15)).toBe(true);
    expect(allyInChampionAura(20, 15)).toBe(false);
    expect(allyInChampionAura(NaN, 15)).toBe(false);
  });

  it("encumbered reads the condition; unreadable data counts as encumbered", () => {
    expect(isEncumbered({ hasCondition: (s) => s === "encumbered" })).toBe(true);
    expect(isEncumbered({ hasCondition: () => false })).toBe(false);
    expect(isEncumbered({ hasCondition: () => { throw new Error("x"); } })).toBe(true);
  });
});
