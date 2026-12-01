import { describe, it, expect } from "vitest";
import { EDGES, oppositeEdge, chooseEdges, edgeStrip } from "../scripts/encounter-maps.mjs";

describe("oppositeEdge", () => {
  it("maps each edge to its opposite", () => {
    expect(oppositeEdge("top")).toBe("bottom");
    expect(oppositeEdge("bottom")).toBe("top");
    expect(oppositeEdge("left")).toBe("right");
    expect(oppositeEdge("right")).toBe("left");
  });
  it("EDGES lists all four", () => {
    expect(EDGES).toEqual(["top", "bottom", "left", "right"]);
  });
});

describe("chooseEdges", () => {
  it("is deterministic per seed", () => {
    for (let s = 0; s < 20; s++) {
      expect(chooseEdges({ seed: `s${s}`, axis: null })).toEqual(chooseEdges({ seed: `s${s}`, axis: null }));
    }
  });
  it("enemy is always opposite party", () => {
    for (let s = 0; s < 50; s++) {
      for (const axis of [null, "horizontal", "vertical"]) {
        const r = chooseEdges({ seed: `s${s}`, axis });
        expect(r.enemy).toBe(oppositeEdge(r.party));
      }
    }
  });
  it("horizontal never returns top/bottom", () => {
    for (let s = 0; s < 50; s++) {
      const r = chooseEdges({ seed: `h${s}`, axis: "horizontal" });
      expect(["left", "right"]).toContain(r.party);
      expect(["left", "right"]).toContain(r.enemy);
    }
  });
  it("vertical never returns left/right", () => {
    for (let s = 0; s < 50; s++) {
      const r = chooseEdges({ seed: `v${s}`, axis: "vertical" });
      expect(["top", "bottom"]).toContain(r.party);
      expect(["top", "bottom"]).toContain(r.enemy);
    }
  });
  it("axis null reaches all four edges across seeds", () => {
    const seen = new Set();
    for (let s = 0; s < 200; s++) seen.add(chooseEdges({ seed: `n${s}`, axis: null }).party);
    expect([...seen].sort()).toEqual(["bottom", "left", "right", "top"]);
  });
  it("does not throw on malformed input", () => {
    expect(() => chooseEdges()).not.toThrow();
    expect(EDGES).toContain(chooseEdges({ axis: "bogus" }).party);
  });
});

describe("edgeStrip", () => {
  const base = { sceneWidth: 1920, sceneHeight: 1024, gridSize: 64 };
  it("left", () => {
    expect(edgeStrip({ ...base, edge: "left" })).toEqual({ x: 64, y: 64, width: 192, height: 896 });
  });
  it("right", () => {
    expect(edgeStrip({ ...base, edge: "right" })).toEqual({ x: 1664, y: 64, width: 192, height: 896 });
  });
  it("top", () => {
    expect(edgeStrip({ ...base, edge: "top" })).toEqual({ x: 64, y: 64, width: 1792, height: 192 });
  });
  it("bottom", () => {
    expect(edgeStrip({ ...base, edge: "bottom" })).toEqual({ x: 64, y: 768, width: 1792, height: 192 });
  });
  it("honours depth and inset", () => {
    expect(edgeStrip({ ...base, edge: "left", depthSquares: 2, insetSquares: 2 }))
      .toEqual({ x: 128, y: 128, width: 128, height: 768 });
  });
});
