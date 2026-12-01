import { describe, it, expect } from "vitest";
import { parseCatalogue, mapsForEnvironment, environmentsWithMaps, chooseSceneMap, planForceEnvironments }
  from "../scripts/encounter-maps.mjs";

const raw = [
  { id: "a", label: "A", file: "maps/a.webp", environments: ["forest", "swamp"], axis: "horizontal" },
  { id: "b", label: "B", file: "maps/b.webp", environments: ["urban"] },
  { id: "c", label: "C", environments: ["forest"] },
  { id: "d", label: "D", file: "maps/d.webp", environments: ["forest", "bogus"], axis: "vertical" },
];

describe("parseCatalogue", () => {
  it("drops entries without a file and strips unknown environments", () => {
    const cat = parseCatalogue(raw);
    expect(cat.map((m) => m.id)).toEqual(["a", "b", "d"]);
    expect(cat[2].environments).toEqual(["forest"]);
    expect(cat[1].axis).toBeNull();
  });
  it("never throws", () => {
    for (const bad of [null, undefined, 3, "x", [null, 1, {}]]) expect(parseCatalogue(bad)).toEqual([]);
  });
});

describe("lookups", () => {
  const cat = parseCatalogue(raw);
  it("mapsForEnvironment / environmentsWithMaps", () => {
    expect(mapsForEnvironment(cat, "forest").map((m) => m.id)).toEqual(["a", "d"]);
    expect(environmentsWithMaps(cat)).toEqual(["forest", "swamp", "urban"]);
  });
});

describe("chooseSceneMap", () => {
  const catalogue = parseCatalogue(raw);
  it("is deterministic and consistent", () => {
    for (const seed of ["s1", "s2", "s3", "s4"]) {
      const a = chooseSceneMap({ catalogue, environments: ["forest", "urban", "cave"], seed });
      const b = chooseSceneMap({ catalogue, environments: ["forest", "urban", "cave"], seed });
      expect(a).toEqual(b);
      expect(a.map.environments).toContain(a.environment);
      expect(["forest", "urban"]).toContain(a.environment);
    }
  });
  it("returns null when nothing qualifies", () => {
    expect(chooseSceneMap({ catalogue, environments: ["cave"], seed: "x" })).toBeNull();
    expect(chooseSceneMap({ catalogue: [], environments: ["forest"], seed: "x" })).toBeNull();
  });
  it("honours mapId", () => {
    const r = chooseSceneMap({ catalogue, environments: ["swamp", "urban"], mapId: "a", seed: "x" });
    expect(r.map.id).toBe("a");
    expect(r.environment).toBe("swamp");
    const r2 = chooseSceneMap({ catalogue, environments: ["cave"], mapId: "a", seed: "x" });
    expect(r2.map.id).toBe("a");
    expect(["forest", "swamp"]).toContain(r2.environment);
    expect(chooseSceneMap({ catalogue, environments: ["forest"], mapId: "zzz", seed: "x" })).toBeNull();
  });
});

describe("planForceEnvironments", () => {
  const t = ["forest", "swamp"];
  it("one force", () => {
    expect(planForceEnvironments({ tickedEnvironments: t, sceneEnvironment: "forest", forceOverrides: [null] })).toEqual([["forest"]]);
  });
  it("three forces, no overrides", () => {
    expect(planForceEnvironments({ tickedEnvironments: t, sceneEnvironment: "forest", forceOverrides: [null, null, null] }))
      .toEqual([["forest"], t, t]);
  });
  it("force 1 overridden", () => {
    expect(planForceEnvironments({ tickedEnvironments: t, sceneEnvironment: "forest", forceOverrides: [["cave"], null, null] }))
      .toEqual([["cave"], ["forest"], t]);
  });
  it("scene off", () => {
    expect(planForceEnvironments({ tickedEnvironments: t, sceneEnvironment: null, forceOverrides: [null, null] })).toEqual([t, t]);
    expect(planForceEnvironments({ tickedEnvironments: [], sceneEnvironment: null, forceOverrides: [null, null] })).toEqual([null, null]);
  });
});
