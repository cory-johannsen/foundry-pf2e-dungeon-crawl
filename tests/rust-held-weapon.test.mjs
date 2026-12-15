import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyPassiveEquipmentRiders } from "../scripts/strike-equipment-riders.mjs";
import { packWeapon } from "./helpers-pack-weapon.mjs";

// #2829: Rust (pf2e 8.7.2 Rust Monster text) against a HELD weapon whose pack
// HP is 0/0. Real pack weapons, live shape; the Rust text is the real one.
const data = checkPf2eDataDir();
const available = data.ok === true;

function rustMonster() {
  const json = JSON.parse(readFileSync(join(data.packsDir, "pathfinder-bestiary/rust-monster.json"), "utf8"));
  const rust = json.items.find((i) => i.name === "Rust");
  return { name: "Rust Monster", actor: { name: "Rust Monster", itemTypes: { action: [{ name: "Rust", type: "action", system: { description: { value: rust.system.description.value } } }] } } };
}
const antenna = { label: "Antenna", slug: "antenna", item: { slug: "antenna", name: "Antenna", isMelee: true, isRanged: false } };

let created;
beforeEach(() => {
  created = [];
  globalThis.ChatMessage = { create: vi.fn(async (m) => created.push(m)), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.Roll = class {
    constructor(f) {
      this.formula = f;
    }
    async evaluate() {
      this.total = 7;
      return this;
    }
  };
  globalThis.CONFIG = { Dice: { rolls: [] } };
});

const targetOf = (...items) => ({ name: "Fighter", actor: { wornArmor: null, heldShield: null, items } });
const rust = (target, outcome = "success", ctx = { strike: antenna, damageRoll: { total: 9 } }, combat = {}) =>
  applyPassiveEquipmentRiders(combat, rustMonster(), target, outcome, ctx);

describe.skipIf(!available)("Rust vs a held weapon (#2829)", () => {
  it("a held longsword takes 2d6 ignoring Hardness: HP 20 -> 13, and the back-filled stats persist", async () => {
    const sword = packWeapon("longsword");
    const lines = await rust(targetOf(sword));
    expect(sword.update).toHaveBeenCalledTimes(1);
    expect(sword.update).toHaveBeenCalledWith({ "system.hp.value": 13, "system.hp.max": 20, "system.hardness": 5 });
    expect(lines[0]).toContain("Longsword");
    expect(lines[0]).toContain("13/20 HP");
    expect(sword.system.hp).toMatchObject({ value: 13, max: 20, brokenThreshold: 10 });
    expect(sword.isBroken).toBe(false);
    expect(sword.isDestroyed).toBe(false);
  });

  it("a critical hit doubles it: 20 -> 6", async () => {
    const sword = packWeapon("longsword");
    await rust(targetOf(sword), "criticalSuccess");
    expect(sword.system.hp.value).toBe(6);
    expect(sword.isBroken).toBe(true); // 6 <= BT 10, computed by pf2e from the persisted max
  });

  it("a dagger and the pack's silver dagger are targets", async () => {
    for (const file of ["dagger", "spiral-athame"]) {
      const w = packWeapon(file);
      await rust(targetOf(w));
      expect(w.system.hp.value, file).toBe(13);
    }
  });

  it("a held halberd, spear and maul (metal heads) are targets: 5 / 20 / 10 back-filled, HP 20 -> 13", async () => {
    for (const file of ["halberd", "spear", "maul"]) {
      const w = packWeapon(file);
      await rust(targetOf(w));
      expect(w.update, file).toHaveBeenCalledWith({ "system.hp.value": 13, "system.hp.max": 20, "system.hardness": 5 });
    }
  });

  it("a club, a whip and a bow are not targets", async () => {
    const ws = ["club", "whip", "shortbow"].map((f) => packWeapon(f));
    const lines = await rust(targetOf(...ws));
    for (const w of ws) expect(w.update).not.toHaveBeenCalled();
    expect(lines).toEqual(["Rust: no metal item"]);
  });

  it("a club and a whip are not targets", async () => {
    const club = packWeapon("club");
    const whip = packWeapon("whip");
    const lines = await rust(targetOf(club, whip));
    expect(club.update).not.toHaveBeenCalled();
    expect(whip.update).not.toHaveBeenCalled();
    expect(lines).toEqual(["Rust: no metal item"]);
  });

  it("an unknown material is not a target", async () => {
    const w = packWeapon("club", { material: { type: "mystery-ore", grade: "low" } });
    w.system.baseItem = "no-such-weapon";
    const lines = await rust(targetOf(w));
    expect(w.update).not.toHaveBeenCalled();
    expect(lines).toEqual(["Rust: no metal item"]);
  });

  it("a shoddy longsword has 10 HP, BT 5: one hit (7) leaves 3 and breaks it", async () => {
    const sword = packWeapon("longsword", { shoddy: true });
    await rust(targetOf(sword));
    expect(sword.update).toHaveBeenCalledWith({ "system.hp.value": 3, "system.hp.max": 10, "system.hardness": 5 });
    expect(sword.isBroken).toBe(true);
  });

  it("the second hit continues from the persisted HP (no second back-fill): 13 -> 6", async () => {
    const sword = packWeapon("longsword");
    await rust(targetOf(sword));
    await rust(targetOf(sword));
    expect(sword.update).toHaveBeenLastCalledWith({ "system.hp.value": 6 });
    expect(sword.system.hp.value).toBe(6);
  });

  it("Broken: a hit that reaches HP <= BT breaks it, reported once", async () => {
    const sword = packWeapon("longsword");
    await sword.update({ "system.hp.value": 12, "system.hp.max": 20, "system.hardness": 5 });
    const lines = await rust(targetOf(sword)); // 12 - 7 = 5
    expect(sword.isBroken).toBe(true);
    expect(lines[0]).toContain("broken");
    expect(created[0].content).toContain("broken");
  });

  it("Destroyed: a critical hit that takes the last HP destroys it (HP 0)", async () => {
    const sword = packWeapon("longsword");
    await sword.update({ "system.hp.value": 9, "system.hp.max": 20, "system.hardness": 5 });
    const lines = await rust(targetOf(sword), "criticalSuccess"); // 14 >= 9
    expect(sword.system.hp.value).toBe(0);
    expect(sword.isDestroyed).toBe(true);
    expect(sword.isBroken).toBe(false);
    expect(lines[0]).toContain("destroyed");
  });

  it("Antenna Disarm on a held metal weapon rusts it too", async () => {
    const sword = packWeapon("longsword");
    await rust(targetOf(sword), "success", { trigger: "disarm" });
    expect(sword.system.hp.value).toBe(13);
    const miss = packWeapon("longsword");
    await rust(targetOf(miss), "failure", { trigger: "disarm" });
    expect(miss.update).not.toHaveBeenCalled();
  });

  it("priority holds: worn metal armor with real HP is hit before a held longsword", async () => {
    const armor = { name: "Chain Mail", type: "armor", system: { hp: { value: 60, max: 60, brokenThreshold: 30 }, hardness: 5, baseItem: "chain-mail", material: { type: null }, equipped: { carryType: "worn" } }, isBroken: false, isDestroyed: false, update: vi.fn(async () => {}) };
    const sword = packWeapon("longsword");
    const target = { name: "Fighter", actor: { wornArmor: armor, heldShield: null, items: [armor, sword] } };
    await rust(target);
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 53 });
    expect(sword.update).not.toHaveBeenCalled();
  });

  it("with no armor, a non-metal item and a held longsword: the longsword", async () => {
    const leather = { name: "Leather", type: "armor", system: { hp: { value: 20, max: 20, brokenThreshold: 10 }, hardness: 3, baseItem: "leather-armor", material: { type: null }, equipped: { carryType: "worn" } }, isBroken: false, isDestroyed: false, update: vi.fn(async () => {}) };
    const sword = packWeapon("longsword");
    await rust({ name: "Fighter", actor: { wornArmor: leather, heldShield: null, items: [leather, sword] } });
    expect(leather.update).not.toHaveBeenCalled();
    expect(sword.system.hp.value).toBe(13);
  });

  it("a stowed longsword is not a target", async () => {
    const sword = packWeapon("longsword", { carryType: "stowed", handsHeld: 0 });
    const lines = await rust(targetOf(sword));
    expect(sword.update).not.toHaveBeenCalled();
    expect(lines).toEqual(["Rust: no metal item"]);
  });

  it("an unattended metal weapon on a loot token takes the damage automatically", async () => {
    const G = 100;
    const sword = packWeapon("longsword", { carryType: "carried", handsHeld: 0, name: "Dropped Sword" });
    const tok = (gx, actor) => ({ x: gx * G, y: 0, width: 1, height: 1, actor });
    const combat = { scene: { grid: { size: G, distance: 5 }, tokens: [tok(1, { type: "loot", name: "Pile", items: [sword] })] } };
    const attacker = { ...rustMonster(), token: tok(0, { type: "npc" }) };
    const dist = (a, b, g) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / g;
    await applyPassiveEquipmentRiders(combat, attacker, targetOf(), "success", { strike: antenna, damageRoll: { total: 9 }, reachSquares: 1, distanceSquares: dist });
    expect(sword.system.hp.value).toBe(13);
    expect(sword.system.hp.max).toBe(20);
  });

  it("a weapon with real HP keeps it (no back-fill write)", async () => {
    const sword = packWeapon("longsword");
    sword.system.hp = { value: 30, max: 30, brokenThreshold: 15 };
    await rust(targetOf(sword));
    expect(sword.update).toHaveBeenCalledWith({ "system.hp.value": 23 });
  });
});
