import { describe, it, expect, vi } from "vitest";
import { terrainAt, makeTerrainContext } from "../scripts/terrain.mjs";

function region({ kind, pf2eDifficult, nativeDifficulty, testResult = true, testPoint } = {}) {
  const behaviors = [];
  if (kind) behaviors.push({ type: "pf2e-dungeon-crawl.terrain", system: { kind } });
  if (pf2eDifficult != null) behaviors.push({ type: "environmentFeature", system: { terrain: { difficult: pf2eDifficult } } });
  if (nativeDifficulty) behaviors.push({ type: "modifyMovementCost", system: { difficulties: nativeDifficulty } });
  return { behaviors, testPoint: testPoint ?? (() => testResult) };
}

describe("terrainAt (#973)", () => {
  it("unions kinds and takes the max PF2e difficult value across regions", () => {
    const scene = { regions: [region({ kind: "water" }), region({ pf2eDifficult: 2 })] };
    const result = terrainAt(scene, { x: 0, y: 0, elevation: 0 });
    expect(result.kinds).toEqual(new Set(["water"]));
    expect(result.difficulty).toBe(2);
  });

  it("takes the MAXIMUM of the three difficulty sources, never just one", () => {
    const layered = { regions: [region({ pf2eDifficult: 1 }), region({ nativeDifficulty: { walk: 3 } }), region({ kind: "rubble" })] };
    expect(terrainAt(layered, { x: 0, y: 0, elevation: 0 }, "walk").difficulty).toBe(2);
    const lower = { regions: [region({ pf2eDifficult: 2 }), region({ nativeDifficulty: { walk: 2 } })] };
    expect(terrainAt(lower, { x: 0, y: 0, elevation: 0 }, "walk").difficulty).toBe(2);
    const pf2eOnly = { regions: [region({ pf2eDifficult: 1 }), region({ nativeDifficulty: { fly: 1 } })] };
    expect(terrainAt(pf2eOnly, { x: 0, y: 0, elevation: 0 }, "walk").difficulty).toBe(1);
  });

  it("reads a native modifyMovementCost behavior's own difficulty for a specific mode", () => {
    const scene = { regions: [region({ nativeDifficulty: { fly: 1, walk: 2 } })] };
    expect(terrainAt(scene, { x: 0, y: 0, elevation: 0 }, "walk").difficulty).toBe(1);
    expect(terrainAt(scene, { x: 0, y: 0, elevation: 0 }, "fly").difficulty).toBe(0);
    expect(terrainAt(scene, { x: 0, y: 0, elevation: 0 }).difficulty).toBe(0);
  });

  it("ignores a region whose testPoint returns false, and a disabled behavior", () => {
    const scene = { regions: [region({ kind: "lava", testResult: false })] };
    expect(terrainAt(scene, { x: 0, y: 0, elevation: 0 }).kinds.size).toBe(0);
    const off = { regions: [{ behaviors: [{ type: "pf2e-dungeon-crawl.terrain", disabled: true, system: { kind: "lava" } }], testPoint: () => true }] };
    expect(terrainAt(off, { x: 0, y: 0, elevation: 0 }).kinds.size).toBe(0);
  });

  it("passes elevation inside the point object, not separately", () => {
    const testPoint = vi.fn(() => true);
    terrainAt({ regions: [region({ kind: "water", testPoint })] }, { x: 5, y: 6, elevation: 10 });
    expect(testPoint).toHaveBeenCalledWith({ x: 5, y: 6, elevation: 10 });
  });

  it("ignores an unknown kind and a region that throws", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = { regions: [{ behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "nope" } }], testPoint: () => true }, { behaviors: [{ type: "x" }], testPoint: () => { throw new Error("x"); } }] };
    expect(terrainAt(bad, { x: 0, y: 0, elevation: 0 }).kinds.size).toBe(0);
  });

  it("#1843: a forbidden zone is accepted and every zone carries its Region's id", () => {
    const scene = { regions: [{ id: "reg1", behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "forbidden" } }], testPoint: () => true }] };
    const at = terrainAt(scene, { x: 0, y: 0, elevation: 0 });
    expect(at.kinds).toEqual(new Set(["forbidden"]));
    expect(at.zones[0].regionId).toBe("reg1");
  });

  it("#1843: a disabled forbidden behavior is ignored", () => {
    const scene = { regions: [{ id: "reg1", behaviors: [{ type: "pf2e-dungeon-crawl.terrain", disabled: true, system: { kind: "forbidden" } }], testPoint: () => true }] };
    expect(terrainAt(scene, { x: 0, y: 0, elevation: 0 }).kinds.size).toBe(0);
  });

  it("exposes zone parameters (appliesToModes, excludeSourceTokenId, balanceDC)", () => {
    const scene = { regions: [{ behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "uneven", balanceDC: 18, appliesToModes: ["fly"], excludeSourceTokenId: "t1" } }], testPoint: () => true }] };
    expect(terrainAt(scene, { x: 0, y: 0, elevation: 0 }).zones).toEqual([{ kind: "uneven", balanceDC: 18, appliesToModes: ["fly"], excludeSourceTokenId: "t1", submerged: false }]);
  });

  it("#1702: an enemy-only zone reports enemyOnlyOfTokenId; other zones do not carry it", () => {
    const zoneOf = (system) => terrainAt({ regions: [{ behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system }], testPoint: () => true }] }, { x: 0, y: 0, elevation: 0 }).zones[0];
    expect(zoneOf({ kind: "rubble", enemyOnlyOfTokenId: "akata" }).enemyOnlyOfTokenId).toBe("akata");
    expect(zoneOf({ kind: "rubble" })).not.toHaveProperty("enemyOnlyOfTokenId");
  });

  it("#1201: a water zone reports submerged only when the flag is set; other kinds never do", () => {
    const zoneOf = (system) => terrainAt({ regions: [{ behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system }], testPoint: () => true }] }, { x: 0, y: 0, elevation: 0 }).zones[0];
    expect(zoneOf({ kind: "water", submerged: true }).submerged).toBe(true);
    expect(zoneOf({ kind: "water", submerged: false }).submerged).toBe(false);
    expect(zoneOf({ kind: "water" }).submerged).toBe(false);
    expect(zoneOf({ kind: "lava", submerged: true }).submerged).toBe(false);
  });

  it("accepts Foundry collections (contents) for regions and behaviors", () => {
    const r = region({ kind: "water" });
    const scene = { regions: { contents: [{ ...r, behaviors: { contents: r.behaviors } }] } };
    expect(terrainAt(scene, { x: 0, y: 0, elevation: 0 }).kinds.has("water")).toBe(true);
  });
});

describe("makeTerrainContext (#973)", () => {
  it("returns null for a scene with no terrain-bearing regions at all (the fast path)", () => {
    expect(makeTerrainContext({ regions: [] }, 100)).toBeNull();
    expect(makeTerrainContext({ regions: [{ behaviors: [] }] }, 100)).toBeNull();
    expect(makeTerrainContext({}, 100)).toBeNull();
    // A region whose only behaviors are not terrain (hazard damage, a zone with no behavior) is no terrain.
    expect(makeTerrainContext({ regions: [{ behaviors: [{ type: "applyDamage" }], testPoint: () => true }] }, 100)).toBeNull();
    expect(makeTerrainContext({ regions: [region({ kind: "water" }), { behaviors: [{ type: "x" }] }] }, 100)).not.toBeNull();
  });

  it("returns a working, cached at(cell, elevation) using the cell center", () => {
    const testPoint = vi.fn(() => true);
    const ctx = makeTerrainContext({ regions: [region({ kind: "water", testPoint })] }, 100);
    expect(ctx.at({ gx: 2, gy: 3 }, 10).kinds.has("water")).toBe(true);
    ctx.at({ gx: 2, gy: 3 }, 10);
    expect(testPoint).toHaveBeenCalledTimes(1);
    expect(testPoint).toHaveBeenCalledWith({ x: 250, y: 350, elevation: 10 });
  });
});
