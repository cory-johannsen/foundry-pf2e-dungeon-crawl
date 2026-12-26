import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  auraHardnessReduction,
  auraInRange,
  hardnessReductionFor,
  parseErosionAura,
  applyEquipmentDamage,
} from "../scripts/strike-equipment-riders.mjs";
import { applyErosionAuraTurnStart } from "../scripts/dungeon-combat.mjs";

const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);

// Real Monster Core text (Guthallath's Erosion Aura).
const EROSION_AURA_HTML =
  "<p>120 feet.</p>\n<p>The guthallath erodes away the physical integrity of all around it. Creatures and objects in the emanation other than the guthallath have their Hardness and resistances reduced by 10.</p>\n<p>At the start of their turn, a creature in the erosion aura's area takes @Damage[6d6[bludgeoning]] damage with a @Check[fortitude|dc:39|basic] save.</p>";

const combatOf = (combatants, extra = {}) => ({ scene: { grid: { size: 100, distance: 5 } }, combatants, ...extra });
const tokenAt = (x, y = 0) => ({ x, y, width: 1, height: 1 });
const bearerAt = (x, { defeated = false, id = "guth" } = {}) => ({
  id,
  name: "Guthallath",
  isDefeated: defeated,
  token: tokenAt(x),
  actor: { itemTypes: { action: [{ name: "Erosion Aura", system: { description: { value: EROSION_AURA_HTML }, traits: { value: ["aura", "primal"] } } }] } },
});

describe("parseErosionAura (#979)", () => {
  it("reads the radius, damage and basic save from the real text", () => {
    expect(parseErosionAura({ system: { description: { value: EROSION_AURA_HTML } } })).toEqual({
      radiusFeet: 120,
      damage: "6d6[bludgeoning]",
      save: "fortitude",
      dc: 39,
      rollOptions: [],
      reduction: 10,
    });
  });
  it("returns null for text without the expected damage and save", () => {
    expect(parseErosionAura({ system: { description: { value: "<p>120 feet.</p><p>Something else.</p>" } } })).toBeNull();
  });
});

describe("parseErosionAura reduction (#3636)", () => {
  const YIG = JSON.parse(readFileSync(`${data.packsDir}/vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig.json`, "utf8")).items.find((i) => i.name === "Erosion Aura").system.description.value;
  const reductionOf = (html) => parseErosionAura({ system: { description: { value: html } } })?.reduction;
  it("reads the text's own number: Guthallath 10, Numerian Guthallah 10, Avatar of Yig 15", () => {
    expect(reductionOf(EROSION_AURA_HTML)).toBe(10);
    expect(reductionOf(YIG)).toBe(15);
    const numerian = JSON.parse(readFileSync(`${data.packsDir}/kingmaker-bestiary/numerian-guthallah.json`, "utf8")).items.find((i) => i.name === "Erosion Aura").system.description.value;
    expect(reductionOf(numerian)).toBe(10);
  });
  it("is null (the aura still parses; no reduction is applied) when the number is absent or unreadable, never 10", () => {
    for (const html of [EROSION_AURA_HTML.replace("reduced by 10", "reduced"), EROSION_AURA_HTML.replace("reduced by 10", "reduced by ten"), EROSION_AURA_HTML.replace("reduced by 10.", "reduced by 10 and by 5."), EROSION_AURA_HTML.replace("Hardness and resistances reduced by 10", "Hardness reduced by 10"), EROSION_AURA_HTML.replace("<p>At the start", "<p>Hardness and resistances reduced by 5. At the start")]) {
      expect(reductionOf(html)).toBeNull();
      expect(parseErosionAura({ system: { description: { value: html } } })).toMatchObject({ dc: 39, reduction: null });
    }
  });
});

describe("erosionAuraBearers: an unreadable reduction is announced once to the GM (#3636)", () => {
  it("whispers and warns once per aura item, still lists the bearer (the aura's damage is independent)", async () => {
    const { erosionAuraBearers } = await import("../scripts/strike-equipment-riders.mjs");
    const created = [];
    globalThis.ChatMessage = { create: vi.fn(async (d) => created.push(d)), getWhisperRecipients: () => [{ id: "gm" }] };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bearer = bearerAt(0, { id: "odd" });
    bearer.actor.itemTypes.action[0].system.description.value = EROSION_AURA_HTML.replace("reduced by 10", "reduced");
    const combat = combatOf([bearer]);
    expect(erosionAuraBearers(combat)).toHaveLength(1);
    expect(erosionAuraBearers(combat)).toHaveLength(1);
    await Promise.resolve();
    expect(created).toHaveLength(1);
    expect(created[0].whisper).toEqual(["gm"]);
    expect(created[0].content).toContain("Erosion Aura");
    expect(warn).toHaveBeenCalledTimes(1);
    // a readable aura posts nothing
    created.length = 0;
    expect(erosionAuraBearers(combatOf([bearerAt(0, { id: "ok" })]))).toHaveLength(1);
    await Promise.resolve();
    expect(created).toHaveLength(0);
    warn.mockRestore();
  });
});

describe("auraHardnessReduction (#979)", () => {
  const combat = combatOf([]);
  it("is 10 inside a living bearer's 120-foot aura and 0 outside", () => {
    const bearer = bearerAt(0);
    expect(auraHardnessReduction(combat, bearer, { token: tokenAt(100) })).toBe(10);
    expect(auraHardnessReduction(combat, bearer, { token: tokenAt(24 * 100) })).toBe(10); // 24 squares = 120 ft edge gap
    expect(auraHardnessReduction(combat, bearer, { token: tokenAt(26 * 100) })).toBe(0);
    expect(auraHardnessReduction(combat, bearer, { token: tokenAt(10000) })).toBe(0);
  });
  it("#3636: is the bearer's own text's number (Avatar of Yig 15), and 0 when that number is unreadable", () => {
    const yig = bearerAt(0, { id: "yig" });
    yig.actor.itemTypes.action[0].system.description.value = EROSION_AURA_HTML.replace("reduced by 10", "reduced by 15");
    expect(auraHardnessReduction(combat, yig, { token: tokenAt(100) })).toBe(15);
    yig.actor.itemTypes.action[0].system.description.value = EROSION_AURA_HTML.replace("reduced by 10", "reduced");
    expect(auraHardnessReduction(combat, yig, { token: tokenAt(100) })).toBe(0);
  });
  it("is 0 when the bearer is defeated", () => {
    expect(auraHardnessReduction(combat, { token: tokenAt(0), isDefeated: true }, { token: tokenAt(0) })).toBe(0);
  });
  it("is re-measured on every call from the current token positions", () => {
    const bearer = bearerAt(0);
    const target = { token: tokenAt(100) };
    expect(auraHardnessReduction(combat, bearer, target)).toBe(10);
    target.token.x = 10000; // the target moved out
    expect(auraHardnessReduction(combat, bearer, target)).toBe(0);
    target.token.x = 100; // and back in
    expect(auraHardnessReduction(combat, bearer, target)).toBe(10);
  });
});

describe("auraInRange (#3730): the in-range gate reads no aura text", () => {
  const combat = combatOf([]);
  const unreadable = (id = "odd") => {
    const b = bearerAt(0, { id });
    b.actor.itemTypes.action[0].system.description.value = EROSION_AURA_HTML.replace("reduced by 10", "reduced");
    return b;
  };
  it("is true in range and false out of range, with the 120-foot edge at 24 squares", () => {
    const bearer = bearerAt(0);
    expect(auraInRange(combat, bearer, { token: tokenAt(100) })).toBe(true);
    expect(auraInRange(combat, bearer, { token: tokenAt(24 * 100) })).toBe(true);
    expect(auraInRange(combat, bearer, { token: tokenAt(26 * 100) })).toBe(false);
  });
  it("honours a stated radius", () => {
    expect(auraInRange(combat, bearerAt(0), { token: tokenAt(300) }, 10)).toBe(false);
    expect(auraInRange(combat, bearerAt(0), { token: tokenAt(200) }, 10)).toBe(true);
  });
  it("is true for an aura whose reduction is unreadable (the damage is independent) while the reduction stays 0", () => {
    const odd = unreadable();
    expect(auraInRange(combat, odd, { token: tokenAt(100) })).toBe(true);
    expect(auraHardnessReduction(combat, odd, { token: tokenAt(100) })).toBe(0);
    expect(auraInRange(combat, odd, { token: tokenAt(26 * 100) })).toBe(false);
  });
  it("is false for a defeated bearer and for a missing token", () => {
    expect(auraInRange(combat, bearerAt(0, { defeated: true }), { token: tokenAt(100) })).toBe(false);
    expect(auraInRange(combat, { ...bearerAt(0), token: null }, { token: tokenAt(100) })).toBe(false);
    expect(auraInRange(combat, bearerAt(0), { token: null })).toBe(false);
  });
  it("a 2x2 bearer at the radius edge matches auraHardnessReduction (in at 25 squares, out at 26)", () => {
    const big = bearerAt(0);
    big.token = { x: 0, y: 0, width: 2, height: 2 };
    for (const sq of [24, 25, 26]) {
      const t = { token: tokenAt(sq * 100) };
      expect(auraInRange(combat, big, t)).toBe(auraHardnessReduction(combat, big, t) === 10);
    }
    expect(auraInRange(combat, big, { token: tokenAt(25 * 100) })).toBe(true);
    expect(auraInRange(combat, big, { token: tokenAt(26 * 100) })).toBe(false);
  });
});

describe("hardnessReductionFor and equipment effects (#979)", () => {
  beforeEach(() => {
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  });
  const armorOn = (hardness) => {
    const system = { hp: { value: 20, max: 20, brokenThreshold: 10 }, hardness };
    return { name: "Full Plate", system, isBroken: false, isDestroyed: false, update: vi.fn(async (d) => (system.hp.value = d["system.hp.value"])) };
  };

  it("lowers an item's Hardness by 10 only while the target is inside the aura (re-measured at the hit)", async () => {
    const armor = armorOn(10);
    const target = { id: "pc", name: "Fighter", token: tokenAt(100), actor: { wornArmor: armor } };
    const combat = combatOf([bearerAt(0), target]);
    expect(hardnessReductionFor(combat, target)).toBe(10);

    await applyEquipmentDamage(combat, { name: "Foe" }, target, { kind: "damage", amount: 8 });
    expect(armor.system.hp.value).toBe(12); // Hardness 10 - 10 = 0: all 8 dealt

    target.token.x = 100 * 60; // moves out of the aura before the next hit
    expect(hardnessReductionFor(combat, target)).toBe(0);
    await applyEquipmentDamage(combat, { name: "Foe" }, target, { kind: "damage", amount: 8 });
    expect(armor.system.hp.value).toBe(12); // Hardness 10 absorbs 8: nothing dealt
  });

  it("does not reduce the bearer's own equipment, ignores a defeated bearer, and does not stack", () => {
    const bearer = bearerAt(0);
    bearer.actor.wornArmor = armorOn(10);
    expect(hardnessReductionFor(combatOf([bearer]), bearer)).toBe(0);
    const target = { id: "pc", token: tokenAt(100), actor: {} };
    expect(hardnessReductionFor(combatOf([bearerAt(0, { defeated: true }), target]), target)).toBe(0);
    expect(hardnessReductionFor(combatOf([bearerAt(0), bearerAt(200, { id: "guth2" }), target]), target)).toBe(10);
  });

  it("adds a timed Hardness reduction to Erosion's 10 (#1052), and applies it without an aura", () => {
    const target = { id: "pc", token: { ...tokenAt(100), id: "tok-pc" }, actor: {} };
    const timed = [
      { targetTokenId: "tok-pc", expiresAtWorldTime: null, adjustment: { source: "Curse", stackKey: "curse", kind: "hardnessReduction", amount: 5, types: "all" } },
    ];
    const withFlag = (c) => ({ ...c, getFlag: (_m, k) => (k === "iwrTimed" ? timed : undefined) });
    expect(hardnessReductionFor(withFlag(combatOf([bearerAt(0), target])), target)).toBe(15);
    expect(hardnessReductionFor(withFlag(combatOf([target])), target)).toBe(5);
  });

  it("measures an unattended loot token by its own position (#1051 wrapper)", () => {
    const loot = { id: "loot-1", token: tokenAt(100) };
    const combat = combatOf([bearerAt(0)]);
    expect(hardnessReductionFor(combat, loot)).toBe(10);
    loot.token.x = 100 * 60;
    expect(hardnessReductionFor(combat, loot)).toBe(0);
  });

  it("also lowers the Hardness limit of a break (Rending Mandibles)", async () => {
    const armor = armorOn(20);
    const target = { id: "pc", token: tokenAt(100), actor: { wornArmor: armor } };
    const combat = combatOf([bearerAt(0), target]);
    const r = await applyEquipmentDamage(combat, {}, target, { kind: "break", maxHardness: 12 });
    expect(r.applied).toBe(true); // 20 - 10 = 10 <= 12
  });
});

describe("applyErosionAuraTurnStart (#979)", () => {
  let created;
  let flags;
  beforeEach(() => {
    created = [];
    flags = { dungeonSlot: 1 };
    globalThis.ChatMessage = { create: vi.fn(async (d) => created.push(d)), getWhisperRecipients: () => [{ id: "gm" }] };
    globalThis.foundry = { utils: { escapeHTML: (s) => s } };
    globalThis.game = { users: { activeGM: { isSelf: true } }, messages: { contents: [] }, user: { isGM: true } };
    class DamageRoll {
      constructor(f) {
        this.formula = f;
      }
      async evaluate() {
        this.total = 20;
        return this;
      }
      async alter(m) {
        return { formula: this.formula, total: this.total * m };
      }
    }
    globalThis.CONFIG = { Dice: { rolls: [DamageRoll] }, PF2E: { actionTraits: {} } };
  });

  function creature(id, x, outcome = "failure") {
    const save = { roll: vi.fn(async () => ({ degreeOfSuccess: ["criticalFailure", "failure", "success", "criticalSuccess"].indexOf(outcome) })) };
    return {
      id,
      name: id,
      isDefeated: false,
      token: tokenAt(x),
      toggleDefeated: vi.fn(),
      actor: { saves: { fortitude: save }, applyDamage: vi.fn(async () => {}), system: { attributes: { hp: { value: 10 } } } },
    };
  }
  const combatWith = (combatants, current) => {
    const combat = combatOf(combatants, {
      round: 1,
      turn: 1,
      combatant: current,
      getFlag: (_m, k) => flags[k],
      setFlag: async (_m, k, v) => {
        flags[k] = v;
      },
    });
    return combat;
  };

  it("#3636: Avatar of Yig's real Erosion Aura (options:area-damage, options:area-effect) parses and carries area-damage", () => {
    const html = JSON.parse(readFileSync(`${data.packsDir}/vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig.json`, "utf8")).items.find((i) => i.name === "Erosion Aura").system.description.value;
    expect(html).toContain("options:area-damage");
    expect(parseErosionAura({ type: "action", system: { description: { value: html } } })).toEqual({
      radiusFeet: 120, damage: "6d10[bludgeoning]", save: "fortitude", dc: 43, rollOptions: ["area-damage"], reduction: 15,
    });
  });

  it("#3636: a malformed options tail on the damage or the check leaves the aura unparsed", () => {
    for (const [from, to] of [["@Damage[6d6[bludgeoning]]", "@Damage[6d6[bludgeoning]|options:]"], ["|basic]", "|basic|options:]"]]) {
      expect(parseErosionAura({ system: { description: { value: EROSION_AURA_HTML.replace(from, to) } } })).toBeNull();
    }
  });

  it("#3730: an aura whose reduction is unreadable still rolls its save and damage in range, applies no reduction, and whispers once", async () => {
    const odd = bearerAt(0, { id: "odd" });
    odd.actor.itemTypes.action[0].system.description.value = EROSION_AURA_HTML.replace("reduced by 10", "reduced");
    const pc = creature("pc", 300);
    const far = creature("far", 40 * 100);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await applyErosionAuraTurnStart(combatWith([odd, pc], pc));
    expect(pc.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 39 } }));
    expect(pc.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "6d6[bludgeoning]" }), outcome: "failure" }));
    expect(created.filter((m) => m.whisper && m.content.includes("no readable"))).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    flags = { dungeonSlot: 1 };
    await applyErosionAuraTurnStart(combatWith([odd, far], far));
    expect(far.actor.applyDamage, "out of range: nothing").not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("rolls the aura's Fortitude DC 39 basic save and applies the damage to a creature starting its turn in range", async () => {
    const bearer = bearerAt(0);
    const pc = creature("pc", 300);
    const combat = combatWith([bearer, pc], pc);
    await applyErosionAuraTurnStart(combat);
    expect(pc.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 39 } }));
    expect(pc.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "6d6[bludgeoning]" }), outcome: "failure" }));
    expect([...pc.actor.applyDamage.mock.calls[0][0].rollOptions], "#3385: the aura text has no options:area-damage (Guthallath)").toEqual([]);
    expect(created.some((m) => !m.whisper && m.content.includes("Erosion Aura"))).toBe(true);
  });

  it("#3636: Avatar of Yig's aura now applies at turn start, rolling 6d10 with the area-damage option and the DC 43 basic save", async () => {
    const html = JSON.parse(readFileSync(`${data.packsDir}/vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig.json`, "utf8")).items.find((i) => i.name === "Erosion Aura").system.description.value;
    const bearer = bearerAt(0, { id: "yig" });
    bearer.actor.itemTypes.action[0].system.description.value = html;
    const pc = creature("pc", 300);
    await applyErosionAuraTurnStart(combatWith([bearer, pc], pc));
    expect(pc.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 43 } }));
    expect(pc.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "6d10[bludgeoning]" }), outcome: "failure" }));
    expect([...pc.actor.applyDamage.mock.calls[0][0].rollOptions]).toEqual(["area-damage"]);
  });

  it("does nothing outside the radius, for the bearer's own turn, or twice for the same turn start", async () => {
    const bearer = bearerAt(0);
    const far = creature("far", 100 * 60);
    await applyErosionAuraTurnStart(combatWith([bearer, far], far));
    expect(far.actor.applyDamage).not.toHaveBeenCalled();

    const own = combatWith([bearer], bearer);
    await applyErosionAuraTurnStart(own);
    expect(created).toHaveLength(0);

    const pc = creature("pc", 300);
    const combat = combatWith([bearer, pc], pc);
    await applyErosionAuraTurnStart(combat);
    await applyErosionAuraTurnStart(combat);
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("a critical success takes no damage; no resistance note is whispered and no note flag is set (#1052)", async () => {
    const bearer = bearerAt(0);
    const a = creature("a", 300, "criticalSuccess");
    const b = creature("b", 400, "failure");
    const combat = combatWith([bearer, a, b], a);
    await applyErosionAuraTurnStart(combat);
    expect(a.actor.applyDamage).not.toHaveBeenCalled();
    combat.combatant = b;
    combat.turn = 2;
    await applyErosionAuraTurnStart(combat);
    expect(b.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(created.filter((m) => m.whisper && m.content.includes("resistances"))).toHaveLength(0);
    expect(flags.erosionAuraResistanceNoted).toBeUndefined();
  });

  it("one failing save does not stop the handler and is reported, never thrown", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const bearer = bearerAt(0);
    const pc = creature("pc", 300);
    pc.actor.saves.fortitude.roll = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(applyErosionAuraTurnStart(combatWith([bearer, pc], pc))).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
