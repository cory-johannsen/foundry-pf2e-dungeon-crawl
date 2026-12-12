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
  let attacker;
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
    attacker = null;
    globalThis.fromUuidSync = vi.fn((uuid) => (uuid === "Actor.attacker" ? attacker : { actor: target, id: "target-token" }));
    globalThis.game.actors = { get: () => null };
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

  describe("an attacker whose own rule adds the die (#2049)", () => {
    // The real Voricose rule: DamageDice 1d6 precision, selector strike-damage, predicate target:effect:surgical-rend.
    const own = { items: [{ system: { rules: [{ key: "DamageDice", diceNumber: 1, dieSize: "d6", selector: "strike-damage", predicate: ["target:effect:surgical-rend"] }] } }] };
    const WOUND_OPTION = "target:effect:surgical-rend";
    const fromAttacker = (id, { ruleFired = false } = {}) => {
      const m = msg(fx.success, id);
      m.flags.pf2e.origin = { actor: "Actor.attacker" };
      if (ruleFired) m.flags.pf2e.context.options.push(WOUND_OPTION);
      return m;
    };
    it("whose rule fired (the card carries the target option) gets no module follow-up", async () => {
      attacker = own;
      await handleDamageRollForWound(fromAttacker("a1", { ruleFired: true }));
      expect(target.applyDamage).not.toHaveBeenCalled();
    });
    it("whose rule did not fire (an AI Strike builds its damage with no target context) gets exactly one, a crit 2d6 (live failure)", async () => {
      attacker = own;
      await handleDamageRollForWound(fromAttacker("a1b"));
      expect(target.applyDamage).toHaveBeenCalledTimes(1);
      expect(target.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "(1d6[precision])[slashing]" }) }));
      const crit = msg(fx.criticalSuccess, "a1c");
      crit.flags.pf2e.origin = { actor: "Actor.attacker" };
      await handleDamageRollForWound(crit);
      expect(target.applyDamage).toHaveBeenLastCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "(2d6[precision])[piercing]" }) }));
    });
    it("an attacker without the rule still gets one even if the card carries the target option", async () => {
      attacker = { items: [] };
      await handleDamageRollForWound(fromAttacker("a1d", { ruleFired: true }));
      expect(target.applyDamage).toHaveBeenCalledTimes(1);
    });
    it("an attacker without the rule gets exactly one", async () => {
      attacker = { items: [{ system: { rules: [{ key: "DamageDice", predicate: ["target:effect:other"] }] } }] };
      await handleDamageRollForWound(fromAttacker("a2"));
      expect(target.applyDamage).toHaveBeenCalledTimes(1);
    });
    it("an unresolvable attacker gets one (fails open)", async () => {
      attacker = null;
      await handleDamageRollForWound(fromAttacker("a3"));
      expect(target.applyDamage).toHaveBeenCalledTimes(1);
    });
    it("resolves the attacker from the context actor id too", async () => {
      globalThis.game.actors = { get: (id) => (id === "att1" ? own : null) };
      const m = msg(fx.success, "a4");
      m.flags.pf2e.context.actor = "att1";
      m.flags.pf2e.context.options.push(WOUND_OPTION);
      await handleDamageRollForWound(m);
      expect(target.applyDamage).not.toHaveBeenCalled();
    });
  });

  describe("a Rend damage card (#2049)", () => {
    it("gets no follow-up on a wounded target, but the same card without the marker does", async () => {
      const rend = msg(fx.success, "r1");
      rend.flags.pf2e.context.options.push("pf2edc:rend");
      await handleDamageRollForWound(rend);
      expect(target.applyDamage).not.toHaveBeenCalled();
      await handleDamageRollForWound(msg(fx.success, "r2"));
      expect(target.applyDamage).toHaveBeenCalledTimes(1);
    });
    it("a card with no options array does not throw and is left alone", async () => {
      const m = msg(fx.success, "r3");
      delete m.flags.pf2e.context.options;
      await expect(handleDamageRollForWound(m)).resolves.toBeUndefined();
    });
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
