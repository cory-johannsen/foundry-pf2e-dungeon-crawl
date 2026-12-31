import { describe, it, expect } from "vitest";
import { farEdgeFeet, inEmanationReach } from "../scripts/troop-far-edge.mjs";

// #4431: an emanation catches a troop SEGMENT only when it is fully within (NPC Core p. 231; #2530): its far edge is in range.
const G = 100;
const gap = (a, b) => { // feet between two token footprints, 5 ft squares, Chebyshev
  const axis = (p, s, q, t) => Math.max(p / G - (q / G + t - 1), q / G - (p / G + s - 1), 0);
  return Math.max(axis(a.x, a.width, b.x, b.width), axis(a.y, a.height, b.y, b.height)) * 5;
};
const src = { x: 0, y: 0, width: 1, height: 1 };
const tok = (gx, w = 1, h = 1) => ({ x: gx * G, y: 0, width: w, height: h });

describe("farEdgeFeet / inEmanationReach (#4431)", () => {
  it("the far edge is the farthest square of the footprint", () => {
    expect(farEdgeFeet(gap, src, tok(4, 2))).toBe(25);
    expect(farEdgeFeet(gap, src, tok(4, 1))).toBe(20);
  });
  it("a segment at the boundary is in; half inside (near in, far out) is out", () => {
    expect(inEmanationReach(gap, src, { token: tok(3, 2), segmentTokenId: "s" }, 20)).toBe(true); // squares 3-4: 15 and 20 ft
    expect(inEmanationReach(gap, src, { token: tok(4, 2), segmentTokenId: "s" }, 20)).toBe(false); // squares 4-5: 20 and 25 ft
  });
  it("a plain creature is caught by any part", () => {
    expect(inEmanationReach(gap, src, { token: tok(4, 2) }, 20)).toBe(true);
    expect(inEmanationReach(gap, src, { token: tok(5, 2) }, 20)).toBe(false);
  });
  it("no token is never in reach", () => {
    expect(inEmanationReach(gap, src, { segmentTokenId: "s" }, 20)).toBe(false);
  });
});
