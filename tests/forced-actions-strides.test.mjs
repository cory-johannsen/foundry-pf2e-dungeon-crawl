// #4192: spendDancingActions records one { result, from, to } per spent action in the record's spent.strides (at most 3), in a SECOND write after the stamp, so a verifier can read what a held dancing turn did.
// Fixtures follow tests/forced-actions.test.mjs: a flag store behind getFlag/setFlag, a numeric record, a token with x/y.
import { describe, it, expect, vi } from "vitest";
import { FORCED_ACTIONS_FLAG, readForcedActions, setForcedActions, markImmuneNoted, spendDancingActions, recordStrides } from "../scripts/forced-actions.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function turnOf({ count = 2, conditions = [], player = false, speed = 30, withToken = true } = {}) {
  const store = { [FORCED_ACTIONS_FLAG]: { source: "htok", count, kind: "stride", fraction: 0.5 } };
  const writes = [];
  const a = {
    id: "n1", name: "n1",
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { writes.push(structuredClone(v)); store[k] = v; }),
    itemTypes: { condition: conditions.map(([slug, value]) => ({ slug, value, system: { slug, value: { value } } })), effect: [] },
    conditions: { [Symbol.iterator]: () => conditions.map(([slug, value]) => ({ slug, value }))[Symbol.iterator]() },
    system: { movement: { speeds: { land: { value: speed } } }, attributes: { speed: { value: speed } } },
  };
  const token = withToken ? { x: 0, y: 0 } : undefined;
  const combatant = { id: "cb-n1", name: "n1", actor: a, token, isDefeated: false, getFlag: () => undefined };
  const combat = { id: "c1", round: 2, turn: 1, combatant, combatants: [combatant] };
  let state = { actionsRemaining: 3, mapIncrement: 0 };
  const foe = { combatant: { id: "foe", name: "Orc Brute" }, distanceSquares: 8 };
  const deps = {
    isPlayerTurn: () => player,
    stepToward: vi.fn(async () => { if (token) token.x += 100; return "moved"; }),
    nearestOpponent: vi.fn(() => foe),
    getTurnState: vi.fn(() => ({ ...state })),
    setTurnState: vi.fn(async (_c, _id, next) => { state = next; }),
    lockReactions: vi.fn(async () => true),
    whisper: vi.fn(async () => {}),
  };
  return { a, combatant, combat, deps, token, writes, store };
}

describe("spent.strides", () => {
  it("records one stride per spent action with the positions before and after, in order", async () => {
    const t = turnOf({ count: 2 });
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 2, damaged: false });
    expect(readForcedActions(t.a).spent.strides).toEqual([
      { result: "moved", from: { x: 0, y: 0 }, to: { x: 100, y: 0 } },
      { result: "moved", from: { x: 100, y: 0 }, to: { x: 200, y: 0 } },
    ]);
    expect(readForcedActions(t.a).spent).toMatchObject({ stamp: "c1:2:1", spent: 2, used: 2 });
  });
  it("the stamp is written BEFORE the Strides and strides in a second write after them (order kept)", async () => {
    const t = turnOf({ count: 2 });
    const order = [];
    t.a.setFlag.mockImplementation(async (m, k, v) => { order.push(v.spent?.strides ? "strides" : "stamp"); t.store[k] = v; });
    t.deps.stepToward.mockImplementation(async () => { order.push("stride"); return "moved"; });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(order).toEqual(["stamp", "stride", "stride", "strides"]);
  });
  it("a capped count (3 with 2 available) records two", async () => {
    const t = turnOf({ count: 3, conditions: [["slowed", 1]] });
    expect((await spendDancingActions(t.combat, t.combatant, t.deps)).spent).toBe(2);
    expect(readForcedActions(t.a).spent.strides).toHaveLength(2);
  });
  it("never more than 3", async () => {
    const t = turnOf({ count: 5 });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(readForcedActions(t.a).spent.strides).toHaveLength(3);
    await recordStrides(t.a, Array.from({ length: 7 }, () => ({ result: "moved", from: null, to: null })));
    expect(readForcedActions(t.a).spent.strides).toHaveLength(3);
  });
  it("no-opponent and no-land-speed are recorded with from equal to to", async () => {
    const a = turnOf({ count: 2 });
    a.deps.nearestOpponent.mockReturnValue(null);
    await spendDancingActions(a.combat, a.combatant, a.deps);
    expect(readForcedActions(a.a).spent.strides).toEqual([
      { result: "no-opponent", from: { x: 0, y: 0 }, to: { x: 0, y: 0 } },
      { result: "no-opponent", from: { x: 0, y: 0 }, to: { x: 0, y: 0 } },
    ]);
    const b = turnOf({ count: 1, speed: 0 });
    await spendDancingActions(b.combat, b.combatant, b.deps);
    expect(readForcedActions(b.a).spent.strides[0]).toMatchObject({ result: "no-land-speed", from: { x: 0, y: 0 }, to: { x: 0, y: 0 } });
  });
  it("a throwing stepToward records failed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = turnOf({ count: 1 });
    t.deps.stepToward.mockRejectedValue(new Error("boom"));
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(readForcedActions(t.a).spent.strides).toEqual([{ result: "failed", from: { x: 0, y: 0 }, to: { x: 0, y: 0 } }]);
    warn.mockRestore();
  });
  it("a combatant with no token position records null positions", async () => {
    const t = turnOf({ count: 1, withToken: false });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(readForcedActions(t.a).spent.strides).toEqual([{ result: "moved", from: null, to: null }]);
  });
  it("a player character: spent 0 and no strides", async () => {
    const t = turnOf({ count: 2, player: true });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(readForcedActions(t.a).spent).toMatchObject({ spent: 0, used: 0 });
    expect(readForcedActions(t.a).spent.strides).toBeUndefined();
  });
  it("idempotent: a second call in the same turn rewrites nothing", async () => {
    const t = turnOf({ count: 2 });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    const before = t.a.setFlag.mock.calls.length;
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 0, damaged: false });
    expect(t.a.setFlag.mock.calls.length).toBe(before);
  });
  it("setForcedActions and markImmuneNoted keep spent.strides", async () => {
    const t = turnOf({ count: 2 });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    const strides = readForcedActions(t.a).spent.strides;
    await setForcedActions(t.a, { source: "htok", count: 2 });
    expect(readForcedActions(t.a).spent.strides).toEqual(strides);
    await markImmuneNoted(t.a);
    expect(readForcedActions(t.a).spent.strides).toEqual(strides);
    expect(readForcedActions(t.a).immuneNoted).toBe(true);
  });
  it("recordStrides keeps immuneNoted, writes nothing without a spent entry or strides, and a failed write is swallowed", async () => {
    const t = turnOf({ count: 2 });
    await recordStrides(t.a, [{ result: "moved", from: null, to: null }]); // no spent yet
    expect(t.a.setFlag).not.toHaveBeenCalled();
    await spendDancingActions(t.combat, t.combatant, t.deps);
    await markImmuneNoted(t.a);
    const n = t.a.setFlag.mock.calls.length;
    await recordStrides(t.a, []);
    await recordStrides(t.a, null);
    expect(t.a.setFlag.mock.calls.length).toBe(n);
    await recordStrides(t.a, [{ result: "moved", from: null, to: null }]);
    expect(readForcedActions(t.a).immuneNoted).toBe(true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    t.a.setFlag.mockRejectedValue(new Error("nope"));
    await expect(recordStrides(t.a, [{ result: "moved", from: null, to: null }])).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it("a failed strides write does not change the spend result", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = turnOf({ count: 2 });
    let n = 0;
    t.a.setFlag.mockImplementation(async (m, k, v) => { n += 1; if (v.spent?.strides) throw new Error("nope"); t.store[k] = v; });
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 2, damaged: false });
    expect(t.deps.whisper).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
