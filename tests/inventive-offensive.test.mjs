// #3360: how Inventive Offensive ends. Live shapes: an unlinked NPC actor whose `itemTypes.effect` is an Array, the effect carrying
// `flags.pf2e.rulesSelections.inventiveOffensiveWeapon` (the weapon's item id), a pf2e damage card with `flags.pf2e.context.type "damage-roll"`
// and `flags.pf2e.origin.item` the weapon's UUID.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  inventiveEffectsOf,
  chosenWeaponId,
  weaponIdOfCard,
  endOnDamage,
  endOnUnwield,
  replacePrevious,
  registerInventiveOffensiveHooks,
} from "../scripts/inventive-offensive.mjs";

const GM = { isGm: () => true };
let n = 0;
const effect = (weaponId, over = {}) => {
  const e = { id: `e${++n}`, type: "effect", name: "Effect: Inventive Offensive", system: { slug: "effect-inventive-offensive" }, flags: { pf2e: { rulesSelections: { inventiveOffensiveWeapon: weaponId } } }, ...over };
  e.delete = vi.fn(async () => {});
  return e;
};
const other = () => ({ id: "x", type: "effect", name: "Effect: Rage", system: { slug: "effect-rage" }, flags: {}, delete: vi.fn() });
const actorOf = (...effects) => ({ id: "a1", type: "npc", itemTypes: { effect: effects }, items: effects });
const card = (weaponId, over = {}) => ({
  id: `m${++n}`,
  flags: { pf2e: { context: { type: "damage-roll", options: ["item:type:weapon"] }, origin: { actor: "Actor.a1", item: `Actor.a1.Item.${weaponId}` } } },
  ...over,
});

describe("readers", () => {
  it("finds only Inventive Offensive effects, by slug or by name (the pack JSON has no system.slug)", () => {
    const a = effect("w1");
    const byName = effect("w1", { system: {}, name: "Effect: Inventive Offensive" });
    expect(inventiveEffectsOf(actorOf(a, other(), byName))).toEqual([a, byName]);
    expect(inventiveEffectsOf(null)).toEqual([]);
    expect(inventiveEffectsOf({ items: [a, other()] })).toEqual([a]); // a stub with no itemTypes
  });
  it("chosenWeaponId reads flags.pf2e.rulesSelections, falling back to the flags.system mirror", () => {
    expect(chosenWeaponId(effect("w1"))).toBe("w1");
    expect(chosenWeaponId({ flags: { system: { rulesSelections: { inventiveOffensiveWeapon: "w2" } } } })).toBe("w2");
    expect(chosenWeaponId({ flags: {} })).toBeNull();
  });
  it("weaponIdOfCard reads message.item, else the origin item UUID", () => {
    expect(weaponIdOfCard({ item: { id: "w3" } })).toBe("w3");
    expect(weaponIdOfCard(card("w4"))).toBe("w4");
    expect(weaponIdOfCard({ flags: { pf2e: {} } })).toBeNull();
  });
});

describe("endOnDamage", () => {
  it("a damage card from the chosen weapon deletes the effect", async () => {
    const e = effect("w1");
    expect(await endOnDamage(card("w1"), { ...GM, attackerOf: () => actorOf(e) })).toBe(1);
    expect(e.delete).toHaveBeenCalledTimes(1);
  });
  it("another weapon's card leaves it", async () => {
    const e = effect("w1");
    expect(await endOnDamage(card("w2"), { ...GM, attackerOf: () => actorOf(e) })).toBe(0);
    expect(e.delete).not.toHaveBeenCalled();
  });
  it("an attack card with no damage (a miss) leaves it", async () => {
    const e = effect("w1");
    const attack = card("w1", { flags: { pf2e: { context: { type: "attack-roll" }, origin: { item: "Actor.a1.Item.w1" } } } });
    expect(await endOnDamage(attack, { ...GM, attackerOf: () => actorOf(e) })).toBe(0);
    expect(e.delete).not.toHaveBeenCalled();
  });
  it("each card is handled once, and only on the active GM client", async () => {
    const e = effect("w1");
    const m = card("w1");
    expect(await endOnDamage(m, { isGm: () => false, attackerOf: () => actorOf(e) })).toBe(0);
    expect(await endOnDamage(m, { ...GM, attackerOf: () => actorOf(e) })).toBe(1);
    expect(await endOnDamage(m, { ...GM, attackerOf: () => actorOf(effect("w1")) })).toBe(0); // same message id again
  });
  it("a throwing attacker lookup never throws out", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await endOnDamage(card("w1"), { ...GM, attackerOf: () => { throw new Error("x"); } })).toBe(0);
    err.mockRestore();
  });
});

describe("endOnUnwield", () => {
  const weapon = (actor, id = "w1") => ({ id, type: "weapon", actor });
  it("carryType leaving held, or handsHeld falling to 0, deletes it (nested and flattened diffs)", async () => {
    for (const changes of [
      { system: { equipped: { carryType: "stowed" } } },
      { system: { equipped: { carryType: "dropped", handsHeld: 0 } } },
      { system: { equipped: { handsHeld: 0 } } },
      { "system.equipped.carryType": "worn" },
    ]) {
      const e = effect("w1");
      expect(await endOnUnwield(weapon(actorOf(e)), changes, GM), JSON.stringify(changes)).toBe(1);
      expect(e.delete).toHaveBeenCalledTimes(1);
    }
  });
  it("an unrelated change, a re-grip to held, or a switch to two hands leaves it", async () => {
    for (const changes of [{ name: "Sword" }, { system: { equipped: { carryType: "held", handsHeld: 2 } } }, { system: { equipped: { handsHeld: 1 } } }, { system: { quantity: 2 } }]) {
      const e = effect("w1");
      expect(await endOnUnwield(weapon(actorOf(e)), changes, GM), JSON.stringify(changes)).toBe(0);
      expect(e.delete).not.toHaveBeenCalled();
    }
  });
  it("a different weapon being stowed leaves it; a non-weapon item is ignored", async () => {
    const e = effect("w1");
    expect(await endOnUnwield(weapon(actorOf(e), "w2"), { system: { equipped: { carryType: "stowed" } } }, GM)).toBe(0);
    expect(await endOnUnwield({ id: "w1", type: "armor", actor: actorOf(e) }, { system: { equipped: { carryType: "stowed" } } }, GM)).toBe(0);
    expect(e.delete).not.toHaveBeenCalled();
  });
  it("only on the active GM client", async () => {
    const e = effect("w1");
    expect(await endOnUnwield(weapon(actorOf(e)), { system: { equipped: { carryType: "stowed" } } }, { isGm: () => false })).toBe(0);
  });
});

describe("replacePrevious", () => {
  it("deletes the older effect and keeps the new one; other effects stay", async () => {
    const older = effect("w1");
    const fresh = effect("w2");
    const rage = other();
    expect(await replacePrevious(actorOf(older, fresh, rage), fresh.id, GM)).toBe(1);
    expect(older.delete).toHaveBeenCalledTimes(1);
    expect(fresh.delete).not.toHaveBeenCalled();
    expect(rage.delete).not.toHaveBeenCalled();
  });
  it("a first use deletes nothing", async () => {
    const fresh = effect("w1");
    expect(await replacePrevious(actorOf(fresh), fresh.id, GM)).toBe(0);
  });
});

describe("registerInventiveOffensiveHooks", () => {
  beforeEach(() => { delete globalThis.Hooks; });
  it("registers createChatMessage, updateItem and createItem; the createItem hook ignores other items", () => {
    const on = vi.fn();
    globalThis.Hooks = { on };
    registerInventiveOffensiveHooks();
    expect(on.mock.calls.map((c) => c[0]).sort()).toEqual(["createChatMessage", "createItem", "updateItem"]);
    const createItem = on.mock.calls.find((c) => c[0] === "createItem")[1];
    expect(() => createItem({ type: "weapon" })).not.toThrow();
    delete globalThis.Hooks;
  });
});
