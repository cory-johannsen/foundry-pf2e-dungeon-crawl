import { describe, it, expect } from "vitest";
import { healApplyArgs } from "../scripts/heal-args.mjs";
import { healingTraitsOf } from "../scripts/cursed-healing.mjs";

// #3228 / #3277: every module heal hands applyDamage its real source item and `item:trait:<t>` roll options, so the cursed-healing wrapper
// (Death Grip's halving, #2763) and the Suspend Soul seam (#2766) can read the healing traits. Live shape: a spell item's `traits` is a Set;
// the compendium shape is `system.traits.value`, an Array. The pf2e 8.7.2 applyDamage accepting `item` and `rollOptions` on a negative amount
// is Task 1 Step 1 of the plan: a read-only live check by the ops-verifier (not run here); the cursed-healing wrapper already reads exactly these keys.
const liveSpell = (traits) => ({ id: "s1", name: "Heal", type: "spell", traits: new Set(traits), system: { traits: { value: [...traits] } } });
const compendiumSpell = (traits) => ({ id: "s2", name: "Heal", type: "spell", system: { traits: { value: [...traits] } } });
const token = { id: "t1" };

describe("healApplyArgs", () => {
  it("a live spell (Set traits) gives a negative damage, the item and item:trait roll options", () => {
    const item = liveSpell(["healing", "vitality", "positive"]);
    const args = healApplyArgs({ amount: 7, token, item });
    expect(args.damage).toBe(-7);
    expect(args.token).toBe(token);
    expect(args.item).toBe(item);
    expect(args.rollOptions).toBeInstanceOf(Set);
    expect([...args.rollOptions].sort()).toEqual(["item:trait:healing", "item:trait:positive", "item:trait:vitality"]);
    expect("skipIWR" in args).toBe(false);
  });
  it("a compendium-shaped item (Array in system.traits.value) gives the same options", () => {
    const args = healApplyArgs({ amount: 4, token, item: compendiumSpell(["healing", "manipulate"]) });
    expect([...args.rollOptions].sort()).toEqual(["item:trait:healing", "item:trait:manipulate"]);
  });
  it("carries skipIWR only when true", () => {
    const item = liveSpell(["healing"]);
    expect(healApplyArgs({ amount: 3, token, item, skipIWR: true }).skipIWR).toBe(true);
    expect("skipIWR" in healApplyArgs({ amount: 3, token, item, skipIWR: false })).toBe(false);
    expect("skipIWR" in healApplyArgs({ amount: 3, token, item })).toBe(false);
  });
  it("with no item, or an item with no readable traits, omits item and rollOptions (never an empty guess)", () => {
    for (const item of [undefined, null, { id: "x", name: "Odd" }, { id: "y", traits: new Set() }, { id: "z", system: { traits: { value: [] } } }]) {
      const args = healApplyArgs({ amount: 5, token, item });
      expect(args, String(item?.id)).toEqual({ damage: -5, token });
      expect("item" in args && "rollOptions" in args).toBe(false);
    }
  });
  it("keeps today's call shape without an item and with skipIWR", () => {
    expect(healApplyArgs({ amount: 5, token, skipIWR: true })).toEqual({ damage: -5, token, skipIWR: true });
  });
  it("throws on a negative, NaN or non-number amount, so a damage call can never pass through it; zero is a no-op heal", () => {
    for (const amount of [-1, NaN, Infinity, "5", null, undefined]) expect(() => healApplyArgs({ amount, token }), String(amount)).toThrow();
    const zero = healApplyArgs({ amount: 0, token });
    expect(Math.abs(zero.damage)).toBe(0);
    expect(Object.is(zero.damage, -0)).toBe(false);
  });
  it("round-trips through healingTraitsOf to the same trait Set", () => {
    const item = liveSpell(["healing", "vitality"]);
    expect([...healingTraitsOf(healApplyArgs({ amount: 2, token, item }))].sort()).toEqual(["healing", "vitality"]);
    expect([...healingTraitsOf(healApplyArgs({ amount: 2, token, item: compendiumSpell(["healing", "manipulate"]) }))].sort()).toEqual(["healing", "manipulate"]);
    expect(healingTraitsOf(healApplyArgs({ amount: 2, token }))).toBeNull(); // no item: today's "could not be read" path
  });
});
