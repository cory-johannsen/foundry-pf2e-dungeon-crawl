import { describe, it, expect } from "vitest";
import { gapSquares, flankCount, teleportSquare, teleportAdjacent } from "../scripts/shadow-chain.mjs";

// #2758 Task 2: where Shadow Chain puts the target. A Large giant (2x2) at (10,10) with reach 2 squares (10 ft).
const giant = { gx: 10, gy: 10, gw: 2, gh: 2 };
const one = { gw: 1, gh: 1 };
const everyCell = () => true;

describe("gapSquares", () => {
  it("is 1 for touching footprints, 2 with a square between, and 0 or less when overlapping", () => {
    expect(gapSquares({ gx: 12, gy: 10, gw: 1, gh: 1 }, giant)).toBe(1);
    expect(gapSquares({ gx: 13, gy: 10, gw: 1, gh: 1 }, giant)).toBe(2);
    expect(gapSquares({ gx: 9, gy: 9, gw: 1, gh: 1 }, giant)).toBe(1); // corner
    expect(gapSquares({ gx: 11, gy: 11, gw: 1, gh: 1 }, giant)).toBeLessThanOrEqual(0);
  });
});

describe("flankCount", () => {
  const at = { gx: 5, gy: 5, gw: 1, gh: 1 };
  const f = (gx, gy, extra = {}) => ({ gx, gy, gw: 1, gh: 1, ...extra });
  it("counts the footprints that have another on the opposite side of the target, both adjacent", () => {
    expect(flankCount(at, [f(4, 5), f(6, 5)])).toBe(2);
    expect(flankCount(at, [f(4, 4), f(6, 6)])).toBe(2); // opposite corners
    expect(flankCount(at, [f(4, 5), f(6, 6)])).toBe(0);
    expect(flankCount(at, [f(4, 5), f(6, 5), f(5, 4)])).toBe(2);
  });
  it("an ally beyond its reach does not flank; a longer reach does", () => {
    expect(flankCount(at, [f(4, 5), f(7, 5)])).toBe(0);
    expect(flankCount(at, [f(4, 5), f(7, 5, { reach: 2 })])).toBe(2); // two squares away with a reach of 2
  });
});

describe("teleportSquare", () => {
  it("never leaves the giant's normal reach and never overlaps the giant", () => {
    const cell = teleportSquare(giant, one, 2, [giant], everyCell);
    expect(gapSquares({ ...cell, ...one }, giant)).toBeGreaterThanOrEqual(1);
    expect(gapSquares({ ...cell, ...one }, giant)).toBeLessThanOrEqual(2);
  });
  it("prefers the square that gives the giant's side a flank (an ally opposite the giant)", () => {
    const ally = { gx: 13, gy: 10, gw: 1, gh: 1 };
    const cell = teleportSquare(giant, one, 2, [giant, ally], everyCell);
    expect(cell).toEqual({ gx: 12, gy: 10 }); // the giant on its west, the ally on its east
  });
  it("breaks ties by the nearest to the giant, then reading order", () => {
    expect(teleportSquare(giant, one, 2, [giant], everyCell)).toEqual({ gx: 9, gy: 9 });
  });
  it("falls back to any free square when none flanks, skipping occupied ones", () => {
    const free = (c) => !(c.gx === 9 && c.gy === 9);
    expect(teleportSquare(giant, one, 2, [giant], free)).toEqual({ gx: 10, gy: 9 });
  });
  it("never picks a square beyond the reach even when only those are free", () => {
    const farOnly = (c) => gapSquares({ ...c, ...one }, giant) >= 3;
    expect(teleportSquare(giant, one, 2, [giant], farOnly)).toBeNull();
  });
  it("returns null for a full ring", () => {
    expect(teleportSquare(giant, one, 2, [giant], () => false)).toBeNull();
  });
  it("fits a Large target (2x2) only where every square is free", () => {
    const calls = [];
    teleportSquare(giant, { gw: 2, gh: 2 }, 2, [giant], (c, s) => { calls.push(s); return true; });
    expect(calls.every((s) => s.gw === 2 && s.gh === 2)).toBe(true);
  });
});

describe("teleportAdjacent", () => {
  const mk = (over = {}) => {
    const placed = [];
    const deps = {
      footprintOf: (c) => (c.id === "giant" ? giant : { gx: 30, gy: 3, gw: 1, gh: 1 }),
      sidesOf: () => [giant],
      reachSquares: () => 2,
      isFree: () => true,
      place: async (t, cell) => { placed.push([t.id, cell]); },
      ...over,
    };
    return { deps, placed };
  };
  const giantC = { id: "giant", name: "Shadow Giant" };
  const pc = { id: "pc", name: "Valeros" };
  it("places the target on the chosen square and says so", async () => {
    const { deps, placed } = mk();
    const r = await teleportAdjacent({}, giantC, pc, deps);
    expect(r.moved).toBe(true);
    expect(placed).toEqual([["pc", { gx: 9, gy: 9 }]]);
    expect(r.note).toMatch(/teleported beside Shadow Giant/);
  });
  it("a full ring leaves the target in place with a note", async () => {
    const { deps, placed } = mk({ isFree: () => false });
    const r = await teleportAdjacent({}, giantC, pc, deps);
    expect(r).toMatchObject({ moved: false });
    expect(r.note).toMatch(/no empty space.*stays/);
    expect(placed).toEqual([]);
  });
  it("never throws: a failing placement is a note", async () => {
    const { deps } = mk({ place: async () => { throw new Error("blocked"); } });
    const r = await teleportAdjacent({}, giantC, pc, deps);
    expect(r.moved).toBe(false);
    expect(r.note).toMatch(/by hand/);
  });
});
