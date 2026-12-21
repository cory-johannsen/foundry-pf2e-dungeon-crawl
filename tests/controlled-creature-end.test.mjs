import { describe, it, expect, vi } from "vitest";
import { controlledOf, startControl, onTurnStart, onTurnEnd, onControllerGone, onCombatEnd, registerControlledHooks } from "../scripts/controlled-creature.mjs";
import { sameSideAs } from "../scripts/combat-primitives.mjs";
import { combatant, combatOf, M } from "./helpers/controlled-fixture.mjs";

// #2965 Task 3: ending control. S = the specter, T = the thrall (a party member), P = another party member.
const board = () => {
  const S = combatant("S", { disposition: -1 });
  const T = combatant("T", { disposition: 1 });
  const P = combatant("P", { disposition: 1 });
  const combat = combatOf([S, T, P]);
  return { S, T, P, combat };
};
const deps = (over = {}) => ({
  applyStupefied: vi.fn(async () => {}),
  rollSave: vi.fn(async () => "failure"),
  post: vi.fn(async () => {}),
  ...over,
});
const failure = { key: "spectral-corruption", kind: "untilEndOfNextTurn" };
const critFailure = { key: "spectral-corruption", kind: "unlimited", resave: { save: "will", dc: 24, traits: ["incapacitation", "mental"] } };

describe("a failure ends at the end of the thrall's next turn", () => {
  it("a turn of the thrall that started before the record (or the specter's own turn end) does not end it", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, failure);
    const d = deps();
    await onTurnEnd(combat, S, d); // the specter's turn ends: not the thrall's
    await onTurnEnd(combat, T, d); // the thrall's turn ended but it had not started after the record: no
    expect(controlledOf(T)).not.toBeNull();
    expect(d.applyStupefied).not.toHaveBeenCalled();
  });
  it("the thrall's next turn ends it: record gone, sides restored, Controlled removed, Stupefied 2 applied", async () => {
    const { S, T, P, combat } = board();
    await startControl(combat, T, S, failure);
    await onTurnStart(combat, T);
    expect(controlledOf(T).armed).toBe(true);
    expect(sameSideAs(combat, T, S)).toBe(true);
    const d = deps();
    await onTurnEnd(combat, T, d);
    expect(controlledOf(T)).toBeNull();
    expect(sameSideAs(combat, T, P)).toBe(true);
    expect(T.actor.decreaseCondition).toHaveBeenCalledWith("controlled", { forceRemove: true });
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
    expect(d.applyStupefied.mock.calls[0].slice(1, 3).map((c) => c.id)).toEqual(["T", "S"]);
    expect(d.post.mock.calls[0][0]).toMatch(/T<\/strong> is no longer controlled by S/);
  });
  it("a Controlled condition from another source is never removed", async () => {
    const { S, T, combat } = board();
    T.actor.conditions.push({ slug: "controlled" });
    await startControl(combat, T, S, failure);
    await onTurnStart(combat, T);
    await onTurnEnd(combat, T, deps());
    expect(T.actor.decreaseCondition).not.toHaveBeenCalled();
  });
});

describe("a critical failure is unlimited and re-saves at the end of each of the thrall's turns", () => {
  it("a failed re-save keeps control and rolls Will DC 24 with the ability's traits", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, critFailure);
    await onTurnStart(combat, T);
    const d = deps({ rollSave: vi.fn(async () => "criticalFailure") });
    await onTurnEnd(combat, T, d);
    expect(controlledOf(T)).not.toBeNull();
    expect(d.rollSave).toHaveBeenCalledTimes(1);
    const [, , , spec] = d.rollSave.mock.calls[0];
    expect(spec).toEqual({ save: "will", dc: 24, traits: ["incapacitation", "mental"] });
    expect(d.applyStupefied).not.toHaveBeenCalled();
    await onTurnEnd(combat, T, d);
    expect(d.rollSave).toHaveBeenCalledTimes(2); // each turn
  });
  it("a successful re-save (success or critical success) ends control with Stupefied 2", async () => {
    for (const result of ["success", "criticalSuccess"]) {
      const { S, T, combat } = board();
      await startControl(combat, T, S, critFailure);
      const d = deps({ rollSave: vi.fn(async () => result) });
      await onTurnEnd(combat, T, d); // not armed: the re-save still happens at the end of every turn of the thrall
      expect(controlledOf(T)).toBeNull();
      expect(d.applyStupefied).toHaveBeenCalledTimes(1);
    }
  });
  it("an unreadable save keeps control and tells the GM", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, critFailure);
    const d = deps({ rollSave: vi.fn(async () => null) });
    await onTurnEnd(combat, T, d);
    expect(controlledOf(T)).not.toBeNull();
    expect(d.post.mock.calls.at(-1)[0]).toMatch(/resolve .* by hand/);
  });
});

describe("the controller is gone", () => {
  it("a defeated or removed controller ends the control with no Stupefied; another controller's thrall is untouched", async () => {
    const { S, T, P, combat } = board();
    const S2 = combatant("S2", { disposition: -1 });
    combat.combatants.set("S2", S2);
    S2.parent = combat;
    await startControl(combat, T, S, failure);
    await startControl(combat, P, S2, failure);
    const d = deps();
    S.isDefeated = true;
    await onControllerGone(combat, "S", d);
    expect(controlledOf(T)).toBeNull();
    expect(controlledOf(P)).not.toBeNull();
    expect(T.actor.decreaseCondition).toHaveBeenCalledWith("controlled", { forceRemove: true });
    expect(d.applyStupefied).not.toHaveBeenCalled();
    expect(sameSideAs(combat, T, S)).toBe(false); // T is its own side again
    expect(sameSideAs(combat, P, S2)).toBe(true); // P is still S2's thrall
  });
  it("a turn end after the controller fell (the hook missed) still ends with no Stupefied", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, failure);
    await onTurnStart(combat, T);
    S.isDefeated = true;
    const d = deps();
    await onTurnEnd(combat, T, d);
    expect(controlledOf(T)).toBeNull();
    expect(d.applyStupefied).not.toHaveBeenCalled();
  });
  it("the combat ending releases every thrall with no Stupefied, even when the flag write fails on a deleted combatant", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, critFailure);
    T.unsetFlag.mockRejectedValueOnce(new Error("combatant deleted"));
    const d = deps();
    await onCombatEnd(combat, d);
    expect(T.actor.decreaseCondition).toHaveBeenCalledWith("controlled", { forceRemove: true });
    expect(d.applyStupefied).not.toHaveBeenCalled();
  });
});

describe("registerControlledHooks", () => {
  const fakeHooks = () => {
    const on = {};
    return { on: (name, fn) => { (on[name] ??= []).push(fn); }, fire: async (name, ...a) => { for (const fn of on[name] ?? []) await fn(...a); }, names: () => Object.keys(on).sort() };
  };
  it("registers the turn, defeat, removal and combat-end hooks, active GM only", async () => {
    const { S, T, combat } = board();
    const hooks = fakeHooks();
    const d = deps();
    let gm = true;
    registerControlledHooks(hooks, { isGm: () => gm, deps: () => d });
    expect(hooks.names()).toEqual(["deleteCombat", "deleteCombatant", "pf2e.endTurn", "pf2e.startTurn", "updateCombat", "updateCombatant"]); // #3290: updateCombat watches the first action
    await startControl(combat, T, S, failure);
    gm = false;
    await hooks.fire("pf2e.startTurn", T, combat);
    expect(controlledOf(T).armed).toBe(false);
    gm = true;
    await hooks.fire("pf2e.startTurn", T, combat);
    await hooks.fire("pf2e.endTurn", T, combat);
    expect(controlledOf(T)).toBeNull();
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
  });
  it("a defeated controller, a removed controller and a defeated thrall each end control with no Stupefied", async () => {
    const hooks = fakeHooks();
    const d = deps();
    registerControlledHooks(hooks, { isGm: () => true, deps: () => d });
    for (const [fire, who] of [["updateCombatant:defeated", "S"], ["deleteCombatant", "S"], ["updateCombatant:defeated", "T"]]) {
      const { S, T, combat } = board();
      await startControl(combat, T, S, failure);
      const gone = who === "S" ? S : T;
      if (fire === "deleteCombatant") await hooks.fire("deleteCombatant", gone);
      else { gone.isDefeated = true; await hooks.fire("updateCombatant", gone, { defeated: true }); }
      expect(controlledOf(T), `${fire} ${who}`).toBeNull();
    }
    await hooks.fire("updateCombatant", combatant("X"), { initiative: 3 }); // an unrelated update does nothing
    expect(d.applyStupefied).not.toHaveBeenCalled();
  });
  it("deleteCombat releases the whole combat", async () => {
    const { S, T, combat } = board();
    const hooks = fakeHooks();
    registerControlledHooks(hooks, { isGm: () => true, deps: () => deps() });
    await startControl(combat, T, S, failure);
    await hooks.fire("deleteCombat", combat);
    expect(controlledOf(T)).toBeNull();
  });
});
