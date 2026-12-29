import { describe, it, expect } from "vitest";
import {
  allyInChampionAura,
  championAllyResistance,
  championAuraFeet,
  isEncumbered,
  allyResistanceEffectSource,
  DEFAULT_CHAMPION_AURA_FEET,
} from "../scripts/npc-reactions-ally.mjs";

describe("npc-reactions-ally (#962)", () => {
  it("resistance is 2 + the champion's level", () => {
    expect(championAllyResistance(5)).toBe(7);
    expect(championAllyResistance(1)).toBe(3);
    expect(championAllyResistance(undefined)).toBe(2);
  });

  it("builds a temporary all-damage Resistance effect", () => {
    const src = allyResistanceEffectSource(7);
    expect(src.type).toBe("effect");
    expect(src.system.rules).toEqual([{ key: "Resistance", type: "all-damage", value: 7 }]);
  });

  it("typed shares add one Resistance rule each after the all-damage rule (#4159)", () => {
    expect(allyResistanceEffectSource(7).system.rules).toEqual([{ key: "Resistance", type: "all-damage", value: 7 }]);
    expect(allyResistanceEffectSource(7, "x", { fire: 16, cold: 2 }).system.rules).toEqual([
      { key: "Resistance", type: "all-damage", value: 7 },
      { key: "Resistance", type: "fire", value: 16 },
      { key: "Resistance", type: "cold", value: 2 },
    ]);
    expect(allyResistanceEffectSource(0, "x", { fire: 16 }).system.rules).toEqual([{ key: "Resistance", type: "fire", value: 16 }]);
    expect(allyResistanceEffectSource(0, "x", { fire: 0, cold: NaN, acid: 3 }).system.rules).toEqual([{ key: "Resistance", type: "acid", value: 3 }]);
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
