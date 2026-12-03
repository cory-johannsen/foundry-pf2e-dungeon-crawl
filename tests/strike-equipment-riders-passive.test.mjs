import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyPassiveEquipmentRiders, collectUnattendedMetalItems } from "../scripts/strike-equipment-riders.mjs";

let created;
beforeEach(() => {
  created = [];
  globalThis.ChatMessage = { create: vi.fn(async (d) => created.push(d)), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.Roll = class {
    constructor(f) {
      this.formula = f;
    }
    async evaluate() {
      this.total = 7; // 2d6 -> 7
      return this;
    }
  };
  class DamageRoll {
    constructor(f) {
      this.formula = f;
    }
    async evaluate() {
      this.total = 12;
      return this;
    }
  }
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
});

function live({ hp = 18, hardness = 5, name = "Item", baseItem = null, raised, broken = false } = {}) {
  const system = { hp: { value: hp, max: 20, brokenThreshold: 10 }, hardness, baseItem, material: { type: null } };
  return { name, system, isBroken: broken, isDestroyed: false, isRaised: raised, update: vi.fn(async (d) => (system.hp.value = d["system.hp.value"])) };
}
const npc = (...names) => ({ actor: { name: "NPC", itemTypes: { action: names.map((name) => ({ name })) } }, name: "NPC" });
const meleeStrike = { item: { isMelee: true }, label: "Fist" };
const rangedStrike = { item: { isMelee: false, isRanged: true }, label: "Bow" };
const dmg = (total) => ({ total });

describe("Destructive Strike (#979)", () => {
  it("breaks the raised shield instead of the armor on a critical hit", async () => {
    const armor = live({ name: "Chain Mail", baseItem: "chain-mail" });
    const shield = live({ name: "Steel Shield", raised: true, hardness: 20 });
    const target = { name: "Paladin", actor: { wornArmor: armor, heldShield: shield } };
    const lines = await applyPassiveEquipmentRiders({}, npc("Destructive Strike"), target, "criticalSuccess", { strike: meleeStrike, damageRoll: dmg(10) });
    expect(shield.update).toHaveBeenCalledWith({ "system.hp.value": 10 });
    expect(armor.update).not.toHaveBeenCalled();
    expect(lines[0]).toContain("Destructive Strike");
  });
  it("breaks the armor when there is no raised shield", async () => {
    const armor = live({ name: "Chain Mail" });
    const shield = live({ raised: false });
    const target = { actor: { wornArmor: armor, heldShield: shield } };
    await applyPassiveEquipmentRiders({}, npc("Destructive Strike"), target, "criticalSuccess", { strike: meleeStrike, damageRoll: dmg(10) });
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 10 });
    expect(shield.update).not.toHaveBeenCalled();
  });
  it("does nothing on a normal hit or a miss", async () => {
    const armor = live();
    const target = { actor: { wornArmor: armor } };
    for (const outcome of ["success", "failure", "criticalFailure"]) {
      await applyPassiveEquipmentRiders({}, npc("Destructive Strike"), target, outcome, { strike: meleeStrike, damageRoll: dmg(10) });
    }
    expect(armor.update).not.toHaveBeenCalled();
  });
  it("does nothing for an NPC without the ability", async () => {
    const armor = live();
    await applyPassiveEquipmentRiders({}, npc("Something Else"), { actor: { wornArmor: armor } }, "criticalSuccess", { strike: meleeStrike, damageRoll: dmg(10) });
    expect(armor.update).not.toHaveBeenCalled();
  });
  it("fires identically for any caller of the seam (bundle, reaction, movement Strikes)", async () => {
    // The seam is one function; every module Strike path calls it with the
    // same arguments, so the result cannot depend on the caller.
    for (const strike of [meleeStrike, { item: { isMelee: true }, label: "Reaction Strike" }, { label: "movement strike" }]) {
      const armor = live();
      await applyPassiveEquipmentRiders({}, npc("Destructive Strike"), { actor: { wornArmor: armor } }, "criticalSuccess", { strike, damageRoll: dmg(5) });
      expect(armor.update).toHaveBeenCalledTimes(1);
    }
  });
});

describe("Armor-Rending Strikes (#979)", () => {
  it("deals the same damage to the armor on a critical melee hit, bypassing Hardness below 10", async () => {
    const armor = live({ hp: 20, hardness: 8 });
    await applyPassiveEquipmentRiders({}, npc("Armor-Rending Strikes"), { actor: { wornArmor: armor } }, "criticalSuccess", { strike: meleeStrike, damageRoll: dmg(14) });
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 6 });
  });
  it("reduces damage only by Hardness above 10", async () => {
    const armor = live({ hp: 20, hardness: 14 });
    await applyPassiveEquipmentRiders({}, npc("Armor-Rending Strikes"), { actor: { wornArmor: armor } }, "criticalSuccess", { strike: meleeStrike, damageRoll: dmg(14) });
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 10 });
  });
  it("ignores a ranged critical hit and a non-critical melee hit", async () => {
    const armor = live();
    const target = { actor: { wornArmor: armor } };
    await applyPassiveEquipmentRiders({}, npc("Armor-Rending Strikes"), target, "criticalSuccess", { strike: rangedStrike, damageRoll: dmg(14) });
    await applyPassiveEquipmentRiders({}, npc("Armor-Rending Strikes"), target, "success", { strike: meleeStrike, damageRoll: dmg(14) });
    expect(armor.update).not.toHaveBeenCalled();
  });
});

describe("Sunder Objects (#979)", () => {
  it("adds 2d10 only against a hazard/object target", async () => {
    const applyDamage = vi.fn(async () => {});
    const object = { name: "Barricade", token: {}, actor: { type: "hazard", applyDamage } };
    const person = { name: "Fighter", token: {}, actor: { type: "character", applyDamage: vi.fn() } };
    const regent = npc("Sunder Objects");
    const lines = await applyPassiveEquipmentRiders({}, regent, object, "success", { strike: meleeStrike, damageRoll: dmg(10) });
    await applyPassiveEquipmentRiders({}, regent, person, "success", { strike: meleeStrike, damageRoll: dmg(10) });
    expect(applyDamage).toHaveBeenCalledTimes(1);
    expect(applyDamage.mock.calls[0][0].damage.formula).toBe("2d10[untyped]");
    expect(person.actor.applyDamage).not.toHaveBeenCalled();
    expect(lines[0]).toContain("Sunder Objects");
  });
  it("needs the Strike to have damaged the object", async () => {
    const applyDamage = vi.fn();
    await applyPassiveEquipmentRiders({}, npc("Sunder Objects"), { actor: { type: "hazard", applyDamage } }, "failure", { strike: meleeStrike, damageRoll: null });
    expect(applyDamage).not.toHaveBeenCalled();
  });
});

describe("Rust (#979)", () => {
  const tongue = { label: "Tongue", item: { slug: "tongue", isMelee: true } };
  it("damages metal armor ignoring Hardness on a tongue Strike hit", async () => {
    const armor = live({ name: "Chain Mail", baseItem: "chain-mail", hp: 20, hardness: 20 });
    const lines = await applyPassiveEquipmentRiders({}, npc("Rust"), { actor: { wornArmor: armor } }, "success", { strike: tongue, damageRoll: dmg(5) });
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 13 }); // 2d6 = 7, Hardness ignored
    expect(lines[0]).toContain("Rust");
  });
  it("doubles on a critical hit", async () => {
    const armor = live({ baseItem: "chain-mail", hp: 20 });
    await applyPassiveEquipmentRiders({}, npc("Rust"), { actor: { wornArmor: armor } }, "criticalSuccess", { strike: tongue, damageRoll: dmg(5) });
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 6 });
  });
  it("skips non-metal armor and falls to a metal shield (raised or not)", async () => {
    const armor = live({ baseItem: "leather-armor" });
    const shield = live({ baseItem: "steel-shield", raised: false, hp: 20 });
    await applyPassiveEquipmentRiders({}, npc("Rust"), { actor: { wornArmor: armor, heldShield: shield } }, "success", { strike: tongue, damageRoll: dmg(5) });
    expect(armor.update).not.toHaveBeenCalled();
    expect(shield.update).toHaveBeenCalledWith({ "system.hp.value": 13 });
  });
  it("ignores a non-tongue Strike and a miss, and fires on a Disarm success", async () => {
    const armor = live({ baseItem: "chain-mail", hp: 20 });
    const target = { actor: { wornArmor: armor } };
    await applyPassiveEquipmentRiders({}, npc("Rust"), target, "success", { strike: meleeStrike, damageRoll: dmg(5) });
    await applyPassiveEquipmentRiders({}, npc("Rust"), target, "failure", { strike: tongue });
    expect(armor.update).not.toHaveBeenCalled();
    await applyPassiveEquipmentRiders({}, npc("Rust"), target, "success", { trigger: "disarm" });
    expect(armor.update).toHaveBeenCalledTimes(1);
  });
});

describe("seam robustness (#979)", () => {
  it("never throws, and one failing rider does not block another", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const armor = live({ baseItem: "chain-mail", hp: 20 });
    armor.update = vi.fn(async () => {
      throw new Error("denied");
    });
    const both = npc("Destructive Strike", "Armor-Rending Strikes");
    const lines = await applyPassiveEquipmentRiders({}, both, { actor: { wornArmor: armor } }, "criticalSuccess", { strike: meleeStrike, damageRoll: dmg(14) });
    expect(Array.isArray(lines)).toBe(true);
    expect(armor.update).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe("collectUnattendedMetalItems (#1051)", () => {
  const G = 100;
  const lootItem = (name, max = 20, baseItem = "longsword") => ({
    name,
    type: "weapon",
    isBroken: false,
    isDestroyed: false,
    system: { hp: { value: max, max }, hardness: 0, baseItem, material: { type: null } },
  });
  const tok = (gx, gy, actor) => ({ x: gx * G, y: gy * G, width: 1, height: 1, actor });
  const lootTok = (gx, gy, ...items) => tok(gx, gy, { type: "loot", items });
  const combatWith = (...tokens) => ({ scene: { grid: { size: G, distance: 5 }, tokens } });
  const attacker = { token: tok(0, 0, { type: "npc" }) };
  const dist = (a, b, g) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / g;

  it("returns only loot tokens within reach; a loot token two squares away is excluded at reach 1", () => {
    const near = lootTok(1, 0, lootItem("Near Sword"));
    const far = lootTok(2, 0, lootItem("Far Sword"));
    const out = collectUnattendedMetalItems(combatWith(near, far), attacker, { reachSquares: 1, distanceSquares: dist });
    expect(out.map((c) => c.snapshot.live.name)).toEqual(["Near Sword"]);
    expect(out[0]).toMatchObject({ role: "other", unattended: true });
  });
  it("a longer reach includes the farther loot", () => {
    const far = lootTok(2, 0, lootItem("Far Sword"));
    const out = collectUnattendedMetalItems(combatWith(far), attacker, { reachSquares: 2, distanceSquares: dist });
    expect(out).toHaveLength(1);
  });
  it("ignores non-loot actor tokens and non-metal loot", () => {
    const pc = tok(1, 0, { type: "character", items: [lootItem("Held Sword")] });
    const wood = lootTok(0, 1, lootItem("Club", 20, "club"));
    expect(collectUnattendedMetalItems(combatWith(pc, wood), attacker, { distanceSquares: dist })).toEqual([]);
  });
  it("an empty scene or missing scene gives []", () => {
    expect(collectUnattendedMetalItems(combatWith(), attacker, { distanceSquares: dist })).toEqual([]);
    expect(collectUnattendedMetalItems({}, attacker, { distanceSquares: dist })).toEqual([]);
  });
});
