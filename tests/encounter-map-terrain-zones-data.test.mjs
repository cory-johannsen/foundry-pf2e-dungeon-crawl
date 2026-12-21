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
    expect(f.slice(0, 7).map((z) => z.note)).toContain("East rock ridge"); // the first seven are the originals; the second pass appended nine boulders
  });
});

describe("batch 1: summit-plateau, desert-basin, crystal-cavern-stream, druid-stone-clearing", () => {
  it("the cavern stream and pool is water, the clearing's ferns are difficult", () => {
    expect(kinds("crystal-cavern-stream")).toEqual(["water"]);
    expect(byId("crystal-cavern-stream").terrainZones[0].depth).toBe("shallow");
    expect(kinds("druid-stone-clearing")).toEqual(["difficult", "difficult"]);
  });
  it("the plateau and the dry basin show no difficult ground or water in the art, so carry none", () => {
    expect(byId("summit-plateau").terrainZones ?? []).toEqual([]);
    expect(byId("desert-basin").terrainZones.map((z) => z.zoneKind)).toEqual(Array(5).fill("difficult")); // second pass: a bone pile and brush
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
    expect(byId("reef-shipwreck").terrainZones.every((z) => z.zoneKind === "difficult")).toBe(true); // second pass: kelp and seaweed only
  });
});

describe("batch 3: forest-glade, flooded-temple-ruins, swamp-plank-crossing, haunted-bog", () => {
  it("the flooded ruins, the plank crossing's pools and the bog are shallow water", () => {
    for (const id of ["flooded-temple-ruins", "swamp-plank-crossing", "haunted-bog"]) {
      expect(kinds(id).length).toBeGreaterThan(0);
      expect(kinds(id).filter((k) => k === "water").length).toBeGreaterThan(0);
      expect(byId(id).terrainZones.filter((z) => z.zoneKind === "water").every((z) => z.depth === "shallow")).toBe(true);
      if (id === "haunted-bog") expect(kinds(id).filter((k) => k !== "water").every((k) => k === "difficult")).toBe(true); // second pass: bone piles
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
    expect(kinds("river-ford")[0]).toBe("water"); // the channel; reed clumps were added later (second look)
    expect(byId("river-ford").terrainZones[0].depth).toBe("shallow");
  });
});

describe("batch 5: ruined-tower-hill, snowfield, forest-stream-log, elemental-plateau", () => {
  it("the tower's rubble and the fallen masonry are difficult, the snowfield's four cracked-ice patches are difficult", () => {
    expect(kinds("ruined-tower-hill").slice(0, 2)).toEqual(["difficult", "difficult"]);
    expect(kinds("snowfield")).toEqual(["difficult", "difficult", "difficult", "difficult"]);
  });
  it("the forest stream is a shallow-water zone", () => {
    expect(kinds("forest-stream-log")[0]).toBe("water");
    expect(byId("forest-stream-log").terrainZones[0].depth).toBe("shallow");
  });
  it("the elemental plateau's sand and open lava have no terrain kind; its basalt, roots and slick ice were added as difficult in the second pass", () => {
    expect(byId("elemental-plateau").terrainZones.map((z) => z.zoneKind)).toEqual(["difficult", "difficult", "difficult"]);
  });
  it("the cliffs, tower wall, boulders, trunks and north walls the owner found missing are impassable forbidden zones (second look, owner review)", () => {
    const notes = (id) => byId(id).forbiddenZones.map((z) => z.note);
    expect(notes("ruined-tower-hill").filter((n) => /cliff/i.test(n))).toHaveLength(3);
    expect(notes("ruined-tower-hill")).toContain("Tower wall ring (the gap at the south-west is the collapsed entrance)");
    expect(byId("ruined-tower-hill").forbiddenZones.slice(0, 8).map((z) => z.note)).toContain("Tower wall ring (the gap at the south-west is the collapsed entrance)"); // first eight are the originals
    expect(notes("snowfield").filter((n) => /boulder/i.test(n)).length).toBeGreaterThanOrEqual(10);
    expect(byId("snowfield").forbiddenZones.slice(0, 14)).toHaveLength(14); // the first 14 are the originals
    expect(notes("forest-stream-log").slice(0, 2)).toEqual(["Great tree trunk, north", "Tree trunk, south"]); // the second pass appended the boulders and bushes
    expect(notes("elemental-plateau").filter((n) => /^North wall/.test(n))).toHaveLength(2);
    expect(byId("elemental-plateau").forbiddenZones.slice(0, 5).map((z) => z.note)).toContain("Standing stone, south"); // first five are the originals
  });
  it("the fallen log across the forest stream is difficult terrain, a balance crossing, beside the shallow water", () => {
    expect(kinds("forest-stream-log").slice(0, 2)).toEqual(["water", "difficult"]);
  });
});

describe("batch 6: shattered-ritual-ground, alley-crossroads, harbor-dockside, city-gate-bridge", () => {
  const notes = (id) => byId(id).forbiddenZones.map((z) => z.note);
  it("the ritual ground's void channels are forbidden with the two stone bridges left open, plus its columns and crystals", () => {
    expect(notes("shattered-ritual-ground").filter((n) => /^Void/.test(n))).toHaveLength(3);
    expect(notes("shattered-ritual-ground").filter((n) => /column/i.test(n))).toHaveLength(7);
    expect(notes("shattered-ritual-ground").filter((n) => /crystal/i.test(n))).toHaveLength(5);
    expect(byId("shattered-ritual-ground").terrainZones).toEqual([]);
    // the bridges: y 135-188 px (4.0 to 5.75 squares) is in none of the channel polygons at x 300-370 px
    const ys = byId("shattered-ritual-ground").forbiddenZones.filter((z) => /^Void/.test(z.note)).flatMap((z) => (z.points ?? []).map((p) => p[1]));
    expect(ys.some((y) => y > 4.25 && y < 5.5)).toBe(false);
  });
  it("the alley's houses, barrels, crates and cart are forbidden", () => {
    expect(notes("alley-crossroads").filter((n) => /house/i.test(n))).toHaveLength(8);
    expect(byId("alley-crossroads").forbiddenZones).toHaveLength(21);
    expect(byId("alley-crossroads").terrainZones).toEqual([]);
  });
  it("the harbour's sea is deep water around the docks, and the hulls, boats, crane, warehouses and stacks are forbidden", () => {
    expect(byId("harbor-dockside").terrainZones.map((z) => [z.zoneKind, z.depth])).toEqual([["water", "deep"], ["water", "deep"], ["water", "deep"]]);
    expect(notes("harbor-dockside")).toContain("Moored ship hull");
    expect(notes("harbor-dockside").filter((n) => /boat/i.test(n))).toHaveLength(5);
    expect(notes("harbor-dockside").filter((n) => /Crane/.test(n))).toHaveLength(2);
    expect(byId("harbor-dockside").forbiddenZones).toHaveLength(22);
  });
  it("the gate's moat is deep water either side of the bridge, and the walls, towers, braziers and stacks are forbidden", () => {
    expect(byId("city-gate-bridge").terrainZones.map((z) => [z.zoneKind, z.depth])).toEqual([["water", "deep"], ["water", "deep"]]);
    expect(notes("city-gate-bridge").filter((n) => /tower/i.test(n))).toHaveLength(2);
    expect(notes("city-gate-bridge").filter((n) => /Brazier/.test(n))).toHaveLength(4);
    expect(notes("city-gate-bridge").filter((n) => /parapet/i.test(n))).toHaveLength(2);
    expect(byId("city-gate-bridge").forbiddenZones).toHaveLength(25);
  });
});

describe("batch 7: tavern-common-room, merchant-shop, temple-nave", () => {
  const notes = (id) => byId(id).forbiddenZones.map((z) => z.note);
  it("the tavern's walls, bar, hearth, tables, benches and barrels are forbidden; its stairs, chairs and bar stools are difficult", () => {
    expect(notes("tavern-common-room").filter((n) => /^(North|West|East|South) wall/i.test(n))).toHaveLength(5);
    expect(notes("tavern-common-room").filter((n) => /^Table/.test(n))).toHaveLength(7);
    expect(notes("tavern-common-room")).toContain("Bar counter");
    expect(notes("tavern-common-room")).toContain("Stone fireplace");
    expect(byId("tavern-common-room").forbiddenZones).toHaveLength(33);
    expect(kinds("tavern-common-room")).toEqual(Array(8).fill("difficult"));
    // the front door in the south wall stays open: no wall zone covers x 440-570 px at y 505-533
    expect(notes("tavern-common-room").filter((n) => /^South wall/.test(n))).toEqual(["South wall, west of the door", "South wall, east of the door"]);
  });
  it("the shop's walls (with the door gaps open), counter, racks, shelves, benches and stock-room stacks are forbidden", () => {
    expect(notes("merchant-shop").filter((n) => /wall/i.test(n))).toHaveLength(13);
    expect(notes("merchant-shop")).toContain("Counter and display cases (L-shaped)");
    expect(notes("merchant-shop").filter((n) => /Bench counter/.test(n))).toHaveLength(4);
    expect(byId("merchant-shop").forbiddenZones).toHaveLength(35);
    expect(byId("merchant-shop").terrainZones).toEqual([]);
  });
  it("the nave's pillars, pew blocks, walls, tables, altar and braziers are forbidden", () => {
    expect(notes("temple-nave").filter((n) => /^Pillar/.test(n))).toHaveLength(8);
    expect(notes("temple-nave").filter((n) => /^Pews/.test(n))).toHaveLength(2);
    expect(notes("temple-nave")).toContain("Altar");
    expect(byId("temple-nave").forbiddenZones).toHaveLength(32);
    expect(byId("temple-nave").terrainZones).toEqual([]);
  });
});

describe("second pass: forest-stream-log, elemental-plateau, alpine-meadow-tarn (#2740)", () => {
  const f = (id) => byId(id).forbiddenZones.map((z) => z.note);
  it("forest-stream-log marks its mossy boulders, rocks and dense bushes as forbidden and its ferns and mushrooms as difficult", () => {
    expect(f("forest-stream-log").filter((n) => /boulder|rock/i.test(n))).toHaveLength(8);
    expect(f("forest-stream-log").filter((n) => /bush/i.test(n))).toHaveLength(5);
    expect(byId("forest-stream-log").forbiddenZones).toHaveLength(15);
    expect(kinds("forest-stream-log").filter((k) => k === "difficult")).toHaveLength(9); // 8 undergrowth patches + the log
  });
  it("elemental-plateau marks crystals and east boulders forbidden; basalt/lava seams, roots and slick ice are difficult", () => {
    expect(f("elemental-plateau").filter((n) => /crystal/i.test(n))).toHaveLength(5);
    expect(f("elemental-plateau").filter((n) => /oulder/.test(n))).toHaveLength(4);
    expect(kinds("elemental-plateau")).toEqual(["difficult", "difficult", "difficult"]);
    expect(byId("elemental-plateau").terrainZones.map((z) => z.note)).toEqual([
      "Cracked basalt and lava seams, north-west", "Tangled roots, north-east and east", "Frozen floor (slick ice), south-east",
    ]);
  });
  it("alpine-meadow-tarn gains nine loose boulders and three difficult rubble zones", () => {
    expect(byId("alpine-meadow-tarn").forbiddenZones).toHaveLength(16);
    expect(kinds("alpine-meadow-tarn")).toEqual(["water", "water", "difficult", "difficult", "difficult", "difficult", "difficult"]);
  });
});

describe("river-ford second look (#2740)", () => {
  const rf = () => byId("river-ford");
  const notes = () => rf().forbiddenZones.map((z) => z.note);
  it("every willow and tree trunk, bush and boulder group is a forbidden zone; the ford itself stays open", () => {
    expect(notes().filter((n) => /trunk/i.test(n))).toHaveLength(5);
    expect(notes().filter((n) => /^Bush/.test(n))).toHaveLength(4);
    expect(notes().filter((n) => /oulder/.test(n)).length).toBeGreaterThanOrEqual(12);
    expect(notes().some((n) => /snag/i.test(n))).toBe(true);
    expect(rf().forbiddenZones).toHaveLength(27);
  });
  it("keeps the shallow river zone and adds five difficult reed clumps", () => {
    expect(rf().terrainZones[0]).toMatchObject({ zoneKind: "water", depth: "shallow" });
    expect(rf().terrainZones.slice(1).map((z) => z.zoneKind)).toEqual(Array(5).fill("difficult"));
  });
});

describe("second pass, part 2: ruined-tower-hill, snowfield, desert-basin, summit-plateau, haunted-bog, reef-shipwreck (#2740)", () => {
  const counts = (id) => [byId(id).forbiddenZones.length, (byId(id).terrainZones ?? []).length];
  const fnotes = (id) => byId(id).forbiddenZones.map((z) => z.note);
  const tnotes = (id) => (byId(id).terrainZones ?? []).map((z) => z.note);
  it("each map carries the forbidden and terrain zones listed in the second-pass review", () => {
    expect(counts("ruined-tower-hill")).toEqual([16, 6]);
    expect(counts("snowfield")).toEqual([24, 4]);
    expect(counts("desert-basin")).toEqual([30, 5]);
    expect(counts("summit-plateau")).toEqual([22, 0]);
    expect(counts("haunted-bog")).toEqual([12, 10]);
    expect(counts("reef-shipwreck")).toEqual([11, 10]);
  });
  it("marks the old tree's trunk, the dead trees and conifers, the cactus and tumbleweeds as forbidden", () => {
    expect(fnotes("ruined-tower-hill")).toContain("Old gnarled tree, trunk");
    expect(fnotes("snowfield").filter((n) => /Dead tree|conifer/i.test(n))).toHaveLength(8);
    expect(fnotes("desert-basin").filter((n) => /Tumbleweed|Cactus|brush/i.test(n))).toHaveLength(5);
  });
  it("marks the bone piles and kelp as difficult, not forbidden", () => {
    expect(tnotes("haunted-bog").filter((n) => /Bone|Rib/.test(n))).toHaveLength(8);
    expect(tnotes("reef-shipwreck").filter((n) => /Kelp|Seaweed/.test(n))).toHaveLength(10);
    expect(tnotes("desert-basin")).toContain("Bone pile, west");
    expect(kinds("haunted-bog").slice(-8)).toEqual(Array(8).fill("difficult"));
  });
});
