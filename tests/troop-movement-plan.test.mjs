import { describe, it, expect } from "vitest";
import { planFollow, isContiguous } from "../scripts/troop-movement.mjs";

// #3512: the pure planner. A segment is a 2x2 footprint (gw/gh in squares).
const seg = (id, gx, gy) => ({ id, gx, gy, gw: 2, gh: 2 });
const block = () => [seg("a", 0, 0), seg("b", 2, 0), seg("c", 0, 2), seg("d", 2, 2)]; // a 2x2 block of 2x2 footprints
const none = () => false;
const apply = (segments, moves, moverId, to) => segments.map((s) => {
  if (s.id === moverId) return { ...s, gx: to.gx, gy: to.gy };
  const m = moves.find((x) => x.id === s.id);
  return m ? { ...s, gx: m.gx, gy: m.gy } : s;
});
const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

describe("isContiguous (#3512)", () => {
  it("an empty list and a single footprint are contiguous", () => {
    expect(isContiguous([])).toBe(true);
    expect(isContiguous([seg("a", 5, 5)])).toBe(true);
  });
  it("two footprints touching only at a corner are NOT contiguous", () => {
    expect(isContiguous([seg("a", 0, 0), seg("b", 2, 2)])).toBe(false);
  });
  it("sharing a full edge, or a single shared grid edge, is contiguous", () => {
    expect(isContiguous([seg("a", 0, 0), seg("b", 2, 0)])).toBe(true);
    expect(isContiguous([seg("a", 0, 0), seg("b", 2, 1)])).toBe(true); // one square of shared edge
  });
  it("an L of three is contiguous; a gap breaks it", () => {
    expect(isContiguous([seg("a", 0, 0), seg("b", 2, 0), seg("c", 0, 2)])).toBe(true);
    expect(isContiguous([seg("a", 0, 0), seg("b", 3, 0)])).toBe(false);
  });
});

describe("planFollow (#3512)", () => {
  it("(a) a 2x2 block moving 3 east: the other three translate by 3 and stay contiguous", () => {
    const segments = block();
    const plan = planFollow({ segments, moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked: none });
    expect(plan.ok).toBe(true);
    expect(plan.moves).toEqual([{ id: "b", gx: 5, gy: 0 }, { id: "c", gx: 3, gy: 2 }, { id: "d", gx: 5, gy: 2 }]);
    expect(isContiguous(apply(segments, plan.moves, "a", { gx: 3, gy: 0 }))).toBe(true);
  });

  it("(b) a blocked translated cell is re-seated edge-adjacent, contiguous, no farther than the mover", () => {
    const segments = block();
    // c's translated footprint (3,2) is blocked (a wall pocket); everything else is free.
    const blocked = (cell, id) => id === "c" && cell.gx === 3 && cell.gy === 2;
    const plan = planFollow({ segments, moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked });
    expect(plan.ok).toBe(true);
    const c = plan.moves.find((m) => m.id === "c");
    expect(c).toBeTruthy();
    expect(`${c.gx},${c.gy}`).not.toBe("3,2");
    expect(cheb(c, { gx: 0, gy: 2 })).toBeLessThanOrEqual(3);
    const after = apply(segments, plan.moves, "a", { gx: 3, gy: 0 });
    expect(isContiguous(after)).toBe(true);
    // no two footprints overlap
    for (let i = 0; i < after.length; i++) for (let j = i + 1; j < after.length; j++) {
      const p = after[i], q = after[j];
      expect(p.gx < q.gx + q.gw && p.gx + p.gw > q.gx && p.gy < q.gy + q.gh && p.gy + p.gh > q.gy).toBe(false);
    }
  });

  it("(c) every candidate blocked: noLayout, nothing moves", () => {
    const blocked = (cell, id) => id === "c";
    const plan = planFollow({ segments: block(), moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked });
    expect(plan).toEqual({ ok: false, moves: [], reason: "noLayout" });
  });

  it("(e) a re-seat that would only touch diagonally is rejected", () => {
    // a moves 3 east to (3,0); c (origin 0,2) may only land at (1,2): in range, free, but it meets a only at the corner point (3,2).
    const segments = [seg("a", 0, 0), seg("c", 0, 2)];
    const blocked = (cell, id) => id === "c" && !(cell.gx === 1 && cell.gy === 2);
    const plan = planFollow({ segments, moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked });
    expect(plan).toEqual({ ok: false, moves: [], reason: "noLayout" });
    // sanity: the same spot beside an edge-sharing neighbour is accepted
    const ok = planFollow({ segments, moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked: (cell, id) => id === "c" && !(cell.gx === 2 && cell.gy === 2) });
    expect(ok.moves).toEqual([{ id: "c", gx: 2, gy: 2 }]);
  });

  it("(f) zero displacement: ok, no moves", () => {
    expect(planFollow({ segments: block(), moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 0, gy: 0 }, blocked: none })).toEqual({ ok: true, moves: [] });
  });

  it("(g) deterministic: the same input gives the same moves", () => {
    const blocked = (cell, id) => id === "d" && cell.gx === 5 && cell.gy === 2;
    const run = () => planFollow({ segments: block(), moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked });
    expect(run()).toEqual(run());
    expect(run().ok).toBe(true);
  });

  it("the cheapest legal re-seat wins, ties row-major (pinned exact answer)", () => {
    // c's translated (3,2) is blocked. Cost-1 candidates that stay contiguous: (1,1) touches a's edge; (1,2),(1,3) touch nothing. (1,1) wins.
    const blocked = (cell, id) => id === "c" && cell.gx === 3 && cell.gy === 2;
    const plan = planFollow({ segments: block(), moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked });
    expect(plan.moves.find((m) => m.id === "c")).toEqual({ id: "c", gx: 1, gy: 1 });
    // d blocked at its translation: (1,1),(1,2),(1,3) all touch c and cost 1; row-major picks (1,1).
    const blockedD = (cell, id) => id === "d" && cell.gx === 5 && cell.gy === 2;
    const d = planFollow({ segments: block(), moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked: blockedD });
    expect(d.moves.find((m) => m.id === "d")).toEqual({ id: "d", gx: 1, gy: 1 });
  });

  it("a re-seat never goes farther than the mover (the only legal spot is 4 away from a 3-square move: noLayout)", () => {
    const blocked = (cell, id) => id === "c" && !(cell.gx === 4 && cell.gy === 2); // (4,2) shares an edge with a at (3,0) but is 4 squares from c's origin
    const plan = planFollow({ segments: [seg("a", 0, 0), seg("c", 0, 2)], moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked });
    expect(plan).toEqual({ ok: false, moves: [], reason: "noLayout" });
  });

  it("the reach limit holds vertically too", () => {
    const blocked = (cell, id) => id === "c" && !(cell.gx === 2 && cell.gy === 4); // 4 rows from c's origin, mover goes 3 south
    const plan = planFollow({ segments: [seg("a", 0, 0), seg("c", 2, 0)], moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 0, gy: 3 }, blocked });
    expect(plan).toEqual({ ok: false, moves: [], reason: "noLayout" });
  });

  it("two blocked segments never land on each other", () => {
    const segments = block();
    const blocked = (cell, id) => (id === "c" && cell.gx === 3 && cell.gy === 2) || (id === "d" && cell.gx === 5 && cell.gy === 2);
    const plan = planFollow({ segments, moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked });
    expect(plan.ok).toBe(true);
    const after = apply(segments, plan.moves, "a", { gx: 3, gy: 0 });
    for (let i = 0; i < after.length; i++) for (let j = i + 1; j < after.length; j++) {
      const p = after[i], q = after[j];
      expect(p.gx < q.gx + q.gw && p.gx + p.gw > q.gx && p.gy < q.gy + q.gh && p.gy + p.gh > q.gy).toBe(false);
    }
    expect(isContiguous(after)).toBe(true);
  });

  it("input order does not matter: moves come back sorted by id", () => {
    const shuffled = [seg("d", 2, 2), seg("a", 0, 0), seg("c", 0, 2), seg("b", 2, 0)];
    const plan = planFollow({ segments: shuffled, moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 3, gy: 0 }, blocked: none });
    expect(plan.moves.map((m) => m.id)).toEqual(["b", "c", "d"]);
  });

  it("a formation that was already non-contiguous translates as is (no contiguity demanded of it)", () => {
    const segments = [seg("a", 0, 0), seg("b", 6, 0)];
    const plan = planFollow({ segments, moverId: "a", from: { gx: 0, gy: 0 }, to: { gx: 2, gy: 0 }, blocked: none });
    expect(plan).toEqual({ ok: true, moves: [{ id: "b", gx: 8, gy: 0 }] });
  });

  it("never throws on junk input", () => {
    expect(planFollow(undefined).ok).toBe(false);
    expect(planFollow({ segments: null, moverId: "a", from: {}, to: {}, blocked: none }).ok).toBe(false);
  });
});
