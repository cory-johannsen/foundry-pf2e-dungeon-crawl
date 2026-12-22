import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { leaveHazard } from "../scripts/hazard-turn.mjs";
import {
  HAZARD_IMMUNITY_FLAG, IMMUNITY_TYPES, addHazardImmunity, hasHazardImmunity, resetHazard, validateHealStep,
} from "../scripts/hazard-reset.mjs";
import { prisonActor, prisonToken, hazardCombatant, textOf, hashOf, itemOf } from "./helpers/aethusa-prison.mjs";

// #3452: the reset leaf. The fixture is the REAL Aethusa's Prison (pack text read from ~/pf2e-data) in its live shape (an items Collection).
requirePf2eDataDir();
const MODULE_ID = "pf2e-dungeon-crawl";

describe("the immunity types are the energy types the pack's Energy Immunity trigger names", () => {
  it("acid, cold, electricity, fire", () => {
    expect(textOf("Energy Immunity")).toMatch(/takes acid, cold, electricity, or fire damage/);
    expect([...IMMUNITY_TYPES]).toEqual(["acid", "cold", "electricity", "fire"]);
  });
});

const rulesOfEnergy = (actor) => Array.from(actor.items).find((i) => i.name === "Energy Immunity").system.rules;
const toggles = (actor) => Object.fromEntries(rulesOfEnergy(actor).filter((r) => r.key === "RollOption").map((r) => [r.option, r.value === true]));

describe("the pack's Energy Immunity item carries the toggles the module uses (#3700)", () => {
  it("four toggleable RollOption rules, each gating an Immunity rule for its type; the custom Immunity excepts exactly those types", () => {
    const rules = itemOf("Energy Immunity").system.rules;
    for (const t of IMMUNITY_TYPES) {
      expect(rules.find((r) => r.key === "RollOption" && r.option === `energy-immunity-${t}`)).toMatchObject({ toggleable: true });
      expect(rules.find((r) => r.key === "Immunity" && r.type === t)).toMatchObject({ predicate: [`energy-immunity-${t}`] });
    }
    const custom = rules.find((r) => r.key === "Immunity" && r.type === "custom");
    expect(custom.exceptions).toEqual([...IMMUNITY_TYPES]);
    expect(custom.definition).toEqual([{ not: "non-damaging" }]);
  });
  it("the prison is immune to an effect (so pf2e drops a created effect item): the fixture's createEmbeddedDocuments returns [] like pf2e", async () => {
    const actor = prisonActor();
    expect(await actor.createEmbeddedDocuments("Item", [{ type: "effect", name: "Immunity: fire", system: { rules: [] } }])).toEqual([]);
  });
});

describe("addHazardImmunity / hasHazardImmunity", () => {
  it("turns on the pack's own toggle through toggleRollOption and reads it back; the other three stay off; a second call is 'already'", async () => {
    const actor = prisonActor();
    expect(hasHazardImmunity(actor, "fire")).toBe(false);
    expect(await addHazardImmunity(actor, "fire")).toEqual({ ok: true });
    expect(actor.toggleRollOption).toHaveBeenCalledWith("all", "energy-immunity-fire", true);
    expect(toggles(actor)).toEqual({ "energy-immunity-acid": false, "energy-immunity-cold": false, "energy-immunity-electricity": false, "energy-immunity-fire": true });
    expect(hasHazardImmunity(actor, "fire")).toBe(true);
    expect(hasHazardImmunity(actor, "cold")).toBe(false);
    expect(await addHazardImmunity(actor, "fire")).toEqual({ ok: false, reason: "already" });
    expect(actor.toggleRollOption).toHaveBeenCalledTimes(1);
    expect(await addHazardImmunity(actor, "cold")).toEqual({ ok: true });
    expect(hasHazardImmunity(actor, "cold")).toBe(true);
  });
  it("never creates an effect item (pf2e would drop it silently: the prison is immune to effects)", async () => {
    const actor = prisonActor();
    await addHazardImmunity(actor, "fire");
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(Array.from(actor.items).filter((i) => i.type === "effect")).toEqual([]);
  });
  it("without toggleRollOption it updates the rule's item itself", async () => {
    const actor = prisonActor();
    delete actor.toggleRollOption;
    expect(await addHazardImmunity(actor, "acid")).toEqual({ ok: true });
    expect(toggles(actor)["energy-immunity-acid"]).toBe(true);
  });
  it("the unlinked token's synthetic actor is updated, never the world actor (the item update lands on the token's delta)", async () => {
    const world = prisonActor();
    const synthetic = prisonActor();
    synthetic.isToken = true;
    synthetic.token = prisonToken(synthetic);
    expect(await addHazardImmunity(synthetic, "fire")).toEqual({ ok: true });
    expect(hasHazardImmunity(synthetic, "fire")).toBe(true);
    expect(hasHazardImmunity(world, "fire")).toBe(false);
    expect(world.toggleRollOption).not.toHaveBeenCalled();
    expect(toggles(world)["energy-immunity-fire"]).toBe(false);
  });
  it("a prepared roll option alone also counts as on (the live actor re-prepares after the update)", () => {
    const actor = prisonActor();
    actor.rollOptions = { all: { "energy-immunity-electricity": true } };
    expect(hasHazardImmunity(actor, "electricity")).toBe(true);
  });
  it("adds none for a type that is not one of the four energy types (physical damage)", async () => {
    const actor = prisonActor();
    for (const t of ["slashing", "bludgeoning", "untyped", "poison", undefined]) expect(await addHazardImmunity(actor, t), String(t)).toEqual({ ok: false, reason: "unknown-type" });
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
    expect(Object.values(toggles(actor))).toEqual([false, false, false, false]);
  });
  it("an actor without the pack's toggle (a changed pack text) reports 'no-toggle' and changes nothing", async () => {
    const actor = prisonActor();
    Array.from(actor.items).find((i) => i.name === "Energy Immunity").system.rules = [];
    expect(await addHazardImmunity(actor, "fire")).toEqual({ ok: false, reason: "no-toggle" });
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
    expect(hasHazardImmunity(actor, "fire")).toBe(false);
  });
  it("a toggle that does not take effect is 'not-applied' (verified by reading the state back)", async () => {
    const actor = prisonActor({ toggle: "noop" });
    expect(await addHazardImmunity(actor, "fire")).toEqual({ ok: false, reason: "not-applied" });
    expect(hasHazardImmunity(actor, "fire")).toBe(false);
  });
  it("a throwing update reports 'error' and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await addHazardImmunity(prisonActor({ toggle: "throws" }), "acid")).toEqual({ ok: false, reason: "error" });
    warn.mockRestore();
  });
});

describe("resetHazard", () => {
  const legacy = (type) => ({ type: "effect", name: `Immunity: ${type}`, system: { rules: [{ key: "Immunity", type: [type] }] }, flags: { [MODULE_ID]: { [HAZARD_IMMUNITY_FLAG]: type } } });
  const setup = async (opts = {}) => {
    const actor = prisonActor({ hp: 106, extraEffects: [{ type: "effect", name: "Unrelated", system: { rules: [] }, flags: {} }, ...(opts.legacy ?? [])] });
    const token = prisonToken(actor);
    const combat = { combatants: [] };
    hazardCombatant(combat, token);
    await addHazardImmunity(actor, "fire");
    await addHazardImmunity(actor, "acid");
    return { actor, token, combat };
  };
  it("turns all four toggles off in one item update, removes the hazard's combatant and keeps its HP", async () => {
    const { actor, token, combat } = await setup();
    const item = Array.from(actor.items).find((i) => i.name === "Energy Immunity");
    item.update.mockClear();
    const res = await resetHazard(combat, token, { leave: leaveHazard });
    expect(res).toEqual({ left: true, cleared: 2 });
    expect(item.update).toHaveBeenCalledTimes(1);
    expect(Object.values(toggles(actor))).toEqual([false, false, false, false]);
    expect(combat.combatants).toHaveLength(0);
    expect(actor.system.attributes.hp.value).toBe(106);
    expect(hasHazardImmunity(actor, "fire")).toBe(false);
  });
  it("touches no unrelated rule (the custom Immunity, the gated Immunity rules, other items) and keeps an unrelated effect", async () => {
    const { actor, token, combat } = await setup();
    const before = structuredClone(rulesOfEnergy(actor)).map((r) => (r.key === "RollOption" ? { ...r, value: undefined } : r));
    await resetHazard(combat, token, { leave: leaveHazard });
    expect(rulesOfEnergy(actor).map((r) => (r.key === "RollOption" ? { ...r, value: undefined } : r))).toEqual(before);
    expect(Array.from(actor.items).filter((i) => i.type === "effect").map((i) => i.name)).toEqual(["Unrelated"]);
    expect(Array.from(actor.items).filter((i) => i.type === "action")).toHaveLength(4);
    for (const i of actor.items.values()) if (i.name !== "Energy Immunity" && i.update) expect(i.update).not.toHaveBeenCalled();
  });
  it("sweeps flagged 'Immunity: <type>' effects an earlier build created, and only those", async () => {
    const { actor, token, combat } = await setup({ legacy: [legacy("fire"), legacy("cold")] });
    const res = await resetHazard(combat, token, { leave: leaveHazard });
    expect(res).toEqual({ left: true, cleared: 4 });
    expect(Array.from(actor.items).filter((i) => i.type === "effect").map((i) => i.name)).toEqual(["Unrelated"]);
  });
  it("with nothing on, it updates nothing; with no combatant, left is false; a throwing leave never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const actor = prisonActor();
    const token = prisonToken(actor);
    expect(await resetHazard({ combatants: [] }, token, { leave: leaveHazard })).toEqual({ left: false, cleared: 0 });
    expect(Array.from(actor.items).find((i) => i.name === "Energy Immunity").update).not.toHaveBeenCalled();
    const { token: t2 } = await setup();
    expect(await resetHazard({}, t2, { leave: async () => { throw new Error("x"); } })).toEqual({ left: false, cleared: 2 });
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
