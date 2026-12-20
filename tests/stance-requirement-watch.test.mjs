import { describe, it, expect } from "vitest";
import { relevantChange, relevantActorChange, stanceEndedMessage } from "../scripts/stance-requirement-watch.mjs";

// #3129: which changes can violate an active stance's Requirements. Fixtures carry the LIVE hook shapes (a partial nested
// `changes.system.equipped` diff, a dot-key flat diff, condition items with `type: "condition"` and `system.slug`) beside whole items.
const weapon = { type: "weapon", name: "Longsword", system: { equipped: { carryType: "held", handsHeld: 1 } } };
const condition = (slug) => ({ type: "condition", slug, system: { slug } });

describe("relevantChange", () => {
  it("true for an equipped diff (nested live shape and flat dot-keys) on weapon, armor, shield and equipment", () => {
    for (const type of ["weapon", "armor", "shield", "equipment"]) {
      expect(relevantChange("update", { ...weapon, type }, { system: { equipped: { carryType: "worn" } } }), type).toBe(true);
    }
    expect(relevantChange("update", weapon, { system: { equipped: { handsHeld: 2 } } })).toBe(true);
    expect(relevantChange("update", weapon, { "system.equipped.carryType": "stowed" })).toBe(true);
    expect(relevantChange("update", weapon, { system: { equipped: { inSlot: true } } })).toBe(true);
  });
  it("true for deleting such an item and for creating one that carries an equipped state", () => {
    expect(relevantChange("delete", weapon)).toBe(true);
    expect(relevantChange("delete", { type: "armor", system: {} })).toBe(true);
    expect(relevantChange("create", weapon)).toBe(true);
  });
  it("true for creating or deleting Fatigued or Encumbered, false for any other condition and for updating one", () => {
    for (const kind of ["create", "delete"]) {
      expect(relevantChange(kind, condition("fatigued"))).toBe(true);
      expect(relevantChange(kind, condition("encumbered"))).toBe(true);
      expect(relevantChange(kind, condition("frightened"))).toBe(false);
    }
    expect(relevantChange("update", condition("fatigued"), { system: { value: { value: 2 } } })).toBe(false);
  });
  it("false for a potion, a weapon rename, an unrelated weapon field and an unknown kind", () => {
    expect(relevantChange("update", { type: "consumable", system: {} }, { system: { equipped: { carryType: "held" } } })).toBe(false);
    expect(relevantChange("delete", { type: "consumable", system: {} })).toBe(false);
    expect(relevantChange("create", { type: "consumable", system: {} })).toBe(false);
    expect(relevantChange("update", weapon, { name: "Renamed" })).toBe(false);
    expect(relevantChange("update", weapon, { system: { quantity: 2 } })).toBe(false);
    expect(relevantChange("update", weapon, undefined)).toBe(false);
    expect(relevantChange("bogus", weapon, { system: { equipped: { carryType: "held" } } })).toBe(false);
    expect(relevantChange("update", null, {})).toBe(false);
  });
});

describe("relevantActorChange", () => {
  it("true only for a system.traits diff (nested or flat)", () => {
    expect(relevantActorChange({ system: { traits: { value: ["humanoid"] } } })).toBe(true);
    expect(relevantActorChange({ "system.traits.value": ["humanoid"] })).toBe(true);
    expect(relevantActorChange({ system: { attributes: { hp: { value: 3 } } } })).toBe(false);
    expect(relevantActorChange({ name: "x" })).toBe(false);
    expect(relevantActorChange(undefined)).toBe(false);
  });
});

describe("stanceEndedMessage", () => {
  const entry = { requirement: "unarmored" };
  it("names the feat, the requirement and the failed fact", () => {
    const result = { ok: false, failed: [{ predicate: "unarmored", fact: "you are wearing armor" }] };
    expect(stanceEndedMessage("Crane Stance", entry, result)).toBe("Crane Stance ended: it needs you unarmored, but you are wearing armor.");
  });
  it("joins several failed facts", () => {
    const result = { ok: false, failed: [{ fact: "you are encumbered" }, { fact: "you are wearing heavy armor" }] };
    expect(stanceEndedMessage("Stellar Dance Stance", { requirement: "not encumbered" }, result)).toBe("Stellar Dance Stance ended: it needs you not encumbered, but you are encumbered and you are wearing heavy armor.");
  });
});
