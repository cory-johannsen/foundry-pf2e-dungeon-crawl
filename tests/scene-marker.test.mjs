import { describe, it, expect } from "vitest";
import { SCENE_MARKER_BEHAVIOR_TYPE, markerSlugsOf, markerRegionsOf, tokenInMarker } from "../scripts/scene-marker.mjs";

const G = 100;
const beh = (slug, extra = {}) => ({ type: SCENE_MARKER_BEHAVIOR_TYPE, disabled: false, system: { slug }, ...extra });
/** A rectangular region over pixel rect [x0,x1) x [y0,y1). */
const rect = (x0, y0, x1, y1, behaviors) => ({
  behaviors,
  testPoint: ({ x, y }) => x >= x0 && x < x1 && y >= y0 && y < y1,
});
const token = (gx, gy, w = 1, h = 1) => ({ x: gx * G, y: gy * G, width: w, height: h, elevation: 0 });

describe("markerSlugsOf (#1935)", () => {
  it("reads one and several scene marker behaviors", () => {
    expect(markerSlugsOf({ behaviors: [beh("wax-cauldron")] })).toEqual(["wax-cauldron"]);
    expect(markerSlugsOf({ behaviors: [beh("a"), beh("b")] })).toEqual(["a", "b"]);
  });
  it("ignores a disabled behavior and a terrain behavior", () => {
    expect(markerSlugsOf({ behaviors: [beh("a", { disabled: true }), { type: "pf2e-dungeon-crawl.terrain", system: { kind: "water" } }] })).toEqual([]);
  });
  it("reads a Foundry collection (contents) and tolerates garbage", () => {
    expect(markerSlugsOf({ behaviors: { contents: [beh("x")] } })).toEqual(["x"]);
    expect(markerSlugsOf(null)).toEqual([]);
    expect(markerSlugsOf({ behaviors: [{ type: SCENE_MARKER_BEHAVIOR_TYPE, system: { slug: "" } }, { type: SCENE_MARKER_BEHAVIOR_TYPE }] })).toEqual([]);
    const throwing = { get behaviors() { throw new Error("x"); } };
    expect(markerSlugsOf(throwing)).toEqual([]);
  });
});

describe("markerRegionsOf (#1935)", () => {
  it("returns only the scene's regions carrying the slug", () => {
    const a = rect(0, 0, 100, 100, [beh("a")]);
    const b = rect(0, 0, 100, 100, [beh("b")]);
    expect(markerRegionsOf({ regions: [a, b] }, "a")).toEqual([a]);
    expect(markerRegionsOf({ regions: { contents: [a, b] } }, "b")).toEqual([b]);
    expect(markerRegionsOf({ regions: [a] }, "zzz")).toEqual([]);
    expect(markerRegionsOf(null, "a")).toEqual([]);
  });
});

describe("tokenInMarker (#1935)", () => {
  // Region covers grid cells (5,5) only.
  const r = rect(500, 500, 600, 600, [beh("w")]);
  it("1x1 token inside / outside", () => {
    expect(tokenInMarker(token(5, 5), [r], "w", { gridSize: G })).toBe(true);
    expect(tokenInMarker(token(8, 8), [r], "w", { gridSize: G })).toBe(false);
  });
  it("a token on the edge (neighbouring cell) is not inside", () => {
    expect(tokenInMarker(token(6, 5), [r], "w", { gridSize: G })).toBe(false);
  });
  it("a 2x2 token overlapping by one cell is inside", () => {
    expect(tokenInMarker(token(4, 4, 2, 2), [r], "w", { gridSize: G })).toBe(true);
  });
  it("adjacent ring: one square away true, two away false, not without the flag", () => {
    expect(tokenInMarker(token(6, 5), [r], "w", { gridSize: G, adjacent: true })).toBe(true);
    expect(tokenInMarker(token(6, 6), [r], "w", { gridSize: G, adjacent: true })).toBe(true); // diagonal
    expect(tokenInMarker(token(7, 5), [r], "w", { gridSize: G, adjacent: true })).toBe(false);
    expect(tokenInMarker(token(7, 5), [r], "w", { gridSize: G })).toBe(false);
  });
  it("a large token whose ring touches the region is adjacent", () => {
    expect(tokenInMarker(token(6, 5, 2, 2), [r], "w", { gridSize: G, adjacent: true })).toBe(true);
  });
  it("two overlapping regions: the one with the slug decides", () => {
    const other = rect(0, 0, 2000, 2000, [beh("other")]);
    expect(tokenInMarker(token(5, 5), [other, r], "w", { gridSize: G })).toBe(true);
    expect(tokenInMarker(token(8, 8), [other, r], "w", { gridSize: G })).toBe(false);
  });
  it("a non-rectangular (L-shaped) region is tested per cell", () => {
    const L = { behaviors: [beh("w")], testPoint: ({ x, y }) => (x >= 0 && x < 300 && y >= 0 && y < 100) || (x >= 0 && x < 100 && y >= 0 && y < 300) };
    expect(tokenInMarker(token(2, 2), [L], "w", { gridSize: G })).toBe(false);
    expect(tokenInMarker(token(2, 0), [L], "w", { gridSize: G })).toBe(true);
  });
  it("no regions, a wrong slug, a throwing or missing testPoint, a missing token: false", () => {
    expect(tokenInMarker(token(5, 5), [], "w", { gridSize: G })).toBe(false);
    expect(tokenInMarker(token(5, 5), [r], "nope", { gridSize: G })).toBe(false);
    expect(tokenInMarker(token(5, 5), [{ behaviors: [beh("w")], testPoint: () => { throw new Error("x"); } }], "w", { gridSize: G })).toBe(false);
    expect(tokenInMarker(token(5, 5), [{ behaviors: [beh("w")] }], "w", { gridSize: G })).toBe(false);
    expect(tokenInMarker(null, [r], "w", { gridSize: G })).toBe(false);
    expect(tokenInMarker(token(5, 5), [r], "w", { gridSize: 0 })).toBe(false);
  });
  it("passes the token elevation to testPoint", () => {
    let seen;
    const spy = { behaviors: [beh("w")], testPoint: (p) => { seen = p; return true; } };
    tokenInMarker({ ...token(1, 1), elevation: 10 }, [spy], "w", { gridSize: G });
    expect(seen).toMatchObject({ elevation: 10 });
  });
});
