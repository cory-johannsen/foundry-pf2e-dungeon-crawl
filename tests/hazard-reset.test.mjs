import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { leaveHazard } from "../scripts/hazard-turn.mjs";
import {
  HAZARD_IMMUNITY_FLAG, IMMUNITY_TYPES, addHazardImmunity, hasHazardImmunity, immunityEffectSource, resetHazard, validateHealStep,
} from "../scripts/hazard-reset.mjs";
import { prisonActor, prisonToken, hazardCombatant, textOf, hashOf } from "./helpers/aethusa-prison.mjs";

// #3452: the reset leaf. The fixture is the REAL Aethusa's Prison (pack text read from ~/pf2e-data) in its live shape (an items Collection).
requirePf2eDataDir();
const MODULE_ID = "pf2e-dungeon-crawl";

describe("the immunity types are the energy types the pack's Energy Immunity trigger names", () => {
  it("acid, cold, electricity, fire", () => {
    expect(textOf("Energy Immunity")).toMatch(/takes acid, cold, electricity, or fire damage/);
    expect([...IMMUNITY_TYPES]).toEqual(["acid", "cold", "electricity", "fire"]);
  });
});

describe("addHazardImmunity / hasHazardImmunity", () => {
  it("adds one effect with an Immunity rule for the type, flagged for the reset; a second call adds none", async () => {
    const actor = prisonActor();
    expect(await addHazardImmunity(actor, "fire")).toBe(true);
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [source]] = actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Item");
    expect(source.type).toBe("effect");
    expect(source.system.rules).toEqual([{ key: "Immunity", type: ["fire"] }]);
    expect(source.flags[MODULE_ID][HAZARD_IMMUNITY_FLAG]).toBe("fire");
    expect(hasHazardImmunity(actor, "fire")).toBe(true);
    expect(hasHazardImmunity(actor, "cold")).toBe(false);
    expect(await addHazardImmunity(actor, "fire")).toBe(false);
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(await addHazardImmunity(actor, "cold")).toBe(true);
    expect(hasHazardImmunity(actor, "cold")).toBe(true);
  });
  it("adds none for a type that is not one of the four energy types (physical damage)", async () => {
    const actor = prisonActor();
    for (const t of ["slashing", "bludgeoning", "untyped", "poison", undefined]) expect(await addHazardImmunity(actor, t), String(t)).toBe(false);
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a failed create reports false and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const actor = prisonActor();
    actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("nope"); });
    expect(await addHazardImmunity(actor, "acid")).toBe(false);
    warn.mockRestore();
  });
  it("the effect source is a plain effect item (the shape blood-engorged.mjs's Immunity rule uses)", () => {
    const s = immunityEffectSource("electricity");
    expect(s).toMatchObject({ type: "effect", system: { duration: { unit: "unlimited" } } });
  });
});

describe("resetHazard", () => {
  const setup = async () => {
    const actor = prisonActor({ hp: 106, extraEffects: [{ type: "effect", name: "Unrelated", system: { rules: [] }, flags: {} }] });
    const token = prisonToken(actor);
    const combat = { combatants: [] };
    hazardCombatant(combat, token);
    await addHazardImmunity(actor, "fire");
    await addHazardImmunity(actor, "acid");
    return { actor, token, combat };
  };
  it("deletes only the flagged immunity effects, removes the hazard's combatant and keeps its HP", async () => {
    const { actor, token, combat } = await setup();
    const res = await resetHazard(combat, token, { leave: leaveHazard });
    expect(res).toEqual({ left: true, cleared: 2 });
    expect(Array.from(actor.items).filter((i) => i.type === "effect").map((i) => i.name)).toEqual(["Unrelated"]);
    expect(combat.combatants).toHaveLength(0);
    expect(actor.system.attributes.hp.value).toBe(106);
    expect(hasHazardImmunity(actor, "fire")).toBe(false);
  });
  it("leaves the pack's own action items alone", async () => {
    const { actor, token, combat } = await setup();
    const before = Array.from(actor.items).filter((i) => i.type === "action").length;
    await resetHazard(combat, token, { leave: leaveHazard });
    expect(Array.from(actor.items).filter((i) => i.type === "action")).toHaveLength(before);
    expect(before).toBe(4);
  });
  it("with no combatant, left is false and the effects are still cleared; a throwing leave never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { actor, token } = await setup();
    expect(await resetHazard({ combatants: [] }, token, { leave: leaveHazard })).toEqual({ left: false, cleared: 2 });
    expect(await resetHazard({}, token, { leave: async () => { throw new Error("x"); } })).toEqual({ left: false, cleared: 0 });
    expect(actor.items.size).toBeGreaterThan(0);
    warn.mockRestore();
  });
});

describe("validateHealStep", () => {
  it("accepts the reviewed step and rejects amount 0, a non-integer, a stray field and a bad flag", () => {
    expect(validateHealStep({ action: "heal", amount: 30, thenResetAtMax: true })).toEqual([]);
    expect(validateHealStep({ action: "heal", amount: 30 })).toEqual([]);
    for (const amount of [0, -3, 2.5, "30", undefined]) expect(validateHealStep({ action: "heal", amount }).join("|"), String(amount)).toMatch(/amount/);
    expect(validateHealStep({ action: "heal", amount: 30, targets: "allCreatures" }).join("|")).toMatch(/targets is not a field/);
    expect(validateHealStep({ action: "heal", amount: 30, requiresBelowMax: true }).join("|")).toMatch(/requiresBelowMax is not a field/);
    expect(validateHealStep({ action: "heal", amount: 30, thenResetAtMax: "yes" }).join("|")).toMatch(/thenResetAtMax/);
    expect(validateHealStep({ action: "heal", amount: 30, ability: { name: "Self-Repair", descriptionHash: hashOf(textOf("Self-Repair")) } })).toEqual([]);
    expect(validateHealStep({ action: "heal", amount: 30, ability: "Self-Repair" }).join("|")).toMatch(/ability/);
  });
});
