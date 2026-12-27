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
  spendDancingActions,
  startTurnDancing,
  dancingActionsUsed,
  setForcedActionsCore,
  lockReactions,
  DANCE_STRIDE_TOWARD,
  foldResults,
  dancingReportParts,
} from "../scripts/forced-actions.mjs";
import { readFileSync } from "node:fs";
import { readScriptText } from "./helpers/combat-source.mjs";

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

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// spending the actions at the start of the turn (#3450 Task 3)

const LANG = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
/** game.i18n.format over the real lang/en.json: `{x}` replaced from data; a missing key stays the key (so a missing word fails the assertion). */
const realLocalize = (key, data = {}) => (LANG[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(data[k] ?? `{${k}}`));
const REPORT = "PF2EDC.Dungeon.Trap.Reaction.DancingReport";

/** A live-shaped combatant: the NPC's land Speed is at `system.movement.speeds.land.value` (the derived path stepToward reads; the source `attributes.speed` is not it). */
function turnOf({ count = 2, speed = 30, conditions = [], player = false, flags = {}, id = "n1" } = {}) {
  const a = actor({ id, flags: { [FORCED_ACTIONS_FLAG]: { source: "htok", count, kind: "stride", fraction: 0.5 } }, conditions });
  a.system = { movement: { speeds: { land: { value: speed } } }, attributes: { speed: { value: speed } } };
  const combatant = { id: `cb-${id}`, name: id, actor: a, isDefeated: false, getFlag: (m, k) => (m === MODULE_ID ? flags[k] : undefined) };
  const combat = { id: "c1", round: 2, turn: 1, combatant, combatants: [combatant] };
  let state = { actionsRemaining: 3, mapIncrement: 0 };
  const foe = { combatant: { id: "foe", name: "Orc Brute" }, distanceSquares: 8 }; // live: nearestOpponent -> { combatant, distanceSquares }
  const deps = {
    isPlayerTurn: () => player,
    stepToward: vi.fn(async () => "moved"),
    nearestOpponent: vi.fn(() => foe),
    getTurnState: vi.fn(() => ({ ...state })),
    setTurnState: vi.fn(async (_c, _id, next) => { state = next; }),
    lockReactions: vi.fn(async () => true),
    whisper: vi.fn(async () => {}),
    localize: realLocalize,
  };
  return { a, combatant, combat, deps, foe, state: () => state };
}

describe("spendDancingActions", () => {
  it("an AI creature with count 2 and Speed 30 spends exactly 2 Strides of at most 15 ft toward the nearest foe and plans the rest of its turn with 1 action", async () => {
    const t = turnOf({ count: 2, speed: 30 });
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 2, damaged: false });
    expect(t.deps.stepToward).toHaveBeenCalledTimes(2);
    for (const call of t.deps.stepToward.mock.calls) expect(call).toEqual([t.combat, t.combatant, t.foe.combatant, 8, { maxFeet: 15 }]);
    expect(t.state().actionsRemaining).toBe(1);
    expect(t.deps.lockReactions).toHaveBeenCalledOnce();
    expect(t.deps.whisper).toHaveBeenCalledOnce(); // #3701: the report, nothing else
    expect(t.deps.whisper.mock.calls[0][0]).toBe(REPORT);
    expect(DANCE_STRIDE_TOWARD).toBe("nearestOpponent");
  });
  it.each([[1, 2], [2, 1], [3, 0]])("a count of %i leaves %i of the 3 actions", async (count, left) => {
    const t = turnOf({ count });
    const r = await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(r.spent).toBe(count);
    expect(t.deps.stepToward).toHaveBeenCalledTimes(count);
    expect(t.state().actionsRemaining).toBe(left);
  });
  it("a count above the actions it can use leaves 0 and Strides only as many times as it has actions; the damage is the routine's, never doubled here", async () => {
    const t = turnOf({ count: 3, conditions: [["slowed", 1]] }); // 2 available
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 2, damaged: false });
    expect(t.deps.stepToward).toHaveBeenCalledTimes(2);
    expect(t.state().actionsRemaining).toBe(0);
    expect(t.a.applyDamage).toBeUndefined(); // nothing here can damage it
  });
  it("a stunned creature with a count has no action to spend: no Stride, 0 left", async () => {
    const t = turnOf({ count: 2, conditions: [["stunned", 3]] });
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 0, damaged: false });
    expect(t.deps.stepToward).not.toHaveBeenCalled();
    expect(t.state().actionsRemaining).toBe(0);
  });
  it("a player character gets only the card: no Stride, no action lost, its reaction still held", async () => {
    const t = turnOf({ count: 2, player: true });
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 0, damaged: false });
    expect(t.deps.whisper).toHaveBeenCalledWith("PF2EDC.Dungeon.Trap.Reaction.DancingCard", { name: "n1", count: 2 });
    expect(t.deps.stepToward).not.toHaveBeenCalled();
    expect(t.deps.setTurnState).not.toHaveBeenCalled();
    expect(t.deps.lockReactions).toHaveBeenCalledOnce();
    expect(dancingActionsUsed(t.combat, t.combatant)).toBe(0);
  });
  it("with no way to tell who plays the creature it is treated as a player (the card, never a silent Stride)", async () => {
    const t = turnOf({ count: 2 });
    delete t.deps.isPlayerTurn;
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(t.deps.whisper).toHaveBeenCalledOnce();
    expect(t.deps.stepToward).not.toHaveBeenCalled();
  });
  it("a creature with no record is untouched", async () => {
    const t = turnOf({ count: 2 });
    await clearForcedActions(t.a);
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 0, damaged: false });
    for (const k of ["stepToward", "setTurnState", "lockReactions", "whisper"]) expect(t.deps[k], k).not.toHaveBeenCalled();
  });
  it("is idempotent within a turn (a second hook fire spends nothing) and fresh on the next turn", async () => {
    const t = turnOf({ count: 1 });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(t.deps.stepToward).toHaveBeenCalledTimes(1);
    expect(dancingActionsUsed(t.combat, t.combatant)).toBe(1);
    expect(dancingActionsUsed({ ...t.combat, round: 3 }, t.combatant)).toBe(0);
    await spendDancingActions({ ...t.combat, round: 3 }, t.combatant, t.deps);
    expect(t.deps.stepToward).toHaveBeenCalledTimes(2);
  });
  it("with no foe in sight the action is still spent dancing, with no Stride asked for", async () => {
    const t = turnOf({ count: 2 });
    t.deps.nearestOpponent = vi.fn(() => null);
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toMatchObject({ spent: 2 });
    expect(t.deps.stepToward).not.toHaveBeenCalled();
    expect(t.state().actionsRemaining).toBe(1);
  });
  it("a creature with no land Speed asks for no Stride (stepToward reads a 0 cap as no cap), and the source attributes.speed path is not read", async () => {
    const t = turnOf({ count: 1, speed: 0 });
    t.a.system.attributes.speed.value = 30; // pack shape only
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(t.deps.stepToward).not.toHaveBeenCalled();
    expect(t.state().actionsRemaining).toBe(2);
  });
  it("one Stride failing is logged and the next still goes; a failing hook never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = turnOf({ count: 2 });
    t.deps.stepToward = vi.fn().mockRejectedValueOnce(new Error("blocked")).mockResolvedValue("moved");
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toMatchObject({ spent: 2 });
    expect(t.deps.stepToward).toHaveBeenCalledTimes(2);
    t.deps.getTurnState = () => { throw new Error("flag"); };
    await expect(spendDancingActions({ ...t.combat, round: 9 }, t.combatant, t.deps)).resolves.toEqual({ spent: 0, damaged: false });
    warn.mockRestore();
  });
  it("a defeated combatant is skipped", async () => {
    const t = turnOf({ count: 2 });
    t.combatant.isDefeated = true;
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 0, damaged: false });
    expect(t.deps.stepToward).not.toHaveBeenCalled();
  });
});

describe("#3701: the GM is told what each dancing Stride did", () => {
  const reportOf = (t) => t.deps.whisper.mock.calls.find((c) => c[0] === REPORT)?.[1];
  const returning = (...results) => { const f = vi.fn(); for (const r of results) f.mockResolvedValueOnce(r); return f; };
  it.each([
    ["moved", "moved"],
    ["disrupted", "stopped by a reaction"],
    ["already-there", "already adjacent to Orc Brute"],
    ["no-speed", "no Speed to move with"],
    ["no-route", "no route to Orc Brute"],
    ["blocked", "blocked on the way to Orc Brute"],
  ])("a Stride that returns %s is reported in its own words", async (result, words) => {
    const t = turnOf({ count: 1 });
    t.deps.stepToward = returning(result);
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(t.deps.whisper).toHaveBeenCalledOnce();
    expect(t.deps.whisper).toHaveBeenCalledWith(REPORT, { name: "n1", count: 1, results: `Stride 1: ${words}` });
    expect(realLocalize(REPORT, reportOf(t))).toBe(`n1 is dancing (1 actions): Stride 1: ${words}.`);
  });
  it("count 4 with a foe 2 squares away: the refused Strides say already adjacent (the live case) and fold; the action is still spent", async () => {
    const t = turnOf({ count: 4 });
    t.deps.nearestOpponent = vi.fn(() => ({ combatant: t.foe.combatant, distanceSquares: 2 }));
    t.deps.stepToward = returning("moved", "already-there", "already-there", "already-there");
    expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual({ spent: 3, damaged: false }); // 3 available of 4
    expect(reportOf(t)).toEqual({ name: "n1", count: 3, results: "Stride 1: moved; Strides 2 and 3: already adjacent to Orc Brute" });
  });
  it("a throwing stepToward records failed and the later Strides still run", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = turnOf({ count: 3 });
    t.deps.stepToward = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue("moved");
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(t.deps.stepToward).toHaveBeenCalledTimes(3);
    expect(reportOf(t).results).toBe("Stride 1: failed; Strides 2 and 3: moved");
    warn.mockRestore();
  });
  it("no land Speed and no opponent each get their own line, with no Stride asked for", async () => {
    const a = turnOf({ count: 2, speed: 0 });
    await spendDancingActions(a.combat, a.combatant, a.deps);
    expect(reportOf(a)).toEqual({ name: "n1", count: 2, results: "Strides 1 and 2: no land Speed" });
    const b = turnOf({ count: 1 });
    b.deps.nearestOpponent = vi.fn(() => null);
    await spendDancingActions(b.combat, b.combatant, b.deps);
    expect(reportOf(b).results).toBe("Stride 1: no opponent to move toward");
    expect(a.deps.stepToward).not.toHaveBeenCalled();
    expect(b.deps.stepToward).not.toHaveBeenCalled();
  });
  it("a run of 3 or more identical results folds as a range, and a different result splits the run", async () => {
    expect(foldResults(["moved", "moved", "moved", "blocked", "moved"])).toEqual([{ first: 1, last: 3, result: "moved" }, { first: 4, last: 4, result: "blocked" }, { first: 5, last: 5, result: "moved" }]);
    expect(foldResults([])).toEqual([]);
    const parts = dancingReportParts(["blocked", "blocked", "blocked"], "Orc Brute", realLocalize);
    expect(parts).toEqual(["Strides 1 to 3: blocked on the way to Orc Brute"]);
  });
  it("a player character gets only the DancingCard, no report; a second call the same turn posts nothing", async () => {
    const p = turnOf({ count: 2, player: true });
    await spendDancingActions(p.combat, p.combatant, p.deps);
    expect(p.deps.whisper.mock.calls.map((c) => c[0])).toEqual(["PF2EDC.Dungeon.Trap.Reaction.DancingCard"]);
    const t = turnOf({ count: 2 });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(t.deps.whisper).toHaveBeenCalledOnce();
  });
  it("a creature that spends nothing (stunned) posts no report", async () => {
    const t = turnOf({ count: 2, conditions: [["stunned", 3]] });
    await spendDancingActions(t.combat, t.combatant, t.deps);
    expect(t.deps.whisper).not.toHaveBeenCalled();
  });
  it("spending is byte-identical whatever the results, and a throwing whisper (or localize) is caught and changes nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const base = turnOf({ count: 2 });
    const want = await spendDancingActions(base.combat, base.combatant, base.deps);
    for (const brk of ["whisper", "localize"]) {
      const t = turnOf({ count: 2 });
      t.deps.stepToward = returning("blocked", "no-route");
      t.deps[brk] = vi.fn(() => { throw new Error("boom"); });
      expect(await spendDancingActions(t.combat, t.combatant, t.deps)).toEqual(want);
      expect(t.state()).toEqual(base.state());
      expect(t.deps.lockReactions).toHaveBeenCalledOnce();
      expect(dancingActionsUsed(t.combat, t.combatant)).toBe(2);
    }
    warn.mockRestore();
  });
  it("the localize default reads game.i18n.format, and every word key is in lang/en.json", async () => {
    for (const r of ["moved", "disrupted", "already-there", "no-speed", "no-route", "blocked", "failed", "no-land-speed", "no-opponent"]) expect(LANG[`PF2EDC.Dungeon.Trap.Reaction.DancingResult.${r}`], r).toBeTruthy();
    for (const k of ["DancingReport", "DancingResult.Stride", "DancingResult.Strides", "DancingResult.RangeAnd", "DancingResult.RangeTo"]) expect(LANG[`PF2EDC.Dungeon.Trap.Reaction.${k}`], k).toBeTruthy();
    globalThis.game = { i18n: { format: vi.fn((k, d) => `${k}|${JSON.stringify(d)}`) } };
    try {
      const t = turnOf({ count: 1 });
      delete t.deps.localize;
      await spendDancingActions(t.combat, t.combatant, t.deps);
      expect(globalThis.game.i18n.format).toHaveBeenCalled();
      expect(reportOf(t).results).toContain("DancingResult.Stride");
    } finally { delete globalThis.game; }
  });
});

describe("lockReactions", () => {
  it("records the combatant's reaction as used for the combat's current round, through the injected markReactionUsed", async () => {
    const mark = vi.fn(async () => {});
    expect(await lockReactions({ round: 4 }, { id: "cb1" }, { markReactionUsed: mark })).toBe(true);
    expect(mark).toHaveBeenCalledWith({ round: 4 }, "cb1", 4);
  });
  it("is a quiet false with nothing wired or a failing write", async () => {
    setForcedActionsCore(null);
    expect(await lockReactions({ round: 1 }, { id: "x" })).toBe(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await lockReactions({ round: 1 }, { id: "x" }, { markReactionUsed: async () => { throw new Error("w"); } })).toBe(false);
    warn.mockRestore();
  });
});

describe("startTurnDancing: the turn-start hook entry", () => {
  const gate = (t, over = {}) => ({ ...t.deps, isActiveGm: () => true, isModuleCombat: () => true, ...over });
  it("plays the current combatant's dancing on the active GM client in a module combat", async () => {
    const t = turnOf({ count: 1 });
    expect(await startTurnDancing(t.combat, gate(t))).toEqual({ spent: 1, damaged: false });
    expect(t.deps.stepToward).toHaveBeenCalledOnce();
  });
  it("does nothing off the active GM, outside a module combat, for a hazard combatant, or with no combatant", async () => {
    const t = turnOf({ count: 1 });
    await startTurnDancing(t.combat, gate(t, { isActiveGm: () => false }));
    await startTurnDancing(t.combat, gate(t, { isModuleCombat: () => false }));
    await startTurnDancing({ ...t.combat, combatant: { ...t.combatant, getFlag: () => true } }, gate(t));
    await startTurnDancing({ ...t.combat, combatant: null }, gate(t));
    expect(t.deps.stepToward).not.toHaveBeenCalled();
    expect(t.deps.lockReactions).not.toHaveBeenCalled();
  });
});

describe("wiring (source reads; the combat core is frozen, #2388)", () => {
  const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("module.mjs hands the combat core over once and plays the dancing in the updateCombat chain before the AI turn is played", () => {
    const m = src("module.mjs");
    expect(m).toMatch(/setForcedActionsCore\(\{[^}]*stepToward[^}]*nearestOpponent[^}]*\}\)/);
    const chain = m.slice(m.indexOf('Hooks.on("updateCombat", async (combat, changes) => {'));
    const at = (needle) => chain.indexOf(needle);
    expect(at("await startTurnDancing(combat)")).toBeGreaterThan(-1);
    expect(at("await startTurnDancing(combat)")).toBeLessThan(at("autoPlayCombatantTurnIfDue(combat);"));
  });
  it("the heuristic turn plans with the actions the dancing left (one call line in dungeon-combat.mjs)", () => {
    expect(src("dungeon-combat.mjs")).toMatch(/const dancing = dancingActionsUsed\(combat, combatant\);\n\s+let actionsLeft = 3 - dancing;/);
    expect(src("dungeon-combat.mjs")).toMatch(/if \(target && \(actionsLeft > 0 \|\| dancing === 0\)\)/);
  });
});
