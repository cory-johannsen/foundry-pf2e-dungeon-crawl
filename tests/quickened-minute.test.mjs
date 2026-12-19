import { describe, it, expect } from "vitest";
import { quickenedMinuteSource, hasQuickenedBy, alreadyQuickened } from "../scripts/quickened-minute.mjs";
import { isCombatScopedDuration } from "../scripts/combat-scoped-effect.mjs";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";

// #2739: the recurring restricted Quickened a Chupacabra's Suck Blood / Chupar puts on itself, and the two reads around it.
const MODULE = "pf2e-dungeon-crawl";
const KEY = "grab-save|suck-blood-1213d5";
const src = () => quickenedMinuteSource({ name: "Chupacabra", abilityName: "Suck Blood", abilityKey: KEY, restrictTo: ["strike", "stride"], minutes: 1 });

describe("quickenedMinuteSource", () => {
  it("is a 1-minute effect (world time) granting Quickened in memory", () => {
    const s = src();
    expect(s).toMatchObject({ name: "Quickened (Suck Blood)", type: "effect" });
    expect(s.system.duration).toEqual({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false });
    expect(s.system.rules).toEqual([{ key: "GrantItem", uuid: conditionItemUuid("quickened"), inMemoryOnly: true }]);
    expect(s.system.description.value).toMatch(/Chupacabra.*Suck Blood.*1 minute.*Strike or Stride/);
  });
  it("carries the recurring restriction (no round), the ability key and the agent tag, and NOT endsWithCombat (world time, #2878/#2905)", () => {
    const f = src().flags[MODULE];
    expect(f.restrictedQuickened).toEqual({ restrictTo: ["strike", "stride"], recurring: true });
    expect(f.restrictedQuickened).not.toHaveProperty("round");
    expect(f.quickenedBy).toBe(KEY);
    expect(f.agentSelfEffect).toBe(true);
    expect(f).not.toHaveProperty("endsWithCombat");
    expect(isCombatScopedDuration(src().system.duration)).toBe(false);
  });
  it("scales the duration with minutes and never shares state between calls", () => {
    const a = quickenedMinuteSource({ name: "x", abilityName: "Chupar", abilityKey: "k", restrictTo: ["strike", "stride"], minutes: 1 });
    a.flags[MODULE].restrictedQuickened.restrictTo.push("cast");
    expect(src().flags[MODULE].restrictedQuickened.restrictTo).toEqual(["strike", "stride"]);
  });
});

const eff = (key, extra = {}) => ({ flags: { [MODULE]: { quickenedBy: key, ...extra } } });
describe("hasQuickenedBy (live shape: itemTypes.effect Array, or a Collection of items)", () => {
  it("true only for the matching key, from itemTypes.effect", () => {
    expect(hasQuickenedBy({ itemTypes: { effect: [eff(KEY)] } }, KEY)).toBe(true);
    expect(hasQuickenedBy({ itemTypes: { effect: [eff("grab-save|chupar-068bdb")] } }, KEY)).toBe(false);
    expect(hasQuickenedBy({ itemTypes: { effect: [{ flags: {} }, { flags: { other: { quickenedBy: KEY } } }] } }, KEY)).toBe(false);
  });
  it("reads a Collection (Map keyed by id) of items and a missing itemTypes", () => {
    const items = new Map([["a", eff(KEY)]]);
    expect(hasQuickenedBy({ items }, KEY)).toBe(true);
    expect(hasQuickenedBy({ items: new Map([["a", { flags: {} }]]) }, KEY)).toBe(false);
  });
  it("is false for a null actor, an empty actor and an unreadable shape", () => {
    expect(hasQuickenedBy(null, KEY)).toBe(false);
    expect(hasQuickenedBy({}, KEY)).toBe(false);
    expect(hasQuickenedBy({ itemTypes: { effect: null } }, KEY)).toBe(false);
    expect(hasQuickenedBy({ itemTypes: { effect: [eff(KEY)] } }, undefined)).toBe(false);
  });
});

describe("alreadyQuickened", () => {
  it("true for a restricted-Quickened effect of any source (one-shot or recurring)", () => {
    expect(alreadyQuickened({ itemTypes: { effect: [{ flags: { [MODULE]: { restrictedQuickened: { restrictTo: ["step"], round: 3 } } } }] } })).toBe(true);
    expect(alreadyQuickened({ itemTypes: { effect: [{ flags: { [MODULE]: { restrictedQuickened: { restrictTo: [], restrictToActions: ["x"], recurring: true } } } }] } })).toBe(true);
    expect(alreadyQuickened({ itemTypes: { effect: [eff(KEY, { restrictedQuickened: { restrictTo: ["strike", "stride"], recurring: true } })] } })).toBe(true);
  });
  it("true for the plain quickened condition, from an Array or a Collection of conditions", () => {
    expect(alreadyQuickened({ conditions: [{ slug: "quickened" }] })).toBe(true);
    expect(alreadyQuickened({ conditions: new Map([["id1", { slug: "quickened" }]]) })).toBe(true);
    expect(alreadyQuickened({ conditions: { bySlug: (s) => (s === "quickened" ? [{ slug: s }] : []), [Symbol.iterator]: () => [][Symbol.iterator]() } })).toBe(true);
  });
  it("false for other conditions, other effects, a null actor or an empty one", () => {
    expect(alreadyQuickened({ conditions: [{ slug: "grabbed" }], itemTypes: { effect: [{ flags: {} }, eff(KEY)] } })).toBe(false);
    expect(alreadyQuickened(null)).toBe(false);
    expect(alreadyQuickened({})).toBe(false);
  });
});
