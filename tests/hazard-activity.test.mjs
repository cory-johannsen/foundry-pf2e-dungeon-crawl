import { describe, it, expect, vi } from "vitest";
import {
  ACTIVE_FLAG,
  QUIET_SECONDS,
  stampActivity,
  readActivity,
  quietLongEnough,
  clearApproachLatches,
  resetIfQuiet,
} from "../scripts/hazard-activity.mjs";

// #3683: the hazard-actor flag `hazardActiveAt` (world seconds) and the quiet-hour reset of the Prelude latches.
// Live shape: the latch is the hazard actor's `hazardReactionLatch` flag, an object { "<entry>|approach|<tokenId>": true, "<entry>|initiative": true, ... };
// Foundry's setFlag is an update() and MERGES an object value into the stored one (an omitted key is NOT removed), so the fixtures below
// come in both flavours: a merging store (live) and a replacing store.
const MODULE_ID = "pf2e-dungeon-crawl";
const KEY = "dance-of-death-prelude";
const LATCH = "hazardReactionLatch";

function actorWith(flags = {}, { merge = true, plain = false } = {}) {
  const store = structuredClone(flags);
  const actor = {
    getFlag: plain ? undefined : (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => {
      store[k] = merge && v && typeof v === "object" && !Array.isArray(v) ? { ...(store[k] ?? {}), ...v } : v;
    }),
    flags: plain ? { [MODULE_ID]: store } : undefined,
    store,
  };
  if (plain) delete actor.getFlag;
  return actor;
}
const LATCHES = { [`${KEY}|approach|t1`]: true, [`${KEY}|approach|t2`]: true, [`${KEY}|initiative`]: true, "steam-jet|t1": "t5", "other-entry|approach|t1": true };
const live = (x) => Object.fromEntries(Object.entries(x).filter(([, v]) => v === true || (v && v !== false)));

describe("constants", () => {
  it("the flag name and the pack's hour", () => {
    expect(ACTIVE_FLAG).toBe("hazardActiveAt");
    expect(QUIET_SECONDS).toBe(3600);
  });
});

describe("quietLongEnough", () => {
  it("3599 s is not quiet enough and 3600 s is", () => {
    expect(quietLongEnough(1000, 1000 + 3599)).toBe(false);
    expect(quietLongEnough(1000, 1000 + 3600)).toBe(true);
  });
  it("no stamp counts as ready; an unreadable clock never does", () => {
    expect(quietLongEnough(null, 5)).toBe(true);
    expect(quietLongEnough(1000, NaN)).toBe(false);
    expect(quietLongEnough(null, undefined)).toBe(false);
    expect(quietLongEnough(1000, Infinity)).toBe(false);
  });
});

describe("readActivity / stampActivity", () => {
  it("reads a numeric stamp through getFlag, and through the plain flags fallback; anything else is null", () => {
    expect(readActivity(actorWith({ [ACTIVE_FLAG]: 77 }))).toBe(77);
    expect(readActivity(actorWith({ [ACTIVE_FLAG]: 77 }, { plain: true }))).toBe(77);
    expect(readActivity(actorWith({}))).toBeNull();
    expect(readActivity(actorWith({ [ACTIVE_FLAG]: "77" }))).toBeNull();
    expect(readActivity(null)).toBeNull();
  });
  it("stamps the world time as a number on the hazard actor", async () => {
    const a = actorWith();
    expect(await stampActivity(a, 4200)).toBe(true);
    expect(a.setFlag).toHaveBeenCalledWith(MODULE_ID, ACTIVE_FLAG, 4200);
    expect(readActivity(a)).toBe(4200);
  });
  it("an unreadable clock writes nothing; a throwing write is a warning and false", async () => {
    const a = actorWith();
    expect(await stampActivity(a, undefined)).toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = { setFlag: vi.fn(async () => { throw new Error("nope"); }), getFlag: () => undefined };
    expect(await stampActivity(bad, 5)).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("clearApproachLatches", () => {
  it("clears that entry's approach and initiative keys and keeps every other key exactly", () => {
    const out = clearApproachLatches(LATCHES, KEY);
    expect(out[`${KEY}|approach|t1`]).toBe(false);
    expect(out[`${KEY}|approach|t2`]).toBe(false);
    expect(out[`${KEY}|initiative`]).toBe(false);
    expect(out["steam-jet|t1"]).toBe("t5");
    expect(out["other-entry|approach|t1"]).toBe(true);
  });
  it("does not mutate its input and tolerates a missing latch", () => {
    const copy = structuredClone(LATCHES);
    clearApproachLatches(LATCHES, KEY);
    expect(LATCHES).toEqual(copy);
    expect(clearApproachLatches(undefined, KEY)).toEqual({});
  });
  it("does not clear a key that only shares a prefix with the entry key", () => {
    const out = clearApproachLatches({ [`${KEY}-2|approach|t1`]: true, [`${KEY}|approachX`]: true }, KEY);
    expect(out).toEqual({ [`${KEY}-2|approach|t1`]: true, [`${KEY}|approachX`]: true });
  });
});

describe.each([["merging store (live)", true], ["replacing store", false]])("resetIfQuiet on a %s", (_n, merge) => {
  it("clears after 3600 s of quiet, keeps the other keys, restamps, and returns true", async () => {
    const a = actorWith({ [LATCH]: LATCHES, [ACTIVE_FLAG]: 1000 }, { merge });
    expect(await resetIfQuiet(a, KEY, 1000 + 3600)).toBe(true);
    expect(live(a.store[LATCH])).toEqual({ "steam-jet|t1": "t5", "other-entry|approach|t1": true });
    expect(a.store[ACTIVE_FLAG]).toBe(4600);
  });
  it("keeps everything at 3599 s and at 600 s", async () => {
    for (const dt of [3599, 600]) {
      const a = actorWith({ [LATCH]: LATCHES, [ACTIVE_FLAG]: 1000 }, { merge });
      expect(await resetIfQuiet(a, KEY, 1000 + dt)).toBe(false);
      expect(a.store[LATCH]).toEqual(LATCHES);
      expect(a.setFlag).not.toHaveBeenCalled();
    }
  });
  it("an old world's latch with no stamp is cleared once, then stamped", async () => {
    const a = actorWith({ [LATCH]: LATCHES }, { merge });
    expect(await resetIfQuiet(a, KEY, 9000)).toBe(true);
    expect(live(a.store[LATCH])).toEqual({ "steam-jet|t1": "t5", "other-entry|approach|t1": true });
    expect(a.store[ACTIVE_FLAG]).toBe(9000);
    expect(await resetIfQuiet(a, KEY, 9100)).toBe(false); // once
  });
  it("no latch and no stamp: nothing is written", async () => {
    const a = actorWith({}, { merge });
    expect(await resetIfQuiet(a, KEY, 9000)).toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
  });
  it("quiet but no latches of that entry: nothing is written", async () => {
    const a = actorWith({ [LATCH]: { "steam-jet|t1": "t5" }, [ACTIVE_FLAG]: 0 }, { merge });
    expect(await resetIfQuiet(a, KEY, 99999)).toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
  });
  it("an unreadable clock clears nothing", async () => {
    const a = actorWith({ [LATCH]: LATCHES }, { merge });
    expect(await resetIfQuiet(a, KEY, undefined)).toBe(false);
    expect(a.store[LATCH]).toEqual(LATCHES);
  });
  it("a throwing setFlag returns false and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = actorWith({ [LATCH]: LATCHES, [ACTIVE_FLAG]: 0 }, { merge });
    a.setFlag = vi.fn(async () => { throw new Error("nope"); });
    await expect(resetIfQuiet(a, KEY, 99999)).resolves.toBe(false);
    warn.mockRestore();
  });
  it("works through the plain flags fallback (no getFlag)", async () => {
    const a = actorWith({ [LATCH]: LATCHES, [ACTIVE_FLAG]: 0 }, { merge, plain: true });
    expect(await resetIfQuiet(a, KEY, 5000)).toBe(true);
  });
});

describe("stampIfMissing (#3683)", () => {
  it("stamps when there is none and never moves an existing stamp (0 counts as a stamp)", async () => {
    const { stampIfMissing } = await import("../scripts/hazard-activity.mjs");
    const a = actorWith({});
    expect(await stampIfMissing(a, 50)).toBe(true);
    expect(await stampIfMissing(a, 99)).toBe(false);
    expect(a.store[ACTIVE_FLAG]).toBe(50);
    const z = actorWith({ [ACTIVE_FLAG]: 0 });
    expect(await stampIfMissing(z, 99)).toBe(false);
    expect(z.store[ACTIVE_FLAG]).toBe(0);
  });
});
