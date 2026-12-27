// #3797: "the gremlin swarm then loses 1d4 Hit Points": HP loss, not damage. It reduces CURRENT HP only (no temporary HP, no resistance, no damage card,
// no damage-taken record) and a creature at 0 goes through the injected defeat. Live shape: system.attributes.hp.{value,max,temp} numbers.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { applyHpLoss } from "../scripts/hp-loss.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const swarm = (hp = 20, temp = 5) => {
  const actor = {
    name: "Gremlin Swarm", system: { attributes: { hp: { value: hp, max: 30, temp }, resistances: [{ type: "bludgeoning", value: 5 }] } },
    update: vi.fn(async (d) => { if ("system.attributes.hp.value" in d) actor.system.attributes.hp.value = d["system.attributes.hp.value"]; }),
    applyDamage: vi.fn(async () => {}),
  };
  return actor;
};

describe("applyHpLoss", () => {
  it("lowers current HP by the amount; temporary HP and resistances are untouched; no applyDamage", async () => {
    const a = swarm(20, 5);
    const defeat = vi.fn();
    expect(await applyHpLoss(a, 3, { applyDefeat: defeat })).toEqual({ lost: 3, hp: 17 });
    expect(a.system.attributes.hp).toEqual({ value: 17, max: 30, temp: 5 });
    expect(a.update).toHaveBeenCalledTimes(1);
    expect(a.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 17 });
    expect(a.applyDamage).not.toHaveBeenCalled();
    expect(defeat).not.toHaveBeenCalled();
  });
  it("a loss past 0 stops at 0 and calls the defeat once", async () => {
    const a = swarm(2);
    const defeat = vi.fn(async () => {});
    expect(await applyHpLoss(a, 4, { applyDefeat: defeat })).toEqual({ lost: 2, hp: 0 });
    expect(a.system.attributes.hp.value).toBe(0);
    expect(defeat).toHaveBeenCalledTimes(1);
  });
  it("a creature already at 0 loses nothing and is not defeated again", async () => {
    const a = swarm(0);
    const defeat = vi.fn();
    expect(await applyHpLoss(a, 2, { applyDefeat: defeat })).toEqual({ lost: 0, hp: 0 });
    expect(a.update).not.toHaveBeenCalled();
    expect(defeat).not.toHaveBeenCalled();
  });
  it("an unreadable HP, a missing actor, or a non-positive or non-numeric amount does nothing and never throws", async () => {
    for (const [actor, amount] of [[{ system: {}, update: vi.fn() }, 2], [null, 2], [swarm(), 0], [swarm(), -1], [swarm(), "x"], [swarm(), NaN]]) {
      const before = actor?.update?.mock?.calls?.length ?? 0;
      await expect(applyHpLoss(actor, amount, { applyDefeat: vi.fn() })).resolves.toEqual({ lost: 0, hp: null });
      expect(actor?.update?.mock?.calls?.length ?? 0).toBe(before);
    }
  });
  it("a failing update is logged and reports nothing lost (never throws)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = swarm();
    a.update = vi.fn(async () => { throw new Error("denied"); });
    await expect(applyHpLoss(a, 2, {})).resolves.toEqual({ lost: 0, hp: null });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it("a throwing defeat is logged and the loss still stands", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = swarm(1);
    await expect(applyHpLoss(a, 1, { applyDefeat: async () => { throw new Error("x"); } })).resolves.toEqual({ lost: 1, hp: 0 });
    expect(a.system.attributes.hp.value).toBe(0);
    err.mockRestore();
  });
});

describe("the combat core wiring", () => {
  it("BASIC_BURST_CORE carries applyHpLoss, calling the leaf with the combatant's actor and the core's defeat", () => {
    const src = readCombatSource();
    const line = src.split("\n").find((l) => l.startsWith("const BASIC_BURST_CORE = "));
    expect(line).toMatch(/applyHpLoss: \(combat, combatant, amount\) => applyHpLoss\(combatant\?\.actor, amount, \{ applyDefeat: \(\) => applyDefeatIfReducedToZero\(combatant\) \}\)/);
    expect(src).toMatch(/import \{ applyHpLoss \} from "\.\/hp-loss\.mjs"/);
  });
});
