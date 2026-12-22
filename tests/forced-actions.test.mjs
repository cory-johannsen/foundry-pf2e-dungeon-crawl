import { describe, it, expect, vi } from "vitest";
import {
  FORCED_ACTIONS_FLAG,
  readForcedActions,
  setForcedActions,
  adjustForcedActions,
  clearForcedActions,
  clearAllForcedActions,
  actionsAvailable,
  overloadDamage,
  strideFeet,
} from "../scripts/forced-actions.mjs";

// #3450: the per-creature forced-actions record (Dance of Death's dancing count). Fixtures are LIVE-shaped: a flag store behind
// getFlag/setFlag/unsetFlag (v14: unsetFlag is a ForcedDeletion in an update diff, so nothing here reads a diff), a numeric record (no Set),
// and conditions as the live ConditionPF2e iterables (`itemTypes.condition`, items with `slug` and `value`).
const MODULE_ID = "pf2e-dungeon-crawl";

function actor({ id = "a1", flags = {}, conditions = [], effects = [], troop = null } = {}) {
  const store = { ...flags };
  const a = {
    id,
    name: id,
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    itemTypes: { condition: conditions.map(([slug, value]) => ({ slug, value, system: { slug, value: { value } } })), effect: effects },
    conditions: { [Symbol.iterator]: () => conditions.map(([slug, value]) => ({ slug, value }))[Symbol.iterator]() },
    store,
  };
  if (troop) Object.assign(a, { type: "npc", otherSegments: troop, system: { traits: { value: ["troop"] } } });
  return a;
}

describe("the record: set, read, adjust, clear", () => {
  it("sets and reads { source, count, kind, fraction }", async () => {
    const a = actor();
    await setForcedActions(a, { source: "haz1", count: 2 });
    expect(readForcedActions(a)).toMatchObject({ source: "haz1", count: 2, kind: "stride", fraction: 0.5 });
    expect(a.store[FORCED_ACTIONS_FLAG]).toMatchObject({ count: 2 });
  });
  it("a count of 0 (or below) clears the flag instead of storing 0", async () => {
    const a = actor({ flags: { [FORCED_ACTIONS_FLAG]: { source: "h", count: 1, kind: "stride", fraction: 0.5 } } });
    await setForcedActions(a, { source: "h", count: 0 });
    expect(readForcedActions(a)).toBeNull();
    expect(a.unsetFlag).toHaveBeenCalled();
    await setForcedActions(a, { source: "h", count: -3 });
    expect(readForcedActions(a)).toBeNull();
  });
  it("adjust returns the new count and floors it at 0", async () => {
    const a = actor();
    expect(await adjustForcedActions(a, 1, "h")).toBe(1);
    expect(await adjustForcedActions(a, 2, "h")).toBe(3);
    expect(await adjustForcedActions(a, -1, "h")).toBe(2);
    expect(await adjustForcedActions(a, -5, "h")).toBe(0);
    expect(readForcedActions(a)).toBeNull();
  });
  it("adjusting -1 from no record stays 0 and leaves no flag", async () => {
    const a = actor();
    expect(await adjustForcedActions(a, -1, "h")).toBe(0);
    expect(a.setFlag).not.toHaveBeenCalled();
    expect(readForcedActions(a)).toBeNull();
  });
  it("a record that is not a positive-integer count reads as no record (fail closed)", () => {
    for (const bad of [null, "x", { count: 0 }, { count: -1 }, { count: 1.5 }, { count: "2" }, []]) {
      expect(readForcedActions(actor({ flags: { [FORCED_ACTIONS_FLAG]: bad } })), JSON.stringify(bad)).toBeNull();
    }
  });
  it("clearForcedActions removes the flag and the Off-Guard effect it granted (matched by the module flag), nothing else", async () => {
    const mine = { id: "e1", flags: { [MODULE_ID]: { forcedActionsEffect: "haz1" } }, delete: vi.fn(async () => {}) };
    const other = { id: "e2", flags: {}, delete: vi.fn(async () => {}) };
    const a = actor({ flags: { [FORCED_ACTIONS_FLAG]: { source: "haz1", count: 2, kind: "stride", fraction: 0.5 } }, effects: [mine, other] });
    await clearForcedActions(a);
    expect(readForcedActions(a)).toBeNull();
    expect(mine.delete).toHaveBeenCalledOnce();
    expect(other.delete).not.toHaveBeenCalled();
  });
});

describe("clearAllForcedActions", () => {
  const rec = (source) => ({ [FORCED_ACTIONS_FLAG]: { source, count: 1, kind: "stride", fraction: 0.5 } });
  it("clears every combatant's and scene token's record of that source, leaving other sources alone", async () => {
    const a = actor({ id: "a", flags: rec("h1") });
    const b = actor({ id: "b", flags: rec("h2") });
    const c = actor({ id: "c", flags: rec("h1") }); // on the scene, not a combatant
    const combat = { combatants: [{ actor: a }, { actor: b }], scene: { tokens: [{ actor: c }, { actor: a }] } };
    await clearAllForcedActions(combat, "h1");
    expect(readForcedActions(a)).toBeNull();
    expect(readForcedActions(c)).toBeNull();
    expect(readForcedActions(b)).not.toBeNull();
  });
  it("with no source clears them all (combat end), and with no combat uses the scene given", async () => {
    const a = actor({ id: "a", flags: rec("h1") });
    const b = actor({ id: "b", flags: rec("h2") });
    await clearAllForcedActions({ combatants: [{ actor: a }, { actor: b }] });
    expect(readForcedActions(a)).toBeNull();
    expect(readForcedActions(b)).toBeNull();
    const d = actor({ id: "d", flags: rec("h1") });
    await clearAllForcedActions(null, "h1", { scene: { tokens: [{ actor: d }] } });
    expect(readForcedActions(d)).toBeNull();
  });
  it("one actor failing to clear does not stop the next", async () => {
    const a = actor({ id: "a", flags: rec("h1") });
    a.unsetFlag = vi.fn(async () => { throw new Error("boom"); });
    const b = actor({ id: "b", flags: rec("h1") });
    await clearAllForcedActions({ combatants: [{ actor: a }, { actor: b }] });
    expect(readForcedActions(b)).toBeNull();
  });
});

describe("actionsAvailable: 3 minus what slowed and stunned take (stunned overrides slowed)", () => {
  it("is 3 with neither, 2 when slowed 1, 0 when stunned 3", () => {
    expect(actionsAvailable(actor())).toBe(3);
    expect(actionsAvailable(actor({ conditions: [["slowed", 1]] }))).toBe(2);
    expect(actionsAvailable(actor({ conditions: [["stunned", 3]] }))).toBe(0);
  });
  it("floors at 0 (stunned 4, slowed 5)", () => {
    expect(actionsAvailable(actor({ conditions: [["stunned", 4]] }))).toBe(0);
    expect(actionsAvailable(actor({ conditions: [["slowed", 5]] }))).toBe(0);
  });
  it("both: the actions lost to stunned count toward slowed (RAW: stunned 1 and slowed 2 leaves 1, not 0)", () => {
    expect(actionsAvailable(actor({ conditions: [["stunned", 1], ["slowed", 2]] }))).toBe(1);
    expect(actionsAvailable(actor({ conditions: [["stunned", 2], ["slowed", 1]] }))).toBe(1);
  });
  it("a troop reads every segment (the larger value)", () => {
    const seg = actor({ id: "seg2", conditions: [["slowed", 2]] });
    expect(actionsAvailable(actor({ id: "seg1", troop: [seg] }))).toBe(1);
  });
});

describe("overloadDamage", () => {
  it("is 10d6 x1 when the count exceeds the available actions, x2 on a critical failure", () => {
    expect(overloadDamage(4, 3, "failure")).toEqual({ formula: "10d6", multiplier: 1 });
    expect(overloadDamage(4, 3, "criticalFailure")).toEqual({ formula: "10d6", multiplier: 2 });
    expect(overloadDamage(3, 2, "success")).toEqual({ formula: "10d6", multiplier: 1 });
  });
  it("is null when the count fits, equals the actions, or is 0", () => {
    expect(overloadDamage(3, 3, "failure")).toBeNull();
    expect(overloadDamage(2, 3, "criticalFailure")).toBeNull();
    expect(overloadDamage(0, 0, "criticalFailure")).toBeNull();
  });
  it("takes the formula from the caller's row", () => {
    expect(overloadDamage(2, 1, "failure", "8d6")).toEqual({ formula: "8d6", multiplier: 1 });
  });
});

describe("strideFeet", () => {
  it("is half the Speed", () => {
    expect(strideFeet(30)).toBe(15);
    expect(strideFeet(25)).toBe(12.5);
    expect(strideFeet(30, 1)).toBe(30);
    expect(strideFeet(0)).toBe(0);
  });
});
