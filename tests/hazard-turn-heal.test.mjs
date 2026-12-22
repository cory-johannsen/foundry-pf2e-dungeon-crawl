import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { hazardTurn, runRoutine, validateRoutineTable } from "../scripts/hazard-turn.mjs";
import { addHazardImmunity, hasHazardImmunity } from "../scripts/hazard-reset.mjs";
import { prisonActor, prisonToken, hazardCombatant, ROUTINE_TEXT, MAX_HP, HARDNESS, hashOf, textOf, itemOf } from "./helpers/aethusa-prison.mjs";

// #3452: the `heal` routine step (Self-Repair) and `requiresBelowMax`, on the REAL pack item in its live shape. The 30 is read from the Self-Repair text.
requirePf2eDataDir();
const HEAL = Number(/@Damage\[(\d+)\[healing\]\]/.exec(textOf("Self-Repair"))[1]);
const NAME = "Aethusa's Prison";
const hash = hashOf(ROUTINE_TEXT);
const row = (steps) => ({ name: NAME, descriptionHash: hash, reviewer: "x", fixture: { name: NAME, descriptionHash: hash }, steps });
const SELF_REPAIR = { action: "heal", amount: HEAL, thenResetAtMax: true, ability: { name: "Self-Repair", descriptionHash: hashOf(textOf("Self-Repair")) } };
const NEXT = { action: "trigger", targets: "allCreatures", requiresBelowMax: true }; // stands in for the eruption: only its gate is under test here

function scene({ hp }) {
  const actor = prisonActor({ hp });
  const token = prisonToken(actor);
  const pc = { id: "pc1", actor: { id: "pca" }, token: { x: 0, y: 0, width: 1, height: 1 }, isDefeated: false };
  const combat = { scene: { grid: { size: 100 } }, combatants: [pc] };
  const me = hazardCombatant(combat, token);
  return { actor, token, combat, me, pc };
}
const mkDeps = (table, extra = {}) => ({ table, trigger: vi.fn(async () => {}), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), ...extra });

describe("the pack numbers the plan quotes", () => {
  it("Self-Repair heals 30, the prison has 106 HP and hardness 25", () => {
    expect(HEAL).toBe(30);
    expect(MAX_HP).toBe(106);
    expect(HARDNESS).toBe(25);
    expect(textOf("Self-Repair")).toMatch(/if the prison is at maximum Hit Points, the hazard deactivates and immediately resets/);
  });
});

describe("Self-Repair through hazardTurn", () => {
  it("at 50/106 it heals to 80, the next step runs and the hazard stays in the combat", async () => {
    const { actor, combat, me } = scene({ hp: 50 });
    const deps = mkDeps([row([SELF_REPAIR, NEXT])]);
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: true });
    expect(actor.system.attributes.hp.value).toBe(80);
    expect(deps.trigger).toHaveBeenCalledTimes(1);
    expect(combat.combatants).toContain(me);
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
  });
  it("at 90/106 it caps at the maximum (106, not 120), resets, skips the next step and leaves the combat after the turn ends", async () => {
    const { actor, combat, me } = scene({ hp: 90 });
    await addHazardImmunity(actor, "fire");
    const order = [];
    const deps = mkDeps([row([SELF_REPAIR, NEXT])], { endTurn: vi.fn(async () => { order.push(["endTurn", combat.combatants.includes(me)]); }) });
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: true });
    expect(actor.system.attributes.hp.value).toBe(MAX_HP);
    expect(actor.applyDamage.mock.calls[0][0].damage).toBe(-16); // only what fits is healed: the heal is the shortfall
    expect(deps.trigger).not.toHaveBeenCalled();
    expect(order).toEqual([["endTurn", true]]); // the turn ends while the combatant still exists; the reset removes it afterwards
    expect(combat.combatants).not.toContain(me);
    expect(hasHazardImmunity(actor, "fire")).toBe(false);
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
  });
  it("the heal ignores hardness: a 30 heal lands whole although the hazard's hardness is 25", async () => {
    const { actor, combat, me } = scene({ hp: 10 });
    await runRoutine(combat, me, row([SELF_REPAIR]), mkDeps([]));
    expect(actor.system.attributes.hp.value).toBe(40);
    expect(actor.applyDamage.mock.calls[0][0].damage).toBe(-30);
  });
  it("healApplyArgs shape: a negative damage, the hazard's token, its own Self-Repair item and that item's traits as a Set of roll options", async () => {
    const { actor, combat, me, token } = scene({ hp: 10 });
    await runRoutine(combat, me, row([SELF_REPAIR]), mkDeps([]));
    const args = actor.applyDamage.mock.calls[0][0];
    expect(args).toMatchObject({ damage: -30, token });
    expect(args.item.name).toBe("Self-Repair");
    expect(args.rollOptions).toBeInstanceOf(Set);
    expect([...args.rollOptions]).toEqual(itemOf("Self-Repair").system.traits.value.map((t) => `item:trait:${t}`));
  });
  it("a step with no ability still heals (no item, today's call shape)", async () => {
    const { actor, combat, me, token } = scene({ hp: 10 });
    await runRoutine(combat, me, row([{ action: "heal", amount: 30 }]), mkDeps([]));
    expect(actor.applyDamage.mock.calls[0][0]).toEqual({ damage: -30, token });
  });
  it("exactly at the maximum after the heal (76 + 30 >= 106) resets; 75 + 30 = 105 does not", async () => {
    const a = scene({ hp: 76 });
    await runRoutine(a.combat, a.me, row([SELF_REPAIR, NEXT]), mkDeps([]));
    expect(a.combat.combatants).not.toContain(a.me);
    const b = scene({ hp: 75 });
    const deps = mkDeps([]);
    await runRoutine(b.combat, b.me, row([SELF_REPAIR, NEXT]), deps);
    expect(b.actor.system.attributes.hp.value).toBe(105);
    expect(b.combat.combatants).toContain(b.me);
    expect(deps.trigger).toHaveBeenCalled();
  });
  it("the reset stops the routine itself: a later step with no requiresBelowMax gate does not run either", async () => {
    const { combat, me } = scene({ hp: 90 });
    const deps = mkDeps([]);
    await runRoutine(combat, me, row([SELF_REPAIR, { action: "trigger", targets: "allCreatures" }]), deps);
    expect(deps.trigger).not.toHaveBeenCalled();
  });
  it("a changed Self-Repair text keeps the whole routine a GM card: the heal does not run", async () => {
    const { actor, combat, me } = scene({ hp: 50 });
    Array.from(actor.items).find((i) => i.name === "Self-Repair").system.description.value += "<p>changed</p>";
    const deps = mkDeps([row([SELF_REPAIR, NEXT])]);
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: false, reason: "noArea" });
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(deps.trigger).not.toHaveBeenCalled();
    expect(deps.whisper.mock.calls[0][0]).toMatch(/ability text it was reviewed against has changed/);
  });
  it("without thenResetAtMax the hazard stays and the routine goes on", async () => {
    const { actor, combat, me } = scene({ hp: 100 });
    const deps = mkDeps([]);
    await runRoutine(combat, me, row([{ action: "heal", amount: 30 }, { action: "trigger", targets: "allCreatures" }]), deps);
    expect(actor.system.attributes.hp.value).toBe(MAX_HP);
    expect(combat.combatants).toContain(me);
    expect(deps.trigger).toHaveBeenCalledTimes(1);
  });
  it("a failed heal never resets and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { actor, combat, me } = scene({ hp: 100 });
    actor.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    const deps = mkDeps([]);
    await runRoutine(combat, me, row([SELF_REPAIR, NEXT]), deps);
    expect(combat.combatants).toContain(me);
    expect(deps.trigger).toHaveBeenCalledTimes(1); // still below the maximum: the next step runs
    warn.mockRestore();
  });
});

describe("requiresBelowMax", () => {
  it("skips the step at the maximum and runs it below", async () => {
    const full = scene({ hp: MAX_HP });
    const d1 = mkDeps([]);
    await runRoutine(full.combat, full.me, row([NEXT]), d1);
    expect(d1.trigger).not.toHaveBeenCalled();
    const part = scene({ hp: MAX_HP - 1 });
    const d2 = mkDeps([]);
    await runRoutine(part.combat, part.me, row([NEXT]), d2);
    expect(d2.trigger).toHaveBeenCalledTimes(1);
  });
  it("an unreadable HP is not below the maximum (fail closed)", async () => {
    const { actor, combat, me } = scene({ hp: 10 });
    actor.system.attributes.hp = {};
    const d = mkDeps([]);
    await runRoutine(combat, me, row([NEXT]), d);
    expect(d.trigger).not.toHaveBeenCalled();
  });
});

describe("validateRoutineTable with a heal step", () => {
  it("accepts the reviewed step, rejects amount 0 and an unknown field, and rejects a non-true requiresBelowMax", () => {
    expect(validateRoutineTable({ entries: [row([SELF_REPAIR, NEXT])] }).problems).toEqual([]);
    const zero = validateRoutineTable({ entries: [row([{ action: "heal", amount: 0 }])] });
    expect(zero.entries).toHaveLength(0);
    expect(zero.problems.join("|")).toMatch(/steps\[0\]: amount must be a positive whole number/);
    const stray = validateRoutineTable({ entries: [row([{ action: "heal", amount: 30, targets: "allCreatures" }])] });
    expect(stray.problems.join("|")).toMatch(/targets is not a field of a heal step/);
    const flag = validateRoutineTable({ entries: [row([{ action: "trigger", targets: "allCreatures", requiresBelowMax: "yes" }])] });
    expect(flag.problems.join("|")).toMatch(/requiresBelowMax must be true/);
  });
});
