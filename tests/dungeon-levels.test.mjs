import { describe, it, expect } from "vitest";
import {
  MAX_LEVELS, clampLevelCount, levelOffset, runPartyLevel, makeLevelsBlock,
  stairsFor, canUseStairs, goalEndsRun, withChild, withGoalResolved,
  levelChain, levelLabel,
} from "../scripts/dungeon-levels.mjs";

const lv = (levelIndex, levelCount, extra = {}) => ({
  levels: { ...makeLevelsBlock({ levelIndex, levelCount, partyLevel: 5 }), ...extra },
});

describe("clampLevelCount", () => {
  it("clamps", () => {
    expect(clampLevelCount("abc")).toBe(1);
    expect(clampLevelCount(0)).toBe(1);
    expect(clampLevelCount(99)).toBe(MAX_LEVELS);
    expect(clampLevelCount(3.7)).toBe(3);
    expect(clampLevelCount(undefined)).toBe(1);
  });
});

describe("offset and party level", () => {
  it("level 1 offset 0, level 3 offset 2", () => {
    expect(levelOffset(lv(0, 3))).toBe(0);
    expect(levelOffset(lv(2, 3))).toBe(2);
    expect(levelOffset({})).toBe(0);
  });
  it("uses the captured party level, not the live one", () => {
    expect(runPartyLevel(lv(2, 3), 9)).toBe(7);
    expect(runPartyLevel(lv(0, 3), 9)).toBe(5);
  });
  it("no block returns the live level", () => {
    expect(runPartyLevel({}, 9)).toBe(9);
    expect(runPartyLevel(null, 9)).toBe(9);
  });
});

describe("makeLevelsBlock", () => {
  it("has null child and unresolved goal", () => {
    const b = makeLevelsBlock({ levelIndex: 0, levelCount: 3, originSceneId: "o", partyLevel: 4 });
    expect(b).toEqual({
      levelIndex: 0, levelCount: 3, parentSceneId: null, childSceneId: null,
      originSceneId: "o", goalResolved: false, partyLevel: 4, roomCount: null,
    });
  });
});

describe("stairs rules", () => {
  it("stairsFor", () => {
    expect(stairsFor({})).toEqual({ down: false, up: false });
    expect(stairsFor(lv(0, 1))).toEqual({ down: false, up: false });
    expect(stairsFor(lv(0, 3))).toEqual({ down: true, up: false });
    expect(stairsFor(lv(1, 3))).toEqual({ down: true, up: true });
    expect(stairsFor(lv(2, 3))).toEqual({ down: false, up: true });
  });
  it("down needs goalResolved; up always", () => {
    expect(canUseStairs(lv(0, 3), "down")).toBe(false);
    expect(canUseStairs(lv(0, 3, { goalResolved: true }), "down")).toBe(true);
    expect(canUseStairs(lv(2, 3, { goalResolved: true }), "down")).toBe(false);
    expect(canUseStairs(lv(1, 3), "up")).toBe(true);
    expect(canUseStairs(lv(0, 3), "up")).toBe(false);
    expect(canUseStairs(lv(1, 3), "sideways")).toBe(false);
  });
  it("goalEndsRun", () => {
    expect(goalEndsRun({})).toBe(true);
    expect(goalEndsRun(lv(2, 3))).toBe(true);
    expect(goalEndsRun(lv(1, 3))).toBe(false);
  });
});

describe("immutable updaters", () => {
  it("do not mutate", () => {
    const s = lv(0, 3);
    const a = withChild(s, "c");
    const b = withGoalResolved(s);
    expect(s.levels.childSceneId).toBeNull();
    expect(s.levels.goalResolved).toBe(false);
    expect(a.levels.childSceneId).toBe("c");
    expect(b.levels.goalResolved).toBe(true);
  });
});

describe("levelChain", () => {
  const states = {
    a: lv(0, 3, { childSceneId: "b" }),
    b: lv(1, 3, { parentSceneId: "a", childSceneId: "c" }),
    c: lv(2, 3, { parentSceneId: "b" }),
  };
  const get = (id) => states[id] ?? null;
  it("from any scene returns all in order", () => {
    for (const id of ["a", "b", "c"]) expect(levelChain(get, id)).toEqual(["a", "b", "c"]);
  });
  it("tolerates a missing child state", () => {
    const g = (id) => (id === "c" ? null : states[id] ?? null);
    expect(levelChain(g, "b")).toEqual(["a", "b", "c"]);
  });
  it("tolerates a missing parent state", () => {
    const g = (id) => (id === "a" ? null : states[id] ?? null);
    expect(levelChain(g, "c")).toEqual(["a", "b", "c"]);
  });
  it("terminates on a cycle", () => {
    const cyc = {
      a: lv(0, 2, { childSceneId: "b", parentSceneId: "b" }),
      b: lv(1, 2, { childSceneId: "a", parentSceneId: "a" }),
    };
    expect(levelChain((id) => cyc[id], "a").sort()).toEqual(["a", "b"]);
  });
  it("single scene", () => {
    expect(levelChain(() => ({}), "x")).toEqual(["x"]);
  });
});

describe("levelLabel", () => {
  it("null for single level", () => {
    expect(levelLabel({})).toBeNull();
    expect(levelLabel(lv(0, 1))).toBeNull();
  });
  it("count pair", () => {
    expect(levelLabel(lv(1, 3))).toEqual({ n: 2, total: 3 });
  });
});
