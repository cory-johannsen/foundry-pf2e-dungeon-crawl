// tests/game-clock.test.mjs
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ROOM_KIND_TIME_COST_DEFAULTS,
  mergeRoomKindTimeCosts,
  minutesForRoomResolution,
  isValidRoomKindTimeCostUpdate,
  feetToMinutesAtSlowestSpeed,
  corridorLengthFeetFromSegments,
  advanceGameTime,
} from "../scripts/game-clock.mjs";

function installGameStub({ roomKindTimeCosts = undefined, isGM = true, advance = vi.fn(async () => {}) } = {}) {
  globalThis.game = {
    settings: {
      get: (moduleId, key) => (key === "roomKindTimeCosts" ? roomKindTimeCosts : undefined),
    },
    user: { isGM },
    time: { advance },
  };
  return advance;
}

describe("ROOM_KIND_TIME_COST_DEFAULTS", () => {
  it("matches the approved spec defaults", () => {
    expect(ROOM_KIND_TIME_COST_DEFAULTS).toEqual({
      skill_challenge: 1,
      puzzle: 1,
      trap: 0,
      narrative: 0,
      treasure: 0,
    });
  });
});

describe("mergeRoomKindTimeCosts", () => {
  it("falls back to defaults for every key when stored is undefined", () => {
    expect(mergeRoomKindTimeCosts(undefined)).toEqual(ROOM_KIND_TIME_COST_DEFAULTS);
  });

  it("overrides only the keys present in stored", () => {
    expect(mergeRoomKindTimeCosts({ puzzle: 2 })).toEqual({
      ...ROOM_KIND_TIME_COST_DEFAULTS,
      puzzle: 2,
    });
  });
});

describe("minutesForRoomResolution", () => {
  beforeEach(() => installGameStub());

  it("returns the per-attempt default times attempts for a registry kind", () => {
    expect(minutesForRoomResolution("skill_challenge", { attempts: 3 })).toBe(3);
  });

  it("defaults attempts to 1 when omitted", () => {
    expect(minutesForRoomResolution("puzzle")).toBe(1);
  });

  it("returns 0 for a kind with a 0-minute default regardless of attempts", () => {
    expect(minutesForRoomResolution("trap", { attempts: 5 })).toBe(0);
  });

  it("returns 0 for a kind with no registry entry at all (combat/safe_rest/safe_entry/unknown)", () => {
    expect(minutesForRoomResolution("combat", { attempts: 5 })).toBe(0);
    expect(minutesForRoomResolution("safe_rest")).toBe(0);
    expect(minutesForRoomResolution("safe_entry")).toBe(0);
    expect(minutesForRoomResolution("some_future_kind")).toBe(0);
  });

  it("reads an agent-tuned override from the world setting", () => {
    installGameStub({ roomKindTimeCosts: { puzzle: 4 } });
    expect(minutesForRoomResolution("puzzle", { attempts: 2 })).toBe(8);
  });
});

describe("isValidRoomKindTimeCostUpdate", () => {
  it("accepts a known kind with a non-negative finite number", () => {
    expect(isValidRoomKindTimeCostUpdate("puzzle", 2)).toBe(true);
    expect(isValidRoomKindTimeCostUpdate("trap", 0)).toBe(true);
  });

  it("rejects an unrecognized kind", () => {
    expect(isValidRoomKindTimeCostUpdate("combat", 1)).toBe(false);
    expect(isValidRoomKindTimeCostUpdate("not_a_kind", 1)).toBe(false);
  });

  it("rejects a negative, NaN, or non-number minutes value", () => {
    expect(isValidRoomKindTimeCostUpdate("puzzle", -1)).toBe(false);
    expect(isValidRoomKindTimeCostUpdate("puzzle", NaN)).toBe(false);
    expect(isValidRoomKindTimeCostUpdate("puzzle", "2")).toBe(false);
  });
});

describe("feetToMinutesAtSlowestSpeed", () => {
  it("returns 0 for zero or negative feet", () => {
    expect(feetToMinutesAtSlowestSpeed(0, [{ system: { movement: { speeds: { land: { value: 25 } } } } }])).toBe(0);
    expect(feetToMinutesAtSlowestSpeed(-10, [])).toBe(0);
  });

  it("uses the slowest party member's land speed, PF2e's Speed*10ft/min convention", () => {
    const fast = { system: { movement: { speeds: { land: { value: 30 } } } } };
    const slow = { system: { movement: { speeds: { land: { value: 20 } } } } };
    // 100 ft at 20ft speed -> 200ft/min normal pace -> 0.5 min
    expect(feetToMinutesAtSlowestSpeed(100, [fast, slow])).toBeCloseTo(0.5);
  });

  it("falls back to the documented default speed (25ft) for an empty party", () => {
    // 250ft at 25ft speed -> 250ft/min normal pace -> 1 min
    expect(feetToMinutesAtSlowestSpeed(250, [])).toBeCloseTo(1);
  });

  it("falls back to the documented default speed when no member has a readable speed", () => {
    const noSpeed = { system: {} };
    const nonNumber = { system: { movement: { speeds: { land: { value: "fast" } } } } };
    expect(feetToMinutesAtSlowestSpeed(250, [noSpeed, nonNumber])).toBeCloseTo(1);
  });
});

describe("corridorLengthFeetFromSegments", () => {
  it("sums each main segment's long dimension in cells, times 5ft", () => {
    // one straight segment, 4 cells long by 1 cell wide
    expect(corridorLengthFeetFromSegments([{ gx: 0, gy: 0, gw: 4, gh: 1 }], [])).toBe(20);
  });

  it("includes every transit cell's own corridorSegments", () => {
    const main = [{ gx: 0, gy: 0, gw: 2, gh: 1 }];
    const transitCells = [
      { corridorSegments: [{ gx: 0, gy: 0, gw: 1, gh: 1 }, { gx: 0, gy: 0, gw: 1, gh: 1 }] },
    ];
    // main: 2 cells, transit: 1 + 1 cells = 4 cells total -> 20ft
    expect(corridorLengthFeetFromSegments(main, transitCells)).toBe(20);
  });

  it("returns 0 for no segments at all (adjacent rooms, no corridor)", () => {
    expect(corridorLengthFeetFromSegments([], [])).toBe(0);
    expect(corridorLengthFeetFromSegments()).toBe(0);
  });
});

describe("advanceGameTime", () => {
  it("calls game.time.advance with the given seconds when GM", async () => {
    const advance = installGameStub();
    await advanceGameTime(90);
    expect(advance).toHaveBeenCalledWith(90);
  });

  it("is a no-op for zero or negative seconds", async () => {
    const advance = installGameStub();
    await advanceGameTime(0);
    await advanceGameTime(-5);
    expect(advance).not.toHaveBeenCalled();
  });

  it("is a no-op when the current user is not GM", async () => {
    const advance = installGameStub({ isGM: false });
    await advanceGameTime(60);
    expect(advance).not.toHaveBeenCalled();
  });

  it("is a no-op (not a throw) when game.time.advance is unavailable", async () => {
    globalThis.game = { user: { isGM: true }, time: {} };
    await expect(advanceGameTime(60)).resolves.toBeUndefined();
  });
});
