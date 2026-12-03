import { describe, it, expect } from "vitest";
import { itemDamage, itemBreak, resolveEquipmentTarget, resolveEquipmentTargets, chooseEquipmentTarget, unattendedCandidates } from "../scripts/equipment-damage.mjs";

const item = (over = {}) => ({ hp: 10, max: 20, hardness: 5, brokenThreshold: 10, broken: false, destroyed: false, ...over });

describe("itemDamage (#979)", () => {
  it("reduces damage by Hardness normally", () => {
    expect(itemDamage(item(), { amount: 8 })).toMatchObject({ dealt: 3, newHp: 7 });
  });
  it("bypasses Hardness entirely when bypassHardness: true", () => {
    expect(itemDamage(item(), { amount: 8, bypassHardness: true })).toMatchObject({ dealt: 8, newHp: 2 });
  });
  it('bypasses only Hardness above N for "upTo:N" (adamantine-shaped)', () => {
    expect(itemDamage(item({ hardness: 15 }), { amount: 20, bypassHardness: "upTo:10" })).toMatchObject({ dealt: 15, newHp: 0 });
    expect(itemDamage(item({ hardness: 8 }), { amount: 20, bypassHardness: "upTo:10" })).toMatchObject({ dealt: 20, newHp: 0 });
    expect(itemDamage(item({ hardness: 10 }), { amount: 20, bypassHardness: "upTo:10" })).toMatchObject({ dealt: 20 });
  });
  it("applies hardnessReduction (Erosion Aura) before computing dealt damage", () => {
    expect(itemDamage(item({ hardness: 10 }), { amount: 8, hardnessReduction: 10 })).toMatchObject({ dealt: 8 });
    expect(itemDamage(item({ hardness: 12 }), { amount: 8, hardnessReduction: 10 })).toMatchObject({ dealt: 6 });
  });
  it("floors HP at 0 and reports nowDestroyed", () => {
    expect(itemDamage(item({ hp: 2 }), { amount: 20, bypassHardness: true })).toMatchObject({ newHp: 0, nowDestroyed: true });
  });
  it("reports nowBroken when HP crosses the broken threshold", () => {
    expect(itemDamage(item({ hp: 11 }), { amount: 3, bypassHardness: true })).toMatchObject({ newHp: 8, nowBroken: true, wasBroken: false });
  });
  it("does not re-report nowBroken for an item that was already broken", () => {
    expect(itemDamage(item({ hp: 8, broken: true }), { amount: 3, bypassHardness: true })).toMatchObject({ newHp: 5, nowBroken: false, wasBroken: true });
  });
});

describe("itemBreak (#979)", () => {
  it("sets HP to the broken threshold only when Hardness is at or below the limit", () => {
    expect(itemBreak(item({ hp: 18, hardness: 12 }), { maxHardness: 12 })).toMatchObject({ newHp: 10, nowBroken: true });
    expect(itemBreak(item({ hp: 18, hardness: 13 }), { maxHardness: 12 })).toMatchObject({ newHp: 18, nowBroken: false });
  });
  it("leaves an already-broken item unchanged", () => {
    expect(itemBreak(item({ hp: 5, broken: true }), { maxHardness: 20 })).toMatchObject({ newHp: 5, wasBroken: true, nowBroken: false });
  });
  it("breaks regardless of Hardness when no limit is given (Destructive Strike)", () => {
    expect(itemBreak(item({ hp: 18, hardness: 30 }), {})).toMatchObject({ newHp: 10, nowBroken: true });
  });
});

describe("resolveEquipmentTarget (#979)", () => {
  const live = (hp, hardness, extra = {}) => ({ system: { hp: { value: hp, max: 20, brokenThreshold: 10 }, hardness }, ...extra });
  it("returns the worn armor and the held shield only when raised, from the live item", () => {
    const actor = { wornArmor: live(10, 5), heldShield: live(15, 8, { isRaised: true }) };
    const result = resolveEquipmentTarget(actor);
    expect(result.armor).toMatchObject({ hp: 10, hardness: 5, max: 20 });
    expect(result.shield).toMatchObject({ hp: 15, hardness: 8 });
    expect(result.armor.live).toBe(actor.wornArmor);
  });
  it("omits the shield when it is not raised", () => {
    const actor = { wornArmor: null, heldShield: { isRaised: false } };
    expect(resolveEquipmentTarget(actor)).toEqual({ armor: null, shield: null });
  });
  it("includes an unraised shield when asked (Rust, Rending)", () => {
    const actor = { heldShield: live(15, 8, { isRaised: false }) };
    expect(resolveEquipmentTarget(actor).shield).toBeNull();
    expect(resolveEquipmentTarget(actor, { anyShield: true }).shield).toMatchObject({ hp: 15 });
  });
  it("skips an item with unreadable or zero-max HP rather than guessing", () => {
    expect(resolveEquipmentTarget({ wornArmor: { system: {} } }).armor).toBeNull();
    expect(resolveEquipmentTarget({ wornArmor: { system: { hp: { value: 0, max: 0 }, hardness: 0 } } }).armor).toBeNull();
  });
  it("reads broken and destroyed state from the live item", () => {
    const armor = live(5, 5, { isBroken: true, isDestroyed: false });
    expect(resolveEquipmentTarget({ wornArmor: armor }).armor).toMatchObject({ broken: true, destroyed: false });
  });
});

describe("resolveEquipmentTargets (#1051)", () => {
  const live = (name, over = {}) => ({
    name,
    type: "weapon",
    isBroken: false,
    isDestroyed: false,
    system: { hp: { value: 10, max: 20 }, hardness: 0, equipped: { carryType: "held" }, baseItem: "x" },
    ...over,
  });
  const noHp = (name) => live(name, { system: { hp: { value: 0, max: 0 }, equipped: { carryType: "worn" } } });
  const actor = (over = {}) => ({ wornArmor: null, heldShield: null, items: [], ...over });

  it("lists worn armor, a raised and a lowered held shield, a held weapon and a worn item", () => {
    const armor = live("Plate", { type: "armor", system: { hp: { value: 40, max: 40 }, equipped: { carryType: "worn" } } });
    const sword = live("Sword");
    const amulet = live("Amulet", { type: "equipment", system: { hp: { value: 5, max: 5 }, equipped: { carryType: "worn" } } });
    for (const raised of [true, false]) {
      const shield = live("Shield", { type: "shield", isRaised: raised, system: { hp: { value: 20, max: 20 }, equipped: { carryType: "held" } } });
      const out = resolveEquipmentTargets(actor({ wornArmor: armor, heldShield: shield, items: [armor, shield, sword, amulet] }));
      expect(out.map((c) => [c.role, c.snapshot.live.name])).toEqual([["armor", "Plate"], ["shield", "Shield"], ["weapon", "Sword"], ["other", "Amulet"]]);
    }
  });
  it("excludes stowed/carried items and items with no readable HP", () => {
    const stowed = live("Backpack dagger", { system: { hp: { value: 10, max: 10 }, equipped: { carryType: "stowed" } } });
    const carried = live("Carried", { system: { hp: { value: 10, max: 10 }, equipped: { carryType: "carried" } } });
    const out = resolveEquipmentTargets(actor({ items: [stowed, carried, noHp("Cloth")] }));
    expect(out).toEqual([]);
  });
  it("still lists a broken item (the applier reports already broken)", () => {
    const sword = live("Sword", { isBroken: true });
    const out = resolveEquipmentTargets(actor({ items: [sword] }));
    expect(out).toHaveLength(1);
    expect(out[0].snapshot.broken).toBe(true);
  });
  it("ignores consumables and tolerates a missing actor", () => {
    const potion = live("Potion", { type: "consumable" });
    expect(resolveEquipmentTargets(actor({ items: [potion] }))).toEqual([]);
    expect(resolveEquipmentTargets(null)).toEqual([]);
  });
});

describe("chooseEquipmentTarget (#1051)", () => {
  const cand = (role, name, max = 10, metal = true) => ({ role, snapshot: { live: { name, metal }, max, hp: max } });
  const isMetal = (l) => l.metal === true;
  const pick = (cs, targeting = "metalItem") => chooseEquipmentTarget(cs, { targeting, isMetal })?.snapshot.live.name ?? null;

  it("priority armor > shield > weapon > other", () => {
    const all = [cand("other", "Amulet"), cand("weapon", "Sword"), cand("shield", "Shield"), cand("armor", "Plate")];
    expect(pick(all)).toBe("Plate");
    expect(pick(all.filter((c) => c.role !== "armor"))).toBe("Shield");
    expect(pick(all.filter((c) => c.role === "weapon" || c.role === "other"))).toBe("Sword");
    expect(pick(all.filter((c) => c.role === "other"))).toBe("Amulet");
  });
  it("skips non-metal candidates and returns null when none are metal", () => {
    expect(pick([cand("armor", "Leather", 10, false), cand("weapon", "Sword")])).toBe("Sword");
    expect(pick([cand("armor", "Leather", 10, false), cand("shield", "Wood", 10, false)])).toBeNull();
    expect(pick([])).toBeNull();
  });
  it("breaks ties by highest max HP then name ascending", () => {
    expect(pick([cand("weapon", "B", 10), cand("weapon", "A", 10), cand("weapon", "C", 30)])).toBe("C");
    expect(pick([cand("weapon", "B", 10), cand("weapon", "A", 10)])).toBe("A");
  });
  it('"armor" targeting returns the armor only', () => {
    expect(pick([cand("shield", "S"), cand("weapon", "W")], "armor")).toBeNull();
    expect(pick([cand("shield", "S"), cand("armor", "P", 10, false)], "armor")).toBe("P");
  });
  it('"weapon" targeting returns the best held weapon regardless of metal', () => {
    expect(pick([cand("armor", "P"), cand("weapon", "Club", 10, false), cand("weapon", "Maul", 30, false)], "weapon")).toBe("Maul");
    expect(pick([cand("armor", "P")], "weapon")).toBeNull();
  });
});

describe("unattendedCandidates (#1051)", () => {
  const lootItem = (name, max, { metal = true, hp = max, type = "weapon" } = {}) => ({
    name,
    type,
    metal,
    isBroken: false,
    isDestroyed: false,
    system: { hp: { value: hp, max }, hardness: 0 },
  });
  const isMetal = (i) => i.metal === true;
  const loot = (...items) => ({ type: "loot", items });

  it("keeps only metal items with readable HP, tagged unattended with role other", () => {
    const out = unattendedCandidates([loot(lootItem("Sword", 20), lootItem("Club", 20, { metal: false }), lootItem("Ring", 0))], { isMetal });
    expect(out.map((c) => [c.role, c.unattended, c.snapshot.live.name])).toEqual([["other", true, "Sword"]]);
  });
  it("orders by max HP desc then name asc, across several loot actors", () => {
    const out = unattendedCandidates([loot(lootItem("B", 10), lootItem("A", 10)), loot(lootItem("Z", 30))], { isMetal });
    expect(out.map((c) => c.snapshot.live.name)).toEqual(["Z", "A", "B"]);
  });
  it("returns [] for no loot actors", () => {
    expect(unattendedCandidates([], { isMetal })).toEqual([]);
    expect(unattendedCandidates(null, { isMetal })).toEqual([]);
  });
});
