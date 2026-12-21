import { describe, it, expect, vi } from "vitest";
import { KINDS, controlledOf, startControl, onTurnStart, onTurnEnd, onActionSpent, registerControlledHooks } from "../scripts/controlled-creature.mjs";
import { sameSideAs } from "../scripts/combat-primitives.mjs";
import { combatant, combatOf, M } from "./helpers/controlled-fixture.mjs";

// #3290 Task 3: the third record kind, firstActionNextTurn (Censorious Lash on a failure). S = the controller, T = the thrall, P = a party member.
const board = (shape = "collection") => {
  const S = combatant("S", { disposition: -1 });
  const T = combatant("T", { disposition: 1 });
  const P = combatant("P", { disposition: 1 });
  const combat = combatOf([S, T, P], { shape });
  return { S, T, P, combat };
};
const deps = (over = {}) => ({ applyStupefied: vi.fn(async () => {}), rollSave: vi.fn(async () => "failure"), post: vi.fn(async () => {}), ...over });
const lash = { key: "censorious-lash", kind: "firstActionNextTurn" };
const fakeHooks = () => { const on = {}; return { on: (n, f) => (on[n] ??= []).push(f), fire: async (n, ...a) => { for (const f of on[n] ?? []) await f(...a); } }; };

describe("KINDS", () => {
  it("holds the three kinds", () => {
    expect([...KINDS].sort()).toEqual(["firstActionNextTurn", "unlimited", "untilEndOfNextTurn"]);
  });
  it("startControl accepts the new kind and rejects an unknown one (control)", async () => {
    const { S, T, combat } = board();
    expect(await startControl(combat, T, S, lash)).toBe(true);
    expect(controlledOf(T)).toMatchObject({ kind: "firstActionNextTurn", armed: false, resave: null });
    const { S: S2, T: T2, combat: c2 } = board();
    expect(await startControl(c2, T2, S2, { key: "x", kind: "forever" })).toBe(false);
    expect(controlledOf(T2)).toBeNull();
  });
});

describe("firstActionNextTurn", () => {
  it("is not released at the end of the turn it was made in (unarmed) nor by the controller's turn end", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, lash);
    const d = deps();
    await onTurnEnd(combat, S, d);
    await onTurnEnd(combat, T, d); // the thrall's turn ended but had not started after the record
    expect(controlledOf(T)).not.toBeNull();
    expect(d.applyStupefied).not.toHaveBeenCalled();
  });
  it("is armed at the thrall's next turn start, still controlling (sides swapped)", async () => {
    const { S, T, P, combat } = board();
    await startControl(combat, T, S, lash);
    await onTurnStart(combat, T);
    expect(controlledOf(T).armed).toBe(true);
    expect(sameSideAs(combat, T, S)).toBe(true);
    expect(sameSideAs(combat, T, P)).toBe(false);
  });
  it("onActionSpent before the arming does nothing (an action of the turn it was made in)", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, lash);
    const d = deps();
    await onActionSpent(combat, T, d);
    expect(controlledOf(T)).not.toBeNull();
    expect(d.post).not.toHaveBeenCalled();
  });
  it("onActionSpent after the first action releases it with Stupefied 2 and posts one card; a second call does nothing", async () => {
    const { S, T, P, combat } = board();
    await startControl(combat, T, S, lash);
    await onTurnStart(combat, T);
    const d = deps();
    await onActionSpent(combat, T, d);
    expect(controlledOf(T)).toBeNull();
    expect(sameSideAs(combat, T, P)).toBe(true);
    expect(T.actor.decreaseCondition).toHaveBeenCalledWith("controlled", { forceRemove: true });
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
    expect(d.applyStupefied.mock.calls[0].slice(1, 3).map((c) => c.id)).toEqual(["T", "S"]);
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(d.post.mock.calls[0][0]).toMatch(/T<\/strong> is no longer controlled by S and is Stupefied 2 for 1 hour/);
    await onActionSpent(combat, T, d);
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
    expect(d.post).toHaveBeenCalledTimes(1);
  });
  it("control (the other kinds): onActionSpent never releases untilEndOfNextTurn or unlimited", async () => {
    for (const kind of ["untilEndOfNextTurn", "unlimited"]) {
      const { S, T, combat } = board();
      await startControl(combat, T, S, { key: "k", kind, resave: kind === "unlimited" ? { save: "will", dc: 20 } : null });
      await onTurnStart(combat, T);
      const d = deps();
      await onActionSpent(combat, T, d);
      expect(controlledOf(T), kind).not.toBeNull();
      expect(d.applyStupefied).not.toHaveBeenCalled();
    }
  });
  it("a creature that is not a thrall, and a ForcedDeletion operator object, are no record", async () => {
    const { S, T, combat } = board();
    const d = deps();
    await onActionSpent(combat, T, d);
    await startControl(combat, T, S, lash);
    T.flags[M].controlled = { _operation: "ForcedDeletion" }; // a v14 unsetFlag in an update diff
    T.getFlag = () => ({ _operation: "ForcedDeletion" });
    await onActionSpent(combat, T, d);
    expect(d.post).not.toHaveBeenCalled();
  });
  it("backstop: a thrall that took no action (the turn ended) is still released at its turn end, once", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, lash);
    await onTurnStart(combat, T);
    const d = deps();
    await onTurnEnd(combat, T, d);
    expect(controlledOf(T)).toBeNull();
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
    await onTurnEnd(combat, T, d);
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
  });
  it("a controller defeated before the action ends control with no Stupefied (nothing to release)", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, lash);
    await onTurnStart(combat, T);
    S.isDefeated = true;
    const d = deps();
    await onActionSpent(combat, T, d);
    expect(controlledOf(T)).toBeNull();
    expect(d.applyStupefied).not.toHaveBeenCalled();
  });
});

describe("the first-action hook (registerControlledHooks, updateCombat)", () => {
  // The module's action seam: setAgentTurnState writes the combat flag agentTurnState = { combatantId, round, turn, lastAction, ... } after each applied action.
  const withState = (combat, T, state) => {
    const flags = { agentTurnState: { combatantId: T.id, round: combat.round, turn: combat.turn, actionsRemaining: 3, lastAction: null, ...state } };
    combat.getFlag = (m, k) => (m === M ? structuredClone(flags[k]) : undefined);
    combat.flags = { [M]: flags };
    return { flags: { [M]: { agentTurnState: { ...flags.agentTurnState } } } };
  };
  for (const shape of ["collection", "array"]) {
    it(`the first action of the armed thrall releases it (${shape} combatants)`, async () => {
      const { S, T, combat } = board(shape);
      await startControl(combat, T, S, lash);
      await onTurnStart(combat, T);
      const hooks = fakeHooks();
      const d = deps();
      registerControlledHooks(hooks, { isGm: () => true, deps: () => d });
      const changes = withState(combat, T, { actionsRemaining: 2, lastAction: { type: "npcStrike" } });
      await hooks.fire("updateCombat", combat, changes);
      expect(controlledOf(T)).toBeNull();
      expect(d.applyStupefied).toHaveBeenCalledTimes(1);
      await hooks.fire("updateCombat", combat, changes); // a second write of the same state
      expect(d.applyStupefied).toHaveBeenCalledTimes(1);
    });
  }
  it("control: a turn-state write with no action yet (lastAction null), another combatant's, a stale turn's, or a non-GM client does nothing", async () => {
    const { S, T, P, combat } = board();
    await startControl(combat, T, S, lash);
    await onTurnStart(combat, T);
    const hooks = fakeHooks();
    const d = deps();
    let gm = true;
    registerControlledHooks(hooks, { isGm: () => gm, deps: () => d });
    await hooks.fire("updateCombat", combat, withState(combat, T, { lastAction: null }));
    await hooks.fire("updateCombat", combat, withState(combat, P, { lastAction: { type: "stride" } }));
    await hooks.fire("updateCombat", combat, withState(combat, T, { lastAction: { type: "stride" }, round: combat.round - 1 }));
    await hooks.fire("updateCombat", combat, { round: 2 }); // an unrelated update
    gm = false;
    await hooks.fire("updateCombat", combat, withState(combat, T, { lastAction: { type: "stride" } }));
    expect(controlledOf(T)).not.toBeNull();
    expect(d.applyStupefied).not.toHaveBeenCalled();
  });
  it("a ForcedDeletion agentTurnState (the flag unset in an update diff) is no turn state", async () => {
    const { S, T, combat } = board();
    await startControl(combat, T, S, lash);
    await onTurnStart(combat, T);
    const hooks = fakeHooks();
    const d = deps();
    registerControlledHooks(hooks, { isGm: () => true, deps: () => d });
    combat.getFlag = () => ({ _operation: "ForcedDeletion" });
    await hooks.fire("updateCombat", combat, { flags: { [M]: { agentTurnState: { _operation: "ForcedDeletion" } } } });
    expect(controlledOf(T)).not.toBeNull();
  });
});
