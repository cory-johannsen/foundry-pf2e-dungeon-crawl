// tests/npc-move-strike-route.test.mjs
import { describe, it, expect } from "vitest";
import { extendStrikeRoute, extendsStrikeRoute } from "../scripts/npc-move-strike-route.mjs";

// #1898: the pure route extension; cells are {gx, gy}, reach 1 square, a straight walk toward the opponent.
const near = (cell, o) => Math.max(Math.abs(cell.gx - o.gx), Math.abs(cell.gy - o.gy));
const deps = {
  canStrikeFrom: (cell, o) => near(cell, o) <= 1,
  distanceBetween: near,
  costOf: (cells) => cells.length,
  routeTo: (from, o, left) => {
    const out = [];
    let c = from;
    while (near(c, o) > 1 && out.length < left) {
      c = { gx: c.gx + Math.sign(o.gx - c.gx), gy: c.gy + Math.sign(o.gy - c.gy) };
      out.push(c);
    }
    return out;
  },
};
const foe = (id, gx, gy, isDefeated = false) => ({ id, gx, gy, isDefeated });
const base = { start: { gx: 0, gy: 1 }, steps: [{ gx: 1, gy: 1 }, { gx: 2, gy: 1 }, { gx: 3, gy: 1 }], maxStrikes: 2, budgetSquares: 6 };

describe("extendStrikeRoute (#1898)", () => {
  it("continues the route to a second creature out of reach of the first stop", () => {
    const route = extendStrikeRoute({ ...base, opponents: [foe("a", 4, 1), foe("b", 6, 1)] }, deps);
    expect(route.at(-1)).toEqual({ gx: 5, gy: 1 });
    expect(route).toHaveLength(5);
  });
  it("leaves the route alone when N creatures are already reached", () => {
    const steps = base.steps;
    expect(extendStrikeRoute({ ...base, opponents: [foe("a", 4, 1), foe("b", 4, 2)] }, deps)).toEqual(steps);
  });
  it("does not extend past the movement left, nor toward a defeated creature", () => {
    expect(extendStrikeRoute({ ...base, budgetSquares: 3, opponents: [foe("a", 4, 1), foe("b", 6, 1)] }, deps)).toEqual(base.steps);
    expect(extendStrikeRoute({ ...base, opponents: [foe("a", 4, 1), foe("b", 6, 1, true)] }, deps)).toEqual(base.steps);
  });
  it("ignores a walk that ends out of reach of its creature (a stop short)", () => {
    expect(extendStrikeRoute({ ...base, budgetSquares: 4, opponents: [foe("a", 4, 1), foe("b", 9, 1)] }, deps)).toEqual(base.steps);
  });
  it("adds nothing once maxStrikes creatures are reached, even with more creatures further on", () => {
    expect(extendStrikeRoute({ ...base, maxStrikes: 1, opponents: [foe("a", 4, 1), foe("b", 6, 1)] }, deps)).toEqual(base.steps);
  });
  it("goes to the nearest creature not yet in reach first", () => {
    const route = extendStrikeRoute({ ...base, maxStrikes: 2, opponents: [foe("a", 4, 1), foe("near", 6, 2), foe("far", 6, 5)] }, deps);
    expect(route.at(-1)).toEqual({ gx: 5, gy: 2 });
  });
});

describe("extendsStrikeRoute (#3050 regression, Darting Flurry)", () => {
  it("only a whole-movement plan of two or more Strikes at distinct creatures extends", () => {
    expect(extendsStrikeRoute({ maxStrikes: 2, perStride: false })).toBe(true);
    expect(extendsStrikeRoute({ maxStrikes: 4, perStride: false })).toBe(true);
    expect(extendsStrikeRoute({ maxStrikes: 1, perStride: false })).toBe(false);
    expect(extendsStrikeRoute({ maxStrikes: null, perStride: true })).toBe(false);
    expect(extendsStrikeRoute({ maxStrikes: 2, perStride: false, allowRepeatTarget: true })).toBe(false);
    expect(extendsStrikeRoute({ maxStrikes: 2, perStride: false, strikes: ["blade of the Rabbit Prince", "harrow card"] })).toBe(false);
  });
});
