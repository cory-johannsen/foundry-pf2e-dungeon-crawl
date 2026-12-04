import { describe, it, expect, vi } from "vitest";
import {
  TRACKER_ID,
  trackerShapeOk,
  buildWastedEntry,
  remainingCapacity,
  planWastedWrite,
  appendWastedActions,
} from "../scripts/action-tracker-log.mjs";

// Fixtures mirror pf2e-auto-action-tracker v0.19.1's own flags (see the
// system-entry shape used for its Slowed/Stunned turn-start losses).
const sysEntry = (label, cost) => ({ type: "system", cost, msgId: "System", label, isQuickenedEligible: true, category: "system", linkedMessages: [] });
const actorWith = (conds = {}) => ({ getCondition: (slug) => (conds[slug] === undefined ? null : { slug, value: conds[slug] === true ? 1 : conds[slug] }) });
const FLAGS = (over = {}) => ({ log: [], actionsSpent: 0, reactionsSpent: 0, ...over });
const KEY_LOG = `flags.${TRACKER_ID}.log`;
const KEY_SPENT = `flags.${TRACKER_ID}.actionsSpent`;

describe("buildWastedEntry", () => {
  it("is the tracker's system entry with isQuickenedEligible false", () => {
    expect(buildWastedEntry({ cost: 2, label: "Wasted: Do a Jig!" })).toEqual({
      type: "system", cost: 2, msgId: "System", label: "Wasted: Do a Jig!",
      isQuickenedEligible: false, category: "system", linkedMessages: [],
    });
  });
});

describe("trackerShapeOk", () => {
  it("accepts a normal and an empty flag set", () => {
    expect(trackerShapeOk(FLAGS())).toBe(true);
    expect(trackerShapeOk({})).toBe(true);
    expect(trackerShapeOk(undefined)).toBe(true);
  });
  it("rejects drift", () => {
    expect(trackerShapeOk({ log: "nope" })).toBe(false);
    expect(trackerShapeOk({ log: [], actionsSpent: "2" })).toBe(false);
    expect(trackerShapeOk({ log: [], actionsSpent: NaN })).toBe(false);
  });
});

describe("remainingCapacity", () => {
  it("is 3 for an unaffected actor", () => expect(remainingCapacity({ flags: FLAGS(), actor: actorWith() })).toBe(3));
  it("is 4 when Quickened", () => expect(remainingCapacity({ flags: FLAGS(), actor: actorWith({ quickened: true }) })).toBe(4));
  it("is 1 when Slowed 2", () => expect(remainingCapacity({ flags: FLAGS(), actor: actorWith({ slowed: 2 }) })).toBe(1));
  it("never goes below 0 and Paralyzed is 0", () => {
    expect(remainingCapacity({ flags: FLAGS(), actor: actorWith({ stunned: 5 }) })).toBe(0);
    expect(remainingCapacity({ flags: FLAGS(), actor: actorWith({ paralyzed: true }) })).toBe(0);
  });
  it("subtracts actionsSpent", () => expect(remainingCapacity({ flags: FLAGS({ actionsSpent: 2 }), actor: actorWith() })).toBe(1));
  it("is null when the actor's conditions are unreadable", () => expect(remainingCapacity({ flags: FLAGS(), actor: {} })).toBeNull());
});

describe("planWastedWrite", () => {
  it("clamps to the remaining capacity", () => {
    const plan = planWastedWrite({ flags: FLAGS({ actionsSpent: 1 }), n: 3, label: "Wasted: X", actor: actorWith({ slowed: 1 }) });
    expect(plan.cost).toBe(1);
    expect(plan.update[KEY_SPENT]).toBe(2);
    expect(plan.update[KEY_LOG]).toEqual([buildWastedEntry({ cost: 1, label: "Wasted: X" })]);
  });
  it("lets a Quickened actor waste 4", () => {
    expect(planWastedWrite({ flags: FLAGS(), n: 4, label: "L", actor: actorWith({ quickened: true }) }).cost).toBe(4);
  });
  it("appends to an existing log", () => {
    const log = [sysEntry("Slowed", 1)];
    const plan = planWastedWrite({ flags: FLAGS({ log, actionsSpent: 1 }), n: 1, label: "L", actor: actorWith({ slowed: 1 }) });
    // capacity 2, 1 spent -> 1 remains
    expect(plan.update[KEY_LOG]).toHaveLength(2);
    expect(plan.update[KEY_LOG][0]).toBe(log[0]);
  });
  it("skips with no capacity", () => {
    expect(planWastedWrite({ flags: FLAGS({ actionsSpent: 3 }), n: 1, label: "L", actor: actorWith() })).toEqual({ skip: "no-capacity" });
  });
  it("skips a duplicate label", () => {
    const flags = FLAGS({ log: [sysEntry("Wasted: X", 1)], actionsSpent: 1 });
    expect(planWastedWrite({ flags, n: 1, label: "Wasted: X", actor: actorWith() })).toEqual({ skip: "duplicate" });
  });
  it("skips on shape drift", () => {
    expect(planWastedWrite({ flags: { log: "x" }, n: 1, label: "L", actor: actorWith() })).toEqual({ skip: "shape" });
    expect(planWastedWrite({ flags: { log: [], actionsSpent: "2" }, n: 1, label: "L", actor: actorWith() })).toEqual({ skip: "shape" });
  });
  it("clamps to 3 and warns once-worthy when capacity is unreadable", () => {
    const warn = vi.fn();
    const plan = planWastedWrite({ flags: FLAGS(), n: 5, label: "L", actor: {}, warn });
    expect(plan.cost).toBe(3);
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("ignores n <= 0", () => {
    expect(planWastedWrite({ flags: FLAGS(), n: 0, label: "L", actor: actorWith() })).toEqual({ skip: "no-capacity" });
  });
});

describe("appendWastedActions", () => {
  const combatant = (flags, update = vi.fn(async () => {})) => ({
    actor: actorWith(),
    getFlag: (ns, key) => (ns === TRACKER_ID ? flags[key] : undefined),
    flags: { [TRACKER_ID]: flags },
    update,
  });
  it("updates once with both keys", async () => {
    const c = combatant(FLAGS());
    const r = await appendWastedActions(c, { n: 2, label: "Wasted: X" }, { isGM: true });
    expect(r).toEqual({ written: true, cost: 2 });
    expect(c.update).toHaveBeenCalledTimes(1);
    const arg = c.update.mock.calls[0][0];
    expect(Object.keys(arg).sort()).toEqual([KEY_LOG, KEY_SPENT].sort());
    expect(arg[KEY_SPENT]).toBe(2);
  });
  it("refuses on a non-GM", async () => {
    const c = combatant(FLAGS());
    expect(await appendWastedActions(c, { n: 1, label: "L" }, { isGM: false })).toEqual({ written: false, reason: "not-gm" });
    expect(c.update).not.toHaveBeenCalled();
  });
  it("reports skips as reasons without writing", async () => {
    const c = combatant(FLAGS({ log: [sysEntry("L", 1)], actionsSpent: 1 }));
    expect(await appendWastedActions(c, { n: 1, label: "L" }, { isGM: true })).toEqual({ written: false, reason: "duplicate" });
    expect(c.update).not.toHaveBeenCalled();
  });
  it("returns write-failed on a rejected update", async () => {
    const c = combatant(FLAGS(), vi.fn(async () => { throw new Error("boom"); }));
    expect(await appendWastedActions(c, { n: 1, label: "L" }, { isGM: true })).toEqual({ written: false, reason: "write-failed" });
  });
});
