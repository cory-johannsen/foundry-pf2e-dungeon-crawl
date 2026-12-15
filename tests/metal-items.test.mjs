import { readFileSync } from "node:fs";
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

describe("metal base-item review fixture (#1051)", () => {
  const review = JSON.parse(readFileSync(new URL("./fixtures/metal-base-items-review.json", import.meta.url), "utf8"));
  it("every table entry has a metal:true review row", () => {
    const metalRows = new Set(review.rows.filter((r) => r.metal).map((r) => r.slug));
    for (const base of METAL_BASE_ITEMS) expect(metalRows.has(base), base).toBe(true);
  });
  it("every metal:false review row is absent from the table", () => {
    for (const r of review.rows.filter((r) => !r.metal)) expect(METAL_BASE_ITEMS.has(r.slug), r.slug).toBe(false);
  });
  it("every metal:true row is in the table and has a reason", () => {
    for (const r of review.rows.filter((r) => r.metal)) {
      expect(METAL_BASE_ITEMS.has(r.slug), r.slug).toBe(true);
      expect(r.reason.length).toBeGreaterThan(0);
    }
  });
  it("classifies weapons: blades and metal-headed arms (incl. spears and polearms, #2829) metal; bows, staves, clubs not", () => {
    for (const b of ["longsword", "dagger", "battle-axe", "warhammer", "mace", "gauntlet", "spear", "halberd", "maul", "javelin", "trident"]) expect(isMetalItem(item(b)), b).toBe(true);
    for (const b of ["longbow", "club", "staff", "sling", "whip", "greatclub", "flintlock-pistol"]) expect(isMetalItem(item(b)), b).toBe(false);
  });
  // Written after the code (#2829 strongest-material review): every weapon row cites its source.
  it("every weapon row cites the pack description; new metal rows name the strongest-material rule; unknowns fail closed", () => {
    expect(review.reviewedAgainst).toContain("8.7.2");
    for (const r of review.rows.filter((r) => r.type === "weapon")) {
      if (/^(E|F): pack description/.test(r.reason)) {
        expect(r.metal, r.slug).toBe(true);
        expect(r.reason, r.slug).toContain("strongest-material");
      }
      if (r.reason.startsWith("unknown:")) expect(r.metal, r.slug).toBe(false);
    }
  });
});
