import { describe, it, expect, vi } from "vitest";
import { chooseDispelTarget, dispelEffect, effectCounteractDc } from "../scripts/npc-dispel.mjs";

// #1047: effects as pf2e exposes them: `system.context.origin.{actor,item,spellcasting}`,
// `system.rank` / `system.level`, and `remainingDuration.remaining` (Infinity when unlimited).
const spellOrigin = (actor = "Actor.party1") => ({ actor, item: "Compendium.pf2e.spells-srd.Item.Haste", spellcasting: { id: "sc1" } });
function effect(name, { type = "effect", rank = 1, remaining = 60, origin = spellOrigin() } = {}) {
  return { id: name, name, type, system: { rank: { value: rank }, context: { origin } }, remainingDuration: { remaining } };
}
const actorWith = (effects, conditions = []) => ({ itemTypes: { effect: effects, condition: conditions } });

describe("chooseDispelTarget", () => {
  it("picks the highest counteract rank", () => {
    const chosen = chooseDispelTarget(actorWith([effect("Bless", { rank: 1 }), effect("Haste", { rank: 3 })]), { sideIds: [] });
    expect(chosen.effect.name).toBe("Haste");
    expect(chosen.rank).toBe(3);
  });
  it("breaks a rank tie by the longest remaining duration", () => {
    const chosen = chooseDispelTarget(actorWith([effect("Short", { rank: 2, remaining: 6 }), effect("Long", { rank: 2, remaining: 600 }), effect("Mid", { rank: 2, remaining: 60 })]), { sideIds: [] });
    expect(chosen.effect.name).toBe("Long");
  });
  it("treats an unlimited duration as the longest", () => {
    const chosen = chooseDispelTarget(actorWith([effect("Timed", { rank: 2, remaining: 6000 }), effect("Forever", { rank: 2, remaining: Infinity })]), { sideIds: [] });
    expect(chosen.effect.name).toBe("Forever");
  });
  it("includes spell-created conditions", () => {
    const frightened = effect("Frightened", { type: "condition", rank: 4 });
    const chosen = chooseDispelTarget(actorWith([effect("Bless", { rank: 1 })], [frightened]), { sideIds: [] });
    expect(chosen.effect.name).toBe("Frightened");
  });
  it("never picks an effect the NPC's own side applied", () => {
    const own = effect("Own Ward", { rank: 5, origin: spellOrigin("Actor.balor") });
    const chosen = chooseDispelTarget(actorWith([own, effect("Bless", { rank: 1 })]), { sideIds: ["Actor.balor"] });
    expect(chosen.effect.name).toBe("Bless");
  });
  it("ignores effects that did not come from a spell", () => {
    const feat = effect("Rage", { rank: 5, origin: { actor: "Actor.party1", item: "Actor.party1.Item.rage" } });
    expect(chooseDispelTarget(actorWith([feat]), { sideIds: [] })).toBeNull();
  });
  it("falls back to half the effect level when no rank is stored", () => {
    const e = effect("Leveled", { rank: undefined });
    e.system = { ...e.system, rank: undefined, level: { value: 5 } };
    expect(chooseDispelTarget(actorWith([e]), { sideIds: [] }).rank).toBe(3);
  });
  it("returns null when nothing is dispellable", () => {
    expect(chooseDispelTarget(actorWith([]), { sideIds: [] })).toBeNull();
    expect(chooseDispelTarget(null, { sideIds: [] })).toBeNull();
    expect(chooseDispelTarget({}, { sideIds: [] })).toBeNull();
  });
});

describe("dispelEffect", () => {
  const chosen = { effect: { name: "Haste" }, rank: 3 };
  it("deletes the effect once on a counteract and reports the rank and roll", async () => {
    const roll = { roll: 15, total: 40, degree: "success", counteracted: true };
    const deps = { rollCounteract: vi.fn(() => roll), deleteEffect: vi.fn(async () => {}) };
    const result = await dispelEffect({ chosen, modifier: 25, dc: 30, spellRank: 8 }, deps);
    expect(deps.rollCounteract).toHaveBeenCalledWith({ modifier: 25, dc: 30, counteractorRank: 8, targetRank: 3 });
    expect(deps.deleteEffect).toHaveBeenCalledTimes(1);
    expect(deps.deleteEffect).toHaveBeenCalledWith(chosen.effect);
    expect(result).toMatchObject({ counteracted: true, counteractedRank: 3, removed: true, roll });
  });
  it("deletes nothing on a failed counteract", async () => {
    const roll = { roll: 2, total: 20, degree: "failure", counteracted: false };
    const deps = { rollCounteract: () => roll, deleteEffect: vi.fn(async () => {}) };
    const result = await dispelEffect({ chosen, modifier: 5, dc: 30, spellRank: 2 }, deps);
    expect(deps.deleteEffect).not.toHaveBeenCalled();
    expect(result).toMatchObject({ counteracted: false, counteractedRank: null, removed: false, roll });
  });
  it("reports a failing delete without throwing", async () => {
    const deps = { rollCounteract: () => ({ roll: 20, total: 50, degree: "criticalSuccess", counteracted: true }), deleteEffect: vi.fn(async () => { throw new Error("denied"); }) };
    const result = await dispelEffect({ chosen, modifier: 25, dc: 30, spellRank: 8 }, deps);
    expect(result).toMatchObject({ counteracted: true, counteractedRank: 3, removed: false });
    expect(result.error).toContain("denied");
  });
  it("uses the real counteract table by default (a critical failure never counteracts)", async () => {
    const deleteEffect = vi.fn(async () => {});
    const result = await dispelEffect({ chosen: { effect: {}, rank: 0 }, modifier: 0, dc: 30, spellRank: 8 }, { deleteEffect, rng: () => 0 });
    expect(result.counteracted).toBe(false);
    expect(deleteEffect).not.toHaveBeenCalled();
  });
});

describe("effectCounteractDc", () => {
  it("reads the origin caster's spell DC from the stored spellcasting entry", () => {
    const e = effect("Haste");
    e.origin = { spellcasting: { get: () => ({ statistic: { dc: { value: 27 } } }), contents: [] } };
    expect(effectCounteractDc(e)).toBe(27);
  });
  it("falls back to the origin's spell DC attribute, else null", () => {
    const e = effect("Haste");
    e.origin = { system: { attributes: { spellDC: { value: 22 } } } };
    expect(effectCounteractDc(e)).toBe(22);
    expect(effectCounteractDc(effect("Haste"))).toBeNull();
  });
});
