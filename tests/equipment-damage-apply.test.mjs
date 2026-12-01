import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyEquipmentDamage } from "../scripts/strike-equipment-riders.mjs";

let created;
beforeEach(() => {
  created = [];
  globalThis.ChatMessage = {
    create: vi.fn(async (data) => created.push(data)),
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
});

function liveItem({ hp = 10, max = 20, hardness = 5, name = "Chain Mail", broken = false } = {}) {
  const system = { hp: { value: hp, max, brokenThreshold: Math.floor(max / 2) }, hardness };
  return {
    name,
    system,
    isBroken: broken,
    isDestroyed: false,
    update: vi.fn(async (data) => {
      system.hp.value = data["system.hp.value"];
    }),
  };
}

const attacker = { name: "Ankhrav" };

describe("applyEquipmentDamage (#979)", () => {
  it("damages the armor, posts a public line and a GM whisper with the numbers", async () => {
    const armor = liveItem();
    const target = { name: "Fighter", actor: { name: "Fighter", wornArmor: armor } };
    const result = await applyEquipmentDamage({}, attacker, target, { kind: "damage", amount: 8, bypassHardness: true, source: "Armor-Rending Bite" });
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 2 });
    expect(result.applied).toBe(true);
    expect(result.report).toContain("Chain Mail");
    const [pub, gm] = created;
    expect(pub.whisper).toBeUndefined();
    expect(pub.content).toContain("Fighter");
    expect(pub.content).toContain("Chain Mail");
    expect(pub.content).toContain("Armor-Rending Bite");
    expect(gm.whisper).toEqual(["gm1"]);
    expect(gm.content).toContain("10 -> 2/20");
  });

  it("reads Hardness from the live item at call time, not a cached snapshot", async () => {
    const armor = liveItem({ hardness: 5 });
    const target = { actor: { wornArmor: armor } };
    await applyEquipmentDamage({}, attacker, target, { kind: "damage", amount: 8 });
    expect(armor.system.hp.value).toBe(7);
    armor.system.hardness = 8; // changed between operations
    await applyEquipmentDamage({}, attacker, target, { kind: "damage", amount: 8 });
    expect(armor.system.hp.value).toBe(7); // 8 - 8 = 0 dealt
  });

  it("reports 'no armor' and does nothing when the target has none", async () => {
    const result = await applyEquipmentDamage({}, {}, { actor: { wornArmor: null } }, { kind: "damage", amount: 8 });
    expect(result.report).toContain("no armor");
    expect(result.applied).toBe(false);
    expect(created).toHaveLength(0);
  });

  it("reports 'no shield' for a lowered shield", async () => {
    const shield = liveItem({ name: "Steel Shield" });
    shield.isRaised = false;
    const result = await applyEquipmentDamage({}, {}, { actor: { heldShield: shield } }, { kind: "break", piece: "shield" });
    expect(result.report).toBe("no shield");
    expect(shield.update).not.toHaveBeenCalled();
  });

  it("breaks a raised shield to its broken threshold", async () => {
    const shield = liveItem({ hp: 18, hardness: 20, name: "Steel Shield" });
    shield.isRaised = true;
    const result = await applyEquipmentDamage({}, attacker, { actor: { heldShield: shield } }, { kind: "break", piece: "shield" });
    expect(shield.update).toHaveBeenCalledWith({ "system.hp.value": 10 });
    expect(result.report).toContain("broken");
  });

  it("leaves already-broken armor alone and posts nothing", async () => {
    const armor = liveItem({ hp: 5, broken: true });
    const result = await applyEquipmentDamage({}, attacker, { actor: { wornArmor: armor } }, { kind: "break", maxHardness: 12 });
    expect(armor.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ applied: false, wasBroken: true });
    expect(created).toHaveLength(0);
  });

  it("respects the break Hardness limit using the live Hardness", async () => {
    const armor = liveItem({ hp: 18, hardness: 13 });
    const result = await applyEquipmentDamage({}, attacker, { actor: { wornArmor: armor } }, { kind: "break", maxHardness: 12 });
    expect(result.applied).toBe(false);
    expect(armor.update).not.toHaveBeenCalled();
  });

  it("reports an update failure without throwing", async () => {
    const armor = liveItem();
    armor.update = vi.fn(async () => {
      throw new Error("denied");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await applyEquipmentDamage({}, attacker, { actor: { wornArmor: armor } }, { kind: "damage", amount: 3, bypassHardness: true });
    expect(result).toMatchObject({ error: true, applied: false });
    spy.mockRestore();
  });

  it("applies an Erosion Aura Hardness reduction passed in the op", async () => {
    const armor = liveItem({ hardness: 10 });
    await applyEquipmentDamage({}, attacker, { actor: { wornArmor: armor } }, { kind: "damage", amount: 8, hardnessReduction: 10 });
    expect(armor.system.hp.value).toBe(2);
  });
});
