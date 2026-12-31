// #4459: `stepLegal` is the test findPath applies to one step, exported so a forced route reuses it. Bounds are { gx0, gx1, gy0, gy1 } (inclusive squares); isBlocked(a, b) takes two adjacent cells.
import { describe, it, expect } from "vitest";
import { stepLegal, findPath } from "../scripts/pathfinding.mjs";

const B = { gx0: 0, gy0: 0, gx1: 5, gy1: 5 };
const none = () => false;
const edge = (ax, ay, bx, by) => (a, b) => (a.gx === ax && a.gy === ay && b.gx === bx && b.gy === by) || (a.gx === bx && a.gy === by && b.gx === ax && b.gy === ay);
const into = (gx, gy) => (_a, b) => b.gx === gx && b.gy === gy;

describe("stepLegal", () => {
  it("a clear orthogonal and a clear diagonal step are legal", () => {
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 3, gy: 2 }, none, B)).toBe(true);
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 3, gy: 3 }, none, B)).toBe(true);
  });
  it("off the bounds is illegal (every side)", () => {
    expect(stepLegal({ gx: 5, gy: 2 }, { gx: 6, gy: 2 }, none, B)).toBe(false);
    expect(stepLegal({ gx: 0, gy: 2 }, { gx: -1, gy: 2 }, none, B)).toBe(false);
    expect(stepLegal({ gx: 2, gy: 0 }, { gx: 2, gy: -1 }, none, B)).toBe(false);
    expect(stepLegal({ gx: 2, gy: 5 }, { gx: 2, gy: 6 }, none, B)).toBe(false);
    expect(stepLegal({ gx: 5, gy: 5 }, { gx: 6, gy: 6 }, none, null)).toBe(true); // no bounds: nothing is outside
  });
  it("a step into a blocked cell is illegal", () => {
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 3, gy: 2 }, into(3, 2), B)).toBe(false);
  });
  it("a step that is not to an adjacent cell is illegal (a gap, a repeat)", () => {
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 4, gy: 2 }, none, B)).toBe(false);
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 2, gy: 2 }, none, B)).toBe(false);
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 4, gy: 4 }, none, B)).toBe(false);
  });
  it("a diagonal with a blocked corner is illegal on the source side and on the target side", () => {
    // source side: the edge (2,2)->(3,2) is walled
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 3, gy: 3 }, edge(2, 2, 3, 2), B)).toBe(false);
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 3, gy: 3 }, edge(2, 2, 2, 3), B)).toBe(false);
    // target side: the edge (3,2)->(3,3) or (2,3)->(3,3) is walled
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 3, gy: 3 }, edge(3, 2, 3, 3), B)).toBe(false);
    expect(stepLegal({ gx: 2, gy: 2 }, { gx: 3, gy: 3 }, edge(2, 3, 3, 3), B)).toBe(false);
  });
  it("a 2x2 footprint is blocked when its second row is", () => {
    const fp = { gw: 2, gh: 2 };
    expect(stepLegal({ gx: 1, gy: 1 }, { gx: 2, gy: 1 }, none, B, fp)).toBe(true);
    expect(stepLegal({ gx: 1, gy: 1 }, { gx: 2, gy: 1 }, edge(1, 2, 2, 2), B, fp)).toBe(false); // the lower row's own edge
  });
});

describe("findPath is unchanged by the extraction (paths recorded from the code before it)", () => {
  it("an open grid", () => {
    expect(findPath({ gx: 0, gy: 0 }, { gx: 4, gy: 3 }, none, B)).toEqual([{ gx: 0, gy: 0 }, { gx: 1, gy: 0 }, { gx: 2, gy: 1 }, { gx: 3, gy: 2 }, { gx: 4, gy: 3 }]);
  });
  it("one wall", () => {
    const wall = (a, b) => a.gx !== b.gx && Math.max(a.gx, b.gx) === 2 && [1, 2, 3].includes(a.gy) && [1, 2, 3].includes(b.gy);
    expect(findPath({ gx: 0, gy: 2 }, { gx: 4, gy: 2 }, wall, B)).toEqual([{ gx: 0, gy: 2 }, { gx: 1, gy: 1 }, { gx: 1, gy: 0 }, { gx: 2, gy: 0 }, { gx: 3, gy: 1 }, { gx: 4, gy: 2 }]);
  });
  it("a 2x2 mover", () => {
    expect(findPath({ gx: 0, gy: 0 }, { gx: 4, gy: 4 }, (a, b) => b.gy === 2 && b.gx === 3, B, 20000, { gw: 2, gh: 2 }))
      .toEqual([{ gx: 0, gy: 0 }, { gx: 1, gy: 1 }, { gx: 1, gy: 2 }, { gx: 1, gy: 3 }, { gx: 2, gy: 3 }, { gx: 3, gy: 3 }, { gx: 4, gy: 4 }]);
  });
});
