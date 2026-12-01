import { describe, it, expect } from "vitest";
import { isMetalItem, METAL_BASE_ITEMS } from "../scripts/metal-items.mjs";

const item = (baseItem, type = null) => ({ system: { baseItem, material: { type } } });

describe("isMetalItem (#979)", () => {
  it("recognizes metal armor by its base item even with no material set (baseItem checked first)", () => {
    expect(isMetalItem(item("chain-mail"))).toBe(true);
    expect(isMetalItem(item("full-plate"))).toBe(true);
    expect(isMetalItem(item("steel-shield"))).toBe(true);
  });
  it("recognizes non-metal armor and shields by base item", () => {
    for (const base of ["leather-armor", "padded-armor", "hide-armor", "wooden-shield", "explorers-clothing"]) {
      expect(isMetalItem(item(base))).toBe(false);
    }
  });
  it("lets a listed metal base item win over a contradicting material (order: baseItem, then material)", () => {
    expect(isMetalItem(item("chain-mail", "duskwood"))).toBe(true);
  });
  it("falls back to an explicit material.type when the base item is unlisted", () => {
    expect(isMetalItem(item("custom-garb", "steel"))).toBe(true);
    expect(isMetalItem(item("custom-garb", "cold-iron"))).toBe(true);
    expect(isMetalItem(item("custom-garb", "adamantine"))).toBe(true);
    expect(isMetalItem(item("custom-garb", "duskwood"))).toBe(false);
    expect(isMetalItem(item("custom-garb", "dragonhide"))).toBe(false);
  });
  it("treats a specific item with no base item and no material as not metal", () => {
    expect(isMetalItem({ system: { baseItem: null, material: { type: null } } })).toBe(false);
    expect(isMetalItem(null)).toBe(false);
  });
  it("classifies every reviewed base item as metal", () => {
    for (const base of METAL_BASE_ITEMS) expect(isMetalItem(item(base))).toBe(true);
  });
});
