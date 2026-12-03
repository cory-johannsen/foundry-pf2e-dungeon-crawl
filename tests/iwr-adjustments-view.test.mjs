import { describe, it, expect } from "vitest";
import { applyViewAdjustments, iwrShapeOk } from "../scripts/iwr-adjustments.mjs";

const res = (type, value, exceptions = []) => ({ type, value, exceptions, doubleVs: [] });
const actorWith = ({ resistances = [], weaknesses = [], immunities = [], type = "npc" } = {}) => ({ type, attributes: { resistances, weaknesses, immunities } });
const cut = (amount, types = "all", extra = {}) => ({ source: "T", stackKey: "t", kind: "resistanceReduction", amount, types, ...extra });

describe("applyViewAdjustments (#1052)", () => {
  it("reduces partially and restores the value", () => {
    const fire = res("fire", 10);
    const actor = actorWith({ resistances: [fire] });
    const { restore, changes } = applyViewAdjustments(actor, [cut(5)]);
    expect(fire.value).toBe(5);
    expect(changes).toEqual([{ kind: "resistanceReduction", type: "fire", from: 10, to: 5 }]);
    restore();
    expect(fire.value).toBe(10);
    expect(actor.attributes.resistances).toEqual([fire]);
  });
  it("removes an entry reduced to zero and restores the same object with its exceptions, in order", () => {
    const fire = res("fire", 10, ["magical"]);
    const cold = res("cold", 20);
    const phys = res("physical", 5);
    const actor = actorWith({ resistances: [fire, cold, phys] });
    const { restore, changes } = applyViewAdjustments(actor, [cut(10)]);
    expect(actor.attributes.resistances).toEqual([cold]);
    expect(changes[0]).toEqual({ kind: "resistanceReduction", type: "fire", from: 10, to: 0 });
    restore();
    expect(actor.attributes.resistances[0]).toBe(fire);
    expect(actor.attributes.resistances).toEqual([fire, cold, phys]);
    expect(actor.attributes.resistances[0].exceptions).toEqual(["magical"]);
    expect([fire.value, cold.value, phys.value]).toEqual([10, 20, 5]);
  });
  it("types: [fire] leaves cold untouched", () => {
    const fire = res("fire", 10);
    const cold = res("cold", 10);
    const actor = actorWith({ resistances: [fire, cold] });
    applyViewAdjustments(actor, [cut(4, ["fire"])]);
    expect([fire.value, cold.value]).toEqual([6, 10]);
  });
  it("ignores an immunity and restores it in order", () => {
    const a = { type: "fire" };
    const b = { type: "poison" };
    const c = { type: "mental" };
    const actor = actorWith({ immunities: [a, b, c] });
    const { restore } = applyViewAdjustments(actor, [{ source: "T", stackKey: "i", kind: "immunityIgnore", types: ["poison"] }]);
    expect(actor.attributes.immunities).toEqual([a, c]);
    restore();
    expect(actor.attributes.immunities).toEqual([a, b, c]);
    expect(actor.attributes.immunities[1]).toBe(b);
  });
  it("adds a synthetic weakness and removes it again", () => {
    const actor = actorWith({ weaknesses: [{ type: "fire", value: 5 }] });
    const { restore, changes } = applyViewAdjustments(actor, [{ source: "T", stackKey: "w", kind: "weaknessAdd", type: "cold", amount: 5, types: "all" }]);
    expect(actor.attributes.weaknesses).toHaveLength(2);
    expect(actor.attributes.weaknesses[1]).toMatchObject({ type: "cold", value: 5 });
    expect(changes).toEqual([{ kind: "weaknessAdd", type: "cold", from: 0, to: 5 }]);
    restore();
    expect(actor.attributes.weaknesses).toEqual([{ type: "fire", value: 5 }]);
  });
  it("a duck-typed synthetic weakness matches its damage type for the system's test()", () => {
    const actor = actorWith();
    applyViewAdjustments(actor, [{ source: "T", stackKey: "w", kind: "weaknessAdd", type: "cold", amount: 5, types: "all" }]);
    const w = actor.attributes.weaknesses[0];
    expect(w.test(new Set(["damage", "damage:type:cold"]))).toBe(true);
    expect(w.test(new Set(["damage", "damage:type:fire"]))).toBe(false);
  });
  it("restore twice is safe", () => {
    const fire = res("fire", 10);
    const actor = actorWith({ resistances: [fire] });
    const { restore } = applyViewAdjustments(actor, [cut(10)]);
    restore();
    fire.value = 7; // a later legitimate change must not be clobbered by a second restore
    restore();
    expect(fire.value).toBe(7);
    expect(actor.attributes.resistances).toEqual([fire]);
  });
  it("is a no-op for a shape-broken actor, no adjustments or no resistances", () => {
    const broken = { attributes: { weaknesses: [], immunities: [] } };
    expect(iwrShapeOk(broken)).toBe(false);
    expect(applyViewAdjustments(broken, [cut(5)]).changes).toEqual([]);
    expect(() => applyViewAdjustments(broken, [cut(5)]).restore()).not.toThrow();
    expect(applyViewAdjustments(null, [cut(5)]).changes).toEqual([]);
    expect(applyViewAdjustments(actorWith(), [cut(5)]).changes).toEqual([]);
    expect(applyViewAdjustments(actorWith({ resistances: [res("fire", 3)] }), []).changes).toEqual([]);
  });
  it("does not apply creature-only adjustments to a hazard", () => {
    const fire = res("fire", 10);
    const hazard = actorWith({ resistances: [fire], type: "hazard" });
    applyViewAdjustments(hazard, [cut(5, "all", { appliesTo: "creatures" })]);
    expect(fire.value).toBe(10);
  });
  it("restores a partial change if applying throws", () => {
    const fire = res("fire", 10);
    const actor = actorWith({ resistances: [fire] });
    const boom = { source: "T", stackKey: "w", kind: "weaknessAdd", type: "cold", amount: 1, types: "all" };
    Object.defineProperty(actor.attributes.weaknesses, "push", {
      value() {
        throw new Error("x");
      },
    });
    expect(() => applyViewAdjustments(actor, [cut(5), boom])).toThrow("x");
    expect(fire.value).toBe(10);
    expect(actor.attributes.resistances).toEqual([fire]);
  });
});
