import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseCatalogueWithProblems } from "../scripts/encounter-maps.mjs";

// #2740: the shipped catalogue's terrain zones. Each batch of maps adds its own block pinning the zone kinds the art needs.
const raw = JSON.parse(readFileSync(new URL("../data/encounter-maps.json", import.meta.url), "utf8"));
const { maps, problems } = parseCatalogueWithProblems(raw.maps);
const byId = (id) => maps.find((m) => m.id === id);
const kinds = (id) => byId(id).terrainZones.map((z) => z.zoneKind);

describe("the shipped catalogue", () => {
  it("has no terrain-zone problem line", () => {
    expect(problems.filter((p) => /terrain zone|terrainZones/.test(p))).toEqual([]);
  });
});

describe("batch 0: alpine-meadow-tarn", () => {
  it("the tarn is water (shallow margin, deep centre) and the grey scree is difficult", () => {
    const zones = byId("alpine-meadow-tarn").terrainZones;
    expect(zones.filter((z) => z.zoneKind === "water").map((z) => z.depth).sort()).toEqual(["deep", "shallow"]);
    expect(kinds("alpine-meadow-tarn")).toContain("difficult");
  });
  it("the Tarn is no longer a forbidden zone, and the rock ridges still are", () => {
    const f = byId("alpine-meadow-tarn").forbiddenZones;
    expect(f.some((z) => z.note === "Tarn")).toBe(false);
    expect(f.map((z) => z.note)).toContain("West rock ridge");
    expect(f).toHaveLength(7);
  });
});

describe("batch 1: summit-plateau, desert-basin, crystal-cavern-stream, druid-stone-clearing", () => {
  it("the cavern stream and pool is water, the clearing's ferns are difficult", () => {
    expect(kinds("crystal-cavern-stream")).toEqual(["water"]);
    expect(byId("crystal-cavern-stream").terrainZones[0].depth).toBe("shallow");
    expect(kinds("druid-stone-clearing")).toEqual(["difficult", "difficult"]);
  });
  it("the plateau and the dry basin show no difficult ground or water in the art, so carry none", () => {
    expect(byId("summit-plateau").terrainZones).toEqual([]);
    expect(byId("desert-basin").terrainZones).toEqual([]);
  });
});

describe("batch 2: wine-cellar, reef-shipwreck, autumn-ruined-cabin, swamp-stilt-village", () => {
  it("the collapsed cabin interior is difficult and the swamp's reed shallows and bog are shallow water", () => {
    expect(kinds("autumn-ruined-cabin")).toEqual(["difficult"]);
    expect(kinds("swamp-stilt-village")).toEqual(["water", "water", "water"]);
    expect(byId("swamp-stilt-village").terrainZones.every((z) => z.depth === "shallow")).toBe(true);
  });
  it("the cellar's flagstones and the underwater reef (whole-map underwater environment) carry no zones", () => {
    expect(byId("wine-cellar").terrainZones).toEqual([]);
    expect(byId("reef-shipwreck").terrainZones).toEqual([]);
  });
});

describe("batch 3: forest-glade, flooded-temple-ruins, swamp-plank-crossing, haunted-bog", () => {
  it("the flooded ruins, the plank crossing's pools and the bog are shallow water", () => {
    for (const id of ["flooded-temple-ruins", "swamp-plank-crossing", "haunted-bog"]) {
      expect(kinds(id).length).toBeGreaterThan(0);
      expect(kinds(id).every((k) => k === "water")).toBe(true);
      expect(byId(id).terrainZones.every((z) => z.depth === "shallow")).toBe(true);
    }
  });
  it("the open glade carries no zones", () => {
    expect(byId("forest-glade").terrainZones).toEqual([]);
  });
});
