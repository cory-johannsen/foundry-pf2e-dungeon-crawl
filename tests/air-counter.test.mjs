import { describe, it, expect } from "vitest";
import { readAir, isSuffocating, airLabel } from "../scripts/air-counter.mjs";

const MOD = "pf2e-dungeon-crawl";
const air = (badge) => ({ flags: { [MOD]: { saveOutcome: { kind: "remainingAir" } } }, system: { badge } });
const suff = () => ({ flags: { [MOD]: { saveOutcome: { kind: "suffocating" } } }, system: {} });
const actor = (...items) => ({ items });

describe("airLabel", () => {
  it("normal for 7, low for 2 and 1", () => {
    expect(airLabel(actor(air({ value: 7, max: 10 })))).toEqual({ text: "7", style: "normal" });
    expect(airLabel(actor(air({ value: 3, max: 10 })))).toEqual({ text: "3", style: "normal" });
    expect(airLabel(actor(air({ value: 2, max: 10 })))).toEqual({ text: "2", style: "low" });
    expect(airLabel(actor(air({ value: 1, max: 10 })))).toEqual({ text: "1", style: "low" });
  });
  it("null for 0, negative, string, null or missing badge", () => {
    for (const b of [{ value: 0 }, { value: -1 }, { value: "3" }, { value: null }, null, undefined])
      expect(airLabel(actor(air(b)))).toBeNull();
  });
  it("red zero when suffocating with no air effect", () => {
    expect(airLabel(actor(suff()))).toEqual({ text: "0", style: "zero" });
    expect(airLabel(actor(suff(), air({ value: 0 })))).toEqual({ text: "0", style: "zero" });
  });
  it("air label wins when both present", () => {
    expect(airLabel(actor(suff(), air({ value: 4, max: 5 })))).toEqual({ text: "4", style: "normal" });
  });
  it("null with no effect or no actor", () => {
    expect(airLabel(actor({ flags: {}, system: {} }))).toBeNull();
    expect(airLabel(null)).toBeNull();
  });
  it("accepts a Foundry-style { contents } collection", () => {
    expect(airLabel({ items: { contents: [air({ value: 5, max: 5 })] } })).toEqual({ text: "5", style: "normal" });
  });
});

describe("readAir / isSuffocating", () => {
  it("max is the badge max when finite, else null", () => {
    expect(readAir(actor(air({ value: 3, max: 8 })))).toEqual({ value: 3, max: 8 });
    expect(readAir(actor(air({ value: 3 })))).toEqual({ value: 3, max: null });
    expect(readAir(actor(air({ value: 3, max: "x" })))).toEqual({ value: 3, max: null });
  });
  it("isSuffocating", () => {
    expect(isSuffocating(actor(suff()))).toBe(true);
    expect(isSuffocating(actor(air({ value: 3 })))).toBe(false);
  });
});
