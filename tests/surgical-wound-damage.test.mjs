import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { parseDamageCard, woundFollowUp, precisionFormula } from "../scripts/surgical-wound.mjs";
import { handleDamageRollForWound } from "../scripts/dungeon-combat.mjs";

const MID = "pf2e-dungeon-crawl";
const fx = JSON.parse(readFileSync(new URL("./fixtures/pf2e-damage-card.json", import.meta.url), "utf8"));
const wounded = { items: [{ id: "w", flags: { [MID]: { surgicalWound: { sourceId: "x" } } } }], system: { attributes: { hp: { value: 10, max: 20 } } } };
const healthy = { items: [], system: { attributes: { hp: { value: 10, max: 20 } } } };

describe("woundFollowUp (#1763)", () => {
  it("a hit against a wounded target adds 1d6 precision of the card's damage type", () => {
    expect(woundFollowUp(parseDamageCard(fx.success), wounded)).toEqual({ formula: "1d6", damageType: "slashing" });
  });
  it("a critical hit doubles it to 2d6", () => {
    expect(woundFollowUp(parseDamageCard(fx.criticalSuccess), wounded)).toEqual({ formula: "2d6", damageType: "piercing" });
  });
  it("an unwounded target, a miss, no card and a no-HP target add nothing", () => {
    expect(woundFollowUp(parseDamageCard(fx.success), healthy)).toBeNull();
    expect(woundFollowUp({ targetTokenId: "t", outcome: "failure", damageTypes: ["slashing"] }, wounded)).toBeNull();
    expect(woundFollowUp({ targetTokenId: "t", outcome: null, damageTypes: [] }, wounded)).toBeNull();
    expect(woundFollowUp(null, wounded)).toBeNull();
    expect(woundFollowUp(parseDamageCard(fx.success), null)).toBeNull();
    expect(woundFollowUp(parseDamageCard(fx.success), { ...wounded, system: { attributes: { hp: { value: 0, max: 20 } } } })).toBeNull();
  });
  it("renders a typed precision formula, untyped when the card has no type", () => {
    expect(precisionFormula({ formula: "2d6", damageType: "piercing" })).toBe("(2d6[precision])[piercing]");
    expect(precisionFormula({ formula: "1d6", damageType: null })).toBe("1d6[precision]");
  });
});

describe("handleDamageRollForWound (#1763)", () => {
  let target;
  beforeEach(() => {
    target = { ...wounded, applyDamage: vi.fn(async () => {}), name: "Target" };
    class DamageRoll {
      constructor(formula) {
        this.formula = formula;
      }
      async evaluate() {
        this.total = 4;
        return this;
      }
    }
    globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
    globalThis.game = { users: { activeGM: { isSelf: true } } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    globalThis.fromUuidSync = vi.fn(() => ({ actor: target, id: "target-token" }));
  });
  const msg = (card, id) => ({ id, ...structuredClone(card) });

  it("applies one separate precision follow-up to a wounded target, once per message", async () => {
    const m = msg(fx.success, "m1");
    await handleDamageRollForWound(m);
    await handleDamageRollForWound(m);
    expect(target.applyDamage).toHaveBeenCalledTimes(1);
    expect(target.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ outcome: "success", damage: expect.objectContaining({ formula: "(1d6[precision])[slashing]" }) }));
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
  });

  it("doubles on a critical hit", async () => {
    await handleDamageRollForWound(msg(fx.criticalSuccess, "m2"));
    expect(target.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "(2d6[precision])[piercing]" }) }));
  });

  it("does nothing for an unwounded target, a non-damage message or a spell", async () => {
    target.items = [];
    await handleDamageRollForWound(msg(fx.success, "m3"));
    target.items = wounded.items;
    await handleDamageRollForWound({ id: "m4", flags: { pf2e: { context: { type: "attack-roll" } } } });
    const spell = msg(fx.success, "m5");
    spell.flags.pf2e.context.options = ["item:type:spell"];
    await handleDamageRollForWound(spell);
    expect(target.applyDamage).not.toHaveBeenCalled();
  });

  it("only the active GM applies it", async () => {
    globalThis.game.users.activeGM.isSelf = false;
    await handleDamageRollForWound(msg(fx.success, "m6"));
    expect(target.applyDamage).not.toHaveBeenCalled();
  });
});
