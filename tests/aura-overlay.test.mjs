import { describe, it, expect, vi } from "vitest";
import {
  auraRadiusPx,
  visibleAuras,
  isAuraHidden,
} from "../scripts/aura-overlay.mjs";

describe("auraRadiusPx", () => {
  it("measures from the token edge: 15 ft at 5 ft/square, 100px grid, 50px half-extent", () => {
    expect(
      auraRadiusPx({ radiusFeet: 15, gridDistance: 5, gridSize: 100, tokenHalfExtentPx: 50 }),
    ).toBe(350);
  });
  it("respects 50 ft per square (true small size)", () => {
    expect(
      auraRadiusPx({ radiusFeet: 15, gridDistance: 50, gridSize: 100, tokenHalfExtentPx: 50 }),
    ).toBe(80);
  });
  it("is 0 for zero, NaN or negative radius and zero gridDistance", () => {
    const base = { gridDistance: 5, gridSize: 100, tokenHalfExtentPx: 50 };
    expect(auraRadiusPx({ ...base, radiusFeet: 0 })).toBe(0);
    expect(auraRadiusPx({ ...base, radiusFeet: NaN })).toBe(0);
    expect(auraRadiusPx({ ...base, radiusFeet: -5 })).toBe(0);
    expect(auraRadiusPx({ ...base, radiusFeet: 15, gridDistance: 0 })).toBe(0);
  });
});

describe("isAuraHidden", () => {
  it("reads the opt-out flag from the aura origin item", () => {
    const flagged = { origin: { getFlag: (m, k) => m === "pf2e-dungeon-crawl" && k === "hideAura" } };
    expect(isAuraHidden(flagged)).toBe(true);
    expect(isAuraHidden({ origin: { getFlag: () => undefined } })).toBe(false);
    expect(isAuraHidden({})).toBe(false);
  });
  it("falls back to flags.pf2e-dungeon-crawl.hideAura on a plain origin object", () => {
    expect(isAuraHidden({ origin: { flags: { "pf2e-dungeon-crawl": { hideAura: true } } } })).toBe(true);
  });
});

describe("visibleAuras", () => {
  const aura = (slug, extra = {}) => ({ slug, radius: 15, ...extra });
  it("returns [] for an actor with no auras", () => {
    expect(visibleAuras({})).toEqual([]);
    expect(visibleAuras(null)).toEqual([]);
  });
  it("accepts a Map and a plain object", () => {
    const a = aura("a");
    expect(visibleAuras({ auras: new Map([["a", a]]) })).toHaveLength(1);
    expect(visibleAuras({ auras: { a } })).toHaveLength(1);
  });
  it("drops an opt-out-flagged aura but keeps its sibling", () => {
    const actor = { auras: new Map([["a", aura("a")], ["b", aura("b")]]) };
    const out = visibleAuras(actor, { isHidden: (x) => x.slug === "a" });
    expect(out.map((x) => x.slug)).toEqual(["b"]);
  });
  it("drops zero-radius auras", () => {
    expect(visibleAuras({ auras: { a: aura("a", { radius: 0 }) } })).toEqual([]);
  });
  it("applies default colours when there is no appearance", () => {
    const [a] = visibleAuras({ auras: { a: aura("a") } });
    expect(a).toMatchObject({
      slug: "a",
      radiusFeet: 15,
      shape: "circle",
      colors: { fill: 0x4488ff, fillAlpha: 0.12, border: 0x4488ff, borderAlpha: 0.6 },
    });
  });
  it("uses pf2e appearance (number or hex string colours)", () => {
    const [a] = visibleAuras({
      auras: {
        a: aura("a", {
          appearance: {
            border: { color: 0xffd700, alpha: 0.75 },
            highlight: { color: "#00ff00", alpha: 0.25 },
          },
        }),
      },
    });
    expect(a.colors).toEqual({ fill: 0x00ff00, fillAlpha: 0.12, border: 0xffd700, borderAlpha: 0.75 });
  });
  it("resolves the opt-out from the actor's Aura rule element item by slug", () => {
    const item = { getFlag: (m, k) => k === "hideAura" };
    const actor = {
      auras: { a: aura("a"), b: aura("b") },
      rules: [{ key: "Aura", slug: "a", item }],
    };
    expect(visibleAuras(actor).map((x) => x.slug)).toEqual(["b"]);
  });
});
