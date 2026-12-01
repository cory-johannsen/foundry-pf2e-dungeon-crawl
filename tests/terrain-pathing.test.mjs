import { describe, it, expect } from "vitest";
import { findPath } from "../scripts/pathfinding.mjs";

// #973: findPath's optional cellCost (the engine under posturePath/walkPath).
const open = () => false;
const bounds = { gx0: 0, gy0: 0, gx1: 9, gy1: 4 };
const start = { gx: 0, gy: 2 };
const goal = { gx: 6, gy: 2 };

describe("findPath cellCost (#973)", () => {
  it("is identical with no cost function, an all-1 one, and a non-number-returning one", () => {
    const plain = findPath(start, goal, open, bounds);
    expect(findPath(start, goal, open, bounds, 20000, { gw: 1, gh: 1 }, () => 1)).toEqual(plain);
    expect(findPath(start, goal, open, bounds, 20000, { gw: 1, gh: 1 }, () => "x")).toEqual(plain);
    expect(findPath(start, goal, open, bounds, 20000, { gw: 1, gh: 1 }, () => NaN)).toEqual(plain);
  });

  it("routes around expensive cells when a cheaper detour exists", () => {
    // Column 3 is difficult (cost 5) for rows 1-3 only; row 0 and 4 are free.
    const cost = (c) => (c.gx === 3 && c.gy >= 1 && c.gy <= 3 ? 5 : 1);
    const path = findPath(start, goal, open, bounds, 20000, { gw: 1, gh: 1 }, cost);
    expect(path.some((c) => c.gx === 3 && c.gy >= 1 && c.gy <= 3)).toBe(false);
    expect(path.at(-1)).toEqual(goal);
  });

  it("treats Infinity as a wall: routes around, and reports no path when sealed", () => {
    const wallExceptTop = (c) => (c.gx === 3 && c.gy >= 1 ? Infinity : 1);
    const around = findPath(start, goal, open, bounds, 20000, { gw: 1, gh: 1 }, wallExceptTop);
    expect(around.some((c) => c.gx === 3 && c.gy === 0)).toBe(true);
    const sealed = (c) => (c.gx === 3 ? Infinity : 1);
    expect(findPath(start, goal, open, bounds, 20000, { gw: 1, gh: 1 }, sealed)).toBeNull();
  });

  it("an Infinity goal cell is unreachable", () => {
    expect(findPath(start, goal, open, bounds, 20000, { gw: 1, gh: 1 }, (c) => (c.gx === 6 && c.gy === 2 ? Infinity : 1))).toBeNull();
  });

  it("wall edges still block a cell the cost function allows", () => {
    const wall = (a, b) => a.gx === 2 && b.gx === 3 || a.gx === 3 && b.gx === 2;
    expect(findPath(start, goal, wall, bounds, 20000, { gw: 1, gh: 1 }, () => 1)).toBeNull();
  });
});
