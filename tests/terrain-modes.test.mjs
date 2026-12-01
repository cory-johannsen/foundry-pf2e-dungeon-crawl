import { describe, it, expect } from "vitest";
import { buildCellCost, MODE_RULES } from "../scripts/terrain-modes.mjs";

/** Terrain context stub: cell key "gx,gy" -> kinds (or zone objects), plus difficulty. */
function ctx(byCell, difficulty = 0) {
  return {
    at: (cell) => {
      const entry = byCell[`${cell.gx},${cell.gy}`] ?? [];
      const zones = entry.map((e) => (typeof e === "string" ? { kind: e } : e));
      return { kinds: new Set(zones.map((z) => z.kind)), zones, difficulty };
    },
  };
}
const c = (gx, gy = 0) => ({ gx, gy });

describe("buildCellCost (#973)", () => {
  it("land: Infinity for water/lava/chasm, normal cost for plain floor", () => {
    const cost = buildCellCost(ctx({ "0,0": ["water"], "1,0": ["lava"], "2,0": ["chasm"] }), "land", {}, 0);
    expect([cost(c(0)), cost(c(1)), cost(c(2)), cost(c(3))]).toEqual([Infinity, Infinity, Infinity, 1]);
  });

  it("fly: ignores difficult terrain and water/lava/chasm, blocked under a ceiling", () => {
    const cost = buildCellCost(ctx({ "0,0": ["ceiling"], "1,0": ["lava"], "2,0": ["chasm"], "3,0": ["rubble"] }, 2), "fly", {}, 10);
    expect([cost(c(0)), cost(c(1)), cost(c(2)), cost(c(3))]).toEqual([Infinity, 1, 1, 1]);
  });

  it("swim: only enterable within water", () => {
    const cost = buildCellCost(ctx({ "0,0": ["water"] }), "swim", {}, 0);
    expect(cost(c(0))).toBe(1);
    expect(cost(c(1))).toBe(Infinity);
  });

  it("burrow: blocked under stone, otherwise normal; difficult terrain ignored", () => {
    const cost = buildCellCost(ctx({ "0,0": ["stone"] }, 2), "burrow", {}, 0);
    expect(cost(c(0))).toBe(Infinity);
    expect(cost(c(1))).toBe(1);
  });

  it("climb: floor or climbable, including climbable across a chasm; chasm alone blocks", () => {
    const cost = buildCellCost(ctx({ "0,0": ["chasm", "climbable"], "1,0": ["chasm"] }), "climb", {}, 0);
    expect(cost(c(0))).toBe(1);
    expect(cost(c(1))).toBe(Infinity);
    expect(cost(c(2))).toBe(1);
  });

  it("difficult terrain costs 2 (3 for greater) unless the actor ignores it", () => {
    const rubble = ctx({ "0,0": ["rubble"] });
    expect(buildCellCost(rubble, "land", {}, 0)(c(0))).toBe(2);
    expect(buildCellCost(ctx({}, 1), "land", {}, 0)(c(5))).toBe(2);
    expect(buildCellCost(ctx({}, 2), "land", {}, 0)(c(5))).toBe(3);
    const all = [{ environment: "all", feature: "all" }];
    const ignoring = { system: { movement: { terrain: { difficult: { ignored: all }, greater: { ignored: [] } } } } };
    expect(buildCellCost(ctx({}, 1), "land", ignoring, 0)(c(0))).toBe(1);
    expect(buildCellCost(ctx({}, 2), "land", ignoring, 0)(c(0))).toBe(2);
    const greater = { system: { movement: { terrain: { difficult: { ignored: all }, greater: { ignored: all } } } } };
    expect(buildCellCost(ctx({}, 2), "land", greater, 0)(c(0))).toBe(1);
    expect(buildCellCost(ctx({}, 1), "land", { system: { movement: { terrain: { difficult: { ignored: true } } } } }, 0)(c(0))).toBe(1);
    expect(buildCellCost(ctx({}, 1), "fly", {}, 10)(c(0))).toBe(1);
  });

  it("a multi-square footprint pays the worst cost under any square", () => {
    const cost = buildCellCost(ctx({ "1,1": ["water"] }), "land", {}, 0, { footprint: { gw: 2, gh: 2 } });
    expect(cost(c(0, 0))).toBe(Infinity);
    expect(cost(c(5, 5))).toBe(1);
  });

  it("a terrain read that throws is plain floor", () => {
    expect(buildCellCost({ at: () => { throw new Error("x"); } }, "swim", {}, 0)(c(0))).toBe(1);
  });

  it("has a rule row for every mode", () => {
    expect(Object.keys(MODE_RULES).sort()).toEqual(["burrow", "climb", "fly", "land", "swim"]);
  });
});

describe("buildCellCost with appliesToModes/excludeSourceTokenId/uneven (#984)", () => {
  it("a fly/swim-only zone costs a walker nothing", () => {
    const terrain = ctx({ "0,0": [{ kind: "rubble", appliesToModes: ["fly", "swim"] }] });
    expect(buildCellCost(terrain, "land", {}, 0)(c(0))).toBe(1);
  });
  it("the same zone costs a flyer double; only the exact source is excluded", () => {
    const terrain = ctx({ "0,0": [{ kind: "rubble", appliesToModes: ["fly"], excludeSourceTokenId: "dragonA" }] });
    expect(buildCellCost(terrain, "fly", {}, 10, { tokenId: "dragonB" })(c(0))).toBe(2);
    expect(buildCellCost(terrain, "fly", {}, 10, { tokenId: "dragonA" })(c(0))).toBe(1);
  });
  it("an uneven cell costs a walker double, never Infinity", () => {
    const terrain = ctx({ "0,0": [{ kind: "uneven", balanceDC: 18 }] });
    expect(buildCellCost(terrain, "land", {}, 0)(c(0))).toBe(2);
    expect(buildCellCost(terrain, "fly", {}, 10)(c(0))).toBe(1);
  });
  it("an unscoped zone's own source is excluded from it", () => {
    const terrain = ctx({ "0,0": [{ kind: "uneven", balanceDC: 18, excludeSourceTokenId: "src" }] });
    expect(buildCellCost(terrain, "land", {}, 0, { tokenId: "src" })(c(0))).toBe(1);
  });
});
