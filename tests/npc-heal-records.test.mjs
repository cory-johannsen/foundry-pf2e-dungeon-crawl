import { describe, it, expect, vi } from "vitest";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import {
  LOCKOUT_FLAG, COUNTER_FLAG, entrySlug, lockedOut, withLockout, recordLockout, readCounter, counterAfterRoll, ensureCounter, spendCounter,
} from "../scripts/npc-heal-records.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1935: the lockout and counter live in actor flags written the way Foundry writes them (dots expand, objects merge, -= deletes).
const MOD = "pf2e-dungeon-crawl";
function actorWithFlags(initial = {}, { failWrites = false, failReads = false } = {}) {
  const store = structuredClone(initial);
  return {
    store,
    getFlag: (m, k) => { if (failReads) throw new Error("read"); return m === MOD ? store[k] : undefined; },
    setFlag: vi.fn(async (m, k, v) => { if (failWrites) throw new Error("write"); foundrySetFlag(store, k, v); }),
  };
}
const spec = { key: "blood-berries", rollFormula: "1d6+3", sourceItem: { name: "Blood Berries", descriptionHash: descriptionHash("<p>text</p>") } };

describe("entrySlug", () => {
  it("is the kebab part of the table key", () => {
    expect(entrySlug({ key: "own-state|absorb-the-bloom" })).toBe("absorb-the-bloom");
  });
});

describe("lockedOut / withLockout / recordLockout (#1935)", () => {
  it("is locked strictly before the expiry and free exactly at it", () => {
    const a = actorWithFlags({ [LOCKOUT_FLAG]: { "absorb-the-bloom": 1000 + 86400 } });
    expect(lockedOut(a, "absorb-the-bloom", 1000)).toBe(true);
    expect(lockedOut(a, "absorb-the-bloom", 1000 + 86399)).toBe(true);
    expect(lockedOut(a, "absorb-the-bloom", 1000 + 86400)).toBe(false);
    expect(lockedOut(a, "other", 1000)).toBe(false);
  });
  it("an unreadable or malformed record is not locked", () => {
    expect(lockedOut(actorWithFlags({}, { failReads: true }), "x", 5)).toBe(false);
    expect(lockedOut(actorWithFlags({ [LOCKOUT_FLAG]: "junk" }), "x", 5)).toBe(false);
    expect(lockedOut(actorWithFlags({ [LOCKOUT_FLAG]: { x: "soon" } }), "x", 5)).toBe(false);
    expect(lockedOut(null, "x", 5)).toBe(false);
  });
  it("withLockout never mutates, sets the expiry and prunes expired keys with -= markers", () => {
    const record = { old: 10, live: 9999 };
    const patch = withLockout(record, "absorb-the-bloom", 1000 + 86400, 1000);
    expect(record).toEqual({ old: 10, live: 9999 });
    expect(patch).toEqual({ "absorb-the-bloom": 87400, "-=old": null });
  });
  it("recordLockout writes through a Foundry-faithful flag store, merging and pruning", async () => {
    const a = actorWithFlags({ [LOCKOUT_FLAG]: { old: 10, live: 9999 } });
    expect(await recordLockout(a, "absorb-the-bloom", 86400, 1000)).toBe(true);
    expect(a.store[LOCKOUT_FLAG]).toEqual({ live: 9999, "absorb-the-bloom": 87400 });
    expect(lockedOut(a, "absorb-the-bloom", 1000 + 86399)).toBe(true);
    expect(lockedOut(a, "absorb-the-bloom", 1000 + 86400)).toBe(false);
  });
  it("a failed write logs and reports false, never throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actorWithFlags({}, { failWrites: true });
    expect(await recordLockout(a, "x", 60, 0)).toBe(false);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("counters (#1935)", () => {
  it("readCounter: null when absent, the integer when stored, 0 when unreadable", () => {
    expect(readCounter(actorWithFlags(), "blood-berries")).toBeNull();
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: {} }), "blood-berries")).toBeNull();
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": 5 } }), "blood-berries")).toBe(5);
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": 0 } }), "blood-berries")).toBe(0);
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": "many" } }), "blood-berries")).toBe(0);
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": -2 } }), "blood-berries")).toBe(0);
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: "junk" }), "blood-berries")).toBe(0);
    expect(readCounter(actorWithFlags({}, { failReads: true }), "blood-berries")).toBe(0);
  });
  it("counterAfterRoll returns the stored value without rolling", async () => {
    const roll = vi.fn(async () => 9);
    const out = await counterAfterRoll(actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": 2 } }), spec, { roll, itemText: "<p>text</p>" });
    expect(out).toEqual({ value: 2, rolled: false });
    expect(roll).not.toHaveBeenCalled();
  });
  it("counterAfterRoll rolls once when the source item still hashes to the pin, else 0 without rolling", async () => {
    const roll = vi.fn(async () => 7);
    expect(await counterAfterRoll(actorWithFlags(), spec, { roll, itemText: "<p>text</p>" })).toEqual({ value: 7, rolled: true });
    expect(roll).toHaveBeenCalledWith("1d6+3");
    roll.mockClear();
    expect(await counterAfterRoll(actorWithFlags(), spec, { roll, itemText: "<p>changed</p>" })).toEqual({ value: 0, rolled: false });
    expect(await counterAfterRoll(actorWithFlags(), spec, { roll, itemText: undefined })).toEqual({ value: 0, rolled: false });
    expect(roll).not.toHaveBeenCalled();
  });
  it("a roll that is not a non-negative integer (or throws) is 0", async () => {
    expect((await counterAfterRoll(actorWithFlags(), spec, { roll: async () => NaN, itemText: "<p>text</p>" })).value).toBe(0);
    expect((await counterAfterRoll(actorWithFlags(), spec, { roll: async () => { throw new Error("x"); }, itemText: "<p>text</p>" })).value).toBe(0);
  });
  it("ensureCounter rolls once and stores; a second call does not re-roll; two actors are independent", async () => {
    const roll = vi.fn().mockResolvedValueOnce(6).mockResolvedValueOnce(4);
    const a = actorWithFlags();
    const b = actorWithFlags();
    expect(await ensureCounter(a, spec, { roll, itemText: "<p>text</p>" })).toBe(6);
    expect(await ensureCounter(a, spec, { roll, itemText: "<p>text</p>" })).toBe(6);
    expect(await ensureCounter(b, spec, { roll, itemText: "<p>text</p>" })).toBe(4);
    expect(roll).toHaveBeenCalledTimes(2);
    // #2151: the counter is a list of cluster expiries (the test clock is 0, so each expires at 86400)
    expect(a.store[COUNTER_FLAG]).toEqual({ "blood-berries": Array(6).fill(86400) });
    expect(b.store[COUNTER_FLAG]).toEqual({ "blood-berries": Array(4).fill(86400) });
  });
  it("a changed source item stores nothing and reads 0", async () => {
    const a = actorWithFlags();
    expect(await ensureCounter(a, spec, { roll: async () => 5, itemText: "<p>changed</p>" })).toBe(0);
    expect(a.store[COUNTER_FLAG]).toBeUndefined();
  });
  it("spendCounter uses one cluster, stops at none and returns false then (#2151: the list form)", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [900, 800] } });
    expect(await spendCounter(a, "blood-berries", 0)).toBe(true);
    expect(a.store[COUNTER_FLAG]["blood-berries"]).toEqual([900]);
    expect(await spendCounter(a, "blood-berries", 0)).toBe(true);
    expect(await spendCounter(a, "blood-berries", 0)).toBe(false);
    expect(a.store[COUNTER_FLAG]["blood-berries"]).toEqual([]);
  });
  it("a failed counter write logs and does not throw", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [9000, 9100] } }, { failWrites: true });
    expect(await spendCounter(a, "blood-berries", 0)).toBe(false);
    err.mockRestore();
  });
});
