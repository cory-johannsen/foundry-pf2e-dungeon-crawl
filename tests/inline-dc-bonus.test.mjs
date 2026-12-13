import { describe, it, expect } from "vitest";
import { inlineDcBonus, INLINE_DC_UNROUTED } from "../scripts/inline-dc-bonus.mjs";
import { SHOUT_EFFECT, liveRule } from "./helpers/troop-defence-fixture.mjs";

// #2270: the pure inline-DC reader. The compendium effect carries FlatModifier rules on `<ability-slug>-inline-dc` selectors that the module's
// description-text DC readers never saw.
const eff = (rules, extra = {}) => ({ type: "effect", system: { rules }, ...extra });
const actorWith = (...effects) => ({ itemTypes: { effect: effects }, items: effects });
const REAL_RULES = SHOUT_EFFECT.system.rules;

describe("inlineDcBonus (#2270)", () => {
  it("is 0 with no effects, no actor or no rule", () => {
    expect(inlineDcBonus(null, "fire-crossbows")).toBe(0);
    expect(inlineDcBonus(actorWith(), "fire-crossbows")).toBe(0);
    expect(inlineDcBonus(actorWith(eff([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }])), "fire-crossbows")).toBe(0);
  });
  it("reads the real Commanding Shout rules: +2 for both abilities (Array selector), 0 for others; saving-throw rule is not a DC", () => {
    const a = actorWith(eff(REAL_RULES.map(liveRule)));
    expect(inlineDcBonus(a, "fire-crossbows")).toBe(2);
    expect(inlineDcBonus(a, "raise-swords")).toBe(2);
    expect(inlineDcBonus(a, "wallow")).toBe(0);
  });
  it("reads a string selector as well as an Array one", () => {
    const rule = { key: "FlatModifier", selector: "fire-crossbows-inline-dc", value: 3 };
    expect(inlineDcBonus(actorWith(eff([rule])), "fire-crossbows")).toBe(3);
    expect(inlineDcBonus(actorWith(eff([{ ...rule, selector: ["x", "fire-crossbows-inline-dc"] }])), "fire-crossbows")).toBe(3);
  });
  it("untyped bonuses from separate effects stack; same-typed bonuses do not (PF2e: only the highest of a type counts)", () => {
    const untyped = (v) => eff([{ key: "FlatModifier", selector: "x-inline-dc", value: v }]);
    expect(inlineDcBonus(actorWith(untyped(2), untyped(1)), "x")).toBe(3);
    const typed = (v) => eff([{ key: "FlatModifier", selector: "x-inline-dc", type: "status", value: v }]);
    expect(inlineDcBonus(actorWith(typed(2), typed(1)), "x")).toBe(2);
  });
  it("fails closed: ignored rules, predicated rules, non-numeric values and other rule keys count for nothing", () => {
    const rule = { key: "FlatModifier", selector: "x-inline-dc", value: 2 };
    expect(inlineDcBonus(actorWith(eff([{ ...rule, ignored: true }])), "x")).toBe(0);
    expect(inlineDcBonus(actorWith(eff([{ ...rule, predicate: ["self:armor"] }])), "x")).toBe(0);
    expect(inlineDcBonus(actorWith(eff([{ ...rule, value: "@actor.level" }])), "x")).toBe(0);
    expect(inlineDcBonus(actorWith(eff([{ ...rule, key: "Note" }])), "x")).toBe(0);
    expect(inlineDcBonus(actorWith(eff([{ ...rule, predicate: [] }])), "x")).toBe(2);
  });
  it("only effect items count, and a malformed rules list never throws", () => {
    expect(inlineDcBonus({ itemTypes: { effect: [{ system: { rules: "nope" } }, null, {}] } }, "x")).toBe(0);
  });
  it("records the abilities no executor can route, with the reason", () => {
    expect(INLINE_DC_UNROUTED.map((r) => r.slug)).toEqual(["raise-swords"]);
    expect(INLINE_DC_UNROUTED[0].reason.length).toBeGreaterThan(40);
  });
});
