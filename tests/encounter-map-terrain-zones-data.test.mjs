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

describe("batch 4: farmyard, coastal-cliff-road, crossroads-wagon, river-ford", () => {
  it("the farmyard's three plots of crop rows are difficult ground", () => {
    expect(kinds("farmyard")).toEqual(["difficult", "difficult", "difficult"]);
  });
  it("the coastal road has loose scree (difficult) and the open sea below the cliff (deep water)", () => {
    const zones = byId("coastal-cliff-road").terrainZones;
    expect(zones.map((z) => z.zoneKind)).toEqual(["difficult", "water"]);
    expect(zones[1].depth).toBe("deep");
  });
  it("the crossroads has one thicket of shrubs, and the river-ford's channel and cobbled ford is one shallow-water zone", () => {
    expect(kinds("crossroads-wagon")).toEqual(["difficult"]);
    expect(kinds("river-ford")).toEqual(["water"]);
    expect(byId("river-ford").terrainZones[0].depth).toBe("shallow");
  });
});

describe("batch 5: ruined-tower-hill, snowfield, forest-stream-log, elemental-plateau", () => {
  it("the tower's rubble and the fallen masonry are difficult, the snowfield's four cracked-ice patches are difficult", () => {
    expect(kinds("ruined-tower-hill")).toEqual(["difficult", "difficult"]);
    expect(kinds("snowfield")).toEqual(["difficult", "difficult", "difficult", "difficult"]);
  });
  it("the forest stream is a shallow-water zone", () => {
    expect(kinds("forest-stream-log")[0]).toBe("water");
    expect(byId("forest-stream-log").terrainZones[0].depth).toBe("shallow");
  });
  it("the elemental plateau's lava, sand and ice are not terrain kinds here, so it carries no terrain zones", () => {
    expect(byId("elemental-plateau").terrainZones).toEqual([]);
  });
  it("the cliffs, tower wall, boulders, trunks and north walls the owner found missing are impassable forbidden zones (second look, owner review)", () => {
    const notes = (id) => byId(id).forbiddenZones.map((z) => z.note);
    expect(notes("ruined-tower-hill").filter((n) => /cliff/i.test(n))).toHaveLength(3);
    expect(notes("ruined-tower-hill")).toContain("Tower wall ring (the gap at the south-west is the collapsed entrance)");
    expect(byId("ruined-tower-hill").forbiddenZones).toHaveLength(8);
    expect(notes("snowfield").filter((n) => /boulder/i.test(n)).length).toBeGreaterThanOrEqual(10);
    expect(byId("snowfield").forbiddenZones).toHaveLength(14);
    expect(notes("forest-stream-log")).toEqual(["Great tree trunk, north", "Tree trunk, south"]);
    expect(notes("elemental-plateau").filter((n) => /^North wall/.test(n))).toHaveLength(2);
    expect(byId("elemental-plateau").forbiddenZones).toHaveLength(5);
  });
  it("the fallen log across the forest stream is difficult terrain, a balance crossing, beside the shallow water", () => {
    expect(kinds("forest-stream-log")).toEqual(["water", "difficult"]);
  });
});
