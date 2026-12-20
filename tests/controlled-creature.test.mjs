import { describe, it, expect } from "vitest";
import { controlledOf, controllerOf, sideCombatant, startControl, endControl } from "../scripts/controlled-creature.mjs";
import { sameSideAs, combatantAllies } from "../scripts/combat-primitives.mjs";
import { combatantOpponents } from "../scripts/combat-leaves.mjs";
import { areHostile } from "../scripts/force-hostility.mjs";
import { combatant, combatOf, M } from "./helpers/controlled-fixture.mjs";

// #2965 Task 1: the controlled record and the side swap, in the live shapes (Collection combatants, getFlag-bearing combatants)
// and the plain-array shape. specter S (hostile), thrall T (a party member), ally P (party), another monster G (hostile).
const world = (shape, forces = null) => {
  const S = combatant("S", { disposition: -1 });
  const T = combatant("T", { disposition: 1, conditions: [] });
  const P = combatant("P", { disposition: 1 });
  const G = combatant("G", { disposition: -1 });
  const combat = combatOf([S, T, P, G], { shape, forces });
  return { S, T, P, G, combat };
};
const record = (over = {}) => ({ controllerId: "S", key: "spectral-corruption", kind: "untilEndOfNextTurn", startRound: 1, startTurn: 0, resave: null, conditionAdded: true, ...over });

describe.each(["collection", "array"])("the side swap (%s combatants)", (shape) => {
  it("with no record nothing changes", () => {
    const { S, T, P, G, combat } = world(shape);
    expect(sameSideAs(combat, T, P)).toBe(true);
    expect(sameSideAs(combat, T, S)).toBe(false);
    expect(combatantOpponents(combat, T).map((c) => c.id).sort()).toEqual(["G", "S"]);
    expect(areHostile(combat, T, S)).toBe(true);
    expect(sideCombatant(combat, T)).toBe(T);
  });
  it("disposition sides: a thrall's opponents are its former allies and its controller's allies are its allies", () => {
    const { S, T, P, G, combat } = world(shape);
    T.flags[M].controlled = record();
    expect(sameSideAs(combat, T, S)).toBe(true);
    expect(sameSideAs(combat, T, G)).toBe(true);
    expect(sameSideAs(combat, T, P)).toBe(false);
    expect(combatantOpponents(combat, T).map((c) => c.id)).toEqual(["P"]);
    expect(combatantOpponents(combat, S).map((c) => c.id)).toEqual(["P"]); // the thrall is no longer S's opponent
    expect(combatantOpponents(combat, P).map((c) => c.id).sort()).toEqual(["G", "S", "T"]); // and is P's
  });
  it("combatantAllies (the AI's ally list) follows the swap in both side modes", () => {
    const { S, T, P, G, combat } = world(shape);
    expect(combatantAllies(combat, T).map((c) => c.id)).toEqual(["P"]);
    T.flags[M].controlled = record();
    expect(combatantAllies(combat, T).map((c) => c.id).sort()).toEqual(["G", "S"]);
    expect(combatantAllies(combat, P).map((c) => c.id)).toEqual([]);
    const forced = world(shape, { default: { hostility: "players", hostileTo: [] } });
    forced.T.flags[M].controlled = record();
    expect(combatantAllies(forced.combat, forced.T).map((c) => c.id).sort()).toEqual(["G", "S"]);
    expect(combatantAllies(forced.combat, forced.P).map((c) => c.id)).toEqual([]); // and the party member no longer counts the thrall
  });
  it("forces sides: areHostile follows the controller's force", () => {
    const forces = { default: { hostility: "players", hostileTo: [] } };
    const { S, T, P, G, combat } = world(shape, forces);
    expect(areHostile(combat, T, S)).toBe(true);
    T.flags[M].controlled = record();
    expect(areHostile(combat, T, S)).toBe(false);
    expect(areHostile(combat, T, G)).toBe(false);
    expect(areHostile(combat, T, P)).toBe(true);
    expect(areHostile(combat, P, T)).toBe(true);
    expect(combatantOpponents(combat, T).map((c) => c.id)).toEqual(["P"]);
  });
});

describe("the record", () => {
  it("is read through getFlag (live) or the plain flags object, and a ForcedDeletion operator object is no record", () => {
    const { T } = world("collection");
    expect(controlledOf(T)).toBeNull();
    T.flags[M].controlled = record();
    expect(controlledOf(T)).toMatchObject({ controllerId: "S", kind: "untilEndOfNextTurn" });
    const plain = { flags: { [M]: { controlled: record({ kind: "unlimited" }) } } }; // no getFlag
    expect(controlledOf(plain)).toMatchObject({ kind: "unlimited" });
    T.flags[M].controlled = { _operator: "ForcedDeletion" };
    expect(controlledOf(T)).toBeNull();
    expect(controlledOf(null)).toBeNull();
  });
  it("controllerOf is null when the controller is gone or defeated", () => {
    const { S, T, combat } = world("collection");
    T.flags[M].controlled = record();
    expect(controllerOf(combat, T)).toBe(S);
    S.isDefeated = true;
    expect(controllerOf(combat, T)).toBeNull();
    expect(sameSideAs(combat, T, S)).toBe(false); // the thrall acts normally again
    S.isDefeated = false;
    T.flags[M].controlled = record({ controllerId: "nobody" });
    expect(controllerOf(combat, T)).toBeNull();
  });
  it("a controller that is itself controlled resolves to the end of the chain and a cycle falls back to the combatant", () => {
    const { S, T, G, combat } = world("collection");
    T.flags[M].controlled = record();
    S.flags[M].controlled = record({ controllerId: "G" });
    expect(sideCombatant(combat, T)).toBe(G);
    G.flags[M].controlled = record({ controllerId: "T" });
    expect(sideCombatant(combat, T)).toBe(T);
  });
});

describe("startControl / endControl", () => {
  it("writes the record and adds the Controlled condition once; a second call is idempotent", async () => {
    const { S, T, combat } = world("collection");
    expect(await startControl(combat, T, S, { key: "spectral-corruption", kind: "untilEndOfNextTurn" })).toBe(true);
    expect(controlledOf(T)).toMatchObject({ controllerId: "S", key: "spectral-corruption", kind: "untilEndOfNextTurn", startRound: 1, startTurn: 0, resave: null, conditionAdded: true });
    expect(T.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(T.actor.increaseCondition).toHaveBeenCalledWith("controlled");
    expect(await startControl(combat, T, S, { key: "spectral-corruption", kind: "untilEndOfNextTurn" })).toBe(true);
    expect(T.actor.increaseCondition).toHaveBeenCalledTimes(1);
  });
  it("a critical failure after a failure upgrades the record to unlimited with the re-save, keeping conditionAdded", async () => {
    const { S, T, combat } = world("collection");
    await startControl(combat, T, S, { key: "k", kind: "untilEndOfNextTurn" });
    await startControl(combat, T, S, { key: "k", kind: "unlimited", resave: { save: "will", dc: 24 } });
    expect(controlledOf(T)).toMatchObject({ kind: "unlimited", resave: { save: "will", dc: 24 }, conditionAdded: true });
    await startControl(combat, T, S, { key: "k", kind: "untilEndOfNextTurn" }); // a later failure never downgrades
    expect(controlledOf(T).kind).toBe("unlimited");
  });
  it("a creature that already had Controlled from another source is flagged conditionAdded false and keeps it at the end", async () => {
    const { S, T, combat } = world("collection");
    T.actor.conditions.push({ slug: "controlled", value: null });
    await startControl(combat, T, S, { key: "k", kind: "unlimited", resave: null });
    expect(T.actor.increaseCondition).not.toHaveBeenCalled();
    expect(controlledOf(T).conditionAdded).toBe(false);
    await endControl(combat, T, "test", { stupefied: false });
    expect(T.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(controlledOf(T)).toBeNull();
  });
  it("endControl removes the record and the module's own condition, restores the sides and applies Stupefied when asked", async () => {
    const { S, T, P, combat } = world("collection");
    await startControl(combat, T, S, { key: "k", kind: "untilEndOfNextTurn" });
    const applied = [];
    await endControl(combat, T, "turn end", { stupefied: true }, { applyStupefied: async (...a) => applied.push(a.map((x) => x?.id ?? x)) });
    expect(controlledOf(T)).toBeNull();
    expect(T.actor.decreaseCondition).toHaveBeenCalledWith("controlled", { forceRemove: true });
    expect(applied).toEqual([["cmb", "T", "S", expect.objectContaining({ key: "k" })]]);
    expect(sameSideAs(combat, T, P)).toBe(true);
  });
  it("endControl without a record does nothing and never throws", async () => {
    const { T, combat } = world("collection");
    await expect(endControl(combat, T, "x", { stupefied: true }, { applyStupefied: async () => { throw new Error("no"); } })).resolves.toBeUndefined();
    expect(T.actor.decreaseCondition).not.toHaveBeenCalled();
  });
  it("startControl never throws and reports false on a failed write, taking its condition back", async () => {
    const { S, T, combat } = world("collection");
    T.setFlag.mockRejectedValueOnce(new Error("boom"));
    expect(await startControl(combat, T, S, { key: "k", kind: "unlimited" })).toBe(false);
    expect(T.actor.decreaseCondition).toHaveBeenCalledWith("controlled", { forceRemove: true });
    expect(await startControl(combat, null, S, { key: "k", kind: "unlimited" })).toBe(false);
  });
});
