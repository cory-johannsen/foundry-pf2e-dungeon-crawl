import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import Ajv from "ajv";
import { parseCatalogueWithProblems, buildTerrainZoneRegionData, buildZoneWallData, TERRAIN_ZONE_KINDS } from "../scripts/encounter-maps.mjs";
import { createEncounterScene, createTerrainZoneRegions } from "../scripts/encounter-scene.mjs";

// #2740: terrainZones on an encounter map (difficult, greater-difficult, water shallow/deep) become Regions on the battle scene.
const base = { id: "m", label: "Map M", file: "assets/encounter-maps/m.webp", environments: ["forest"] };
const load = (terrainZones, over = {}) => parseCatalogueWithProblems([{ ...base, terrainZones, ...over }]);
const rect = (over = {}) => ({ kind: "difficult", x: 2, y: 3, w: 4, h: 2, ...over });

describe("parsing terrainZones", () => {
  it("TERRAIN_ZONE_KINDS", () => expect(TERRAIN_ZONE_KINDS).toEqual(["difficult", "greater-difficult", "water"]));
  it("a rectangle of each kind loads with zoneKind set", () => {
    const { maps, problems } = load([rect(), rect({ kind: "greater-difficult" }), rect({ kind: "water", depth: "deep" })]);
    expect(problems).toEqual([]);
    expect(maps[0].terrainZones.map((z) => [z.kind, z.zoneKind, z.depth])).toEqual([["rect", "difficult", undefined], ["rect", "greater-difficult", undefined], ["rect", "water", "deep"]]);
  });
  it("a polygon zone loads", () => {
    const { maps } = load([{ kind: "water", points: [[1, 1], [5, 1], [3, 4]] }]);
    expect(maps[0].terrainZones[0]).toMatchObject({ kind: "polygon", zoneKind: "water", points: [[1, 1], [5, 1], [3, 4]] });
  });
  it("water without depth is accepted and carries no depth", () => {
    const { maps, problems } = load([rect({ kind: "water" })]);
    expect(problems).toEqual([]);
    expect(maps[0].terrainZones[0].depth).toBeUndefined();
  });
  it.each([
    ["an unknown kind", rect({ kind: "lava" }), /terrain zone 0.*kind/],
    ["depth on a difficult zone", rect({ depth: "deep" }), /terrain zone 0.*depth/],
    ["a depth other than shallow or deep", rect({ kind: "water", depth: "bottomless" }), /terrain zone 0.*depth/],
    ["a walls key", rect({ walls: true }), /terrain zone 0.*walls/],
    ["a bad polygon", { kind: "water", points: [[1, 1], [2, 2]] }, /terrain zone 0/],
    ["a rectangle outside the grid", rect({ x: 29, w: 5 }), /terrain zone 0.*outside/],
  ])("%s is dropped with a problem line", (_n, z, re) => {
    const { maps, problems } = load([z]);
    expect(maps).toHaveLength(1);
    expect(maps[0].terrainZones).toEqual([]);
    expect(problems.join("|")).toMatch(re);
    expect(problems[0]).toMatch(/^map m: terrain zone 0/);
  });
  it("the problem line names the note", () => {
    expect(load([rect({ kind: "lava", note: "pond" })]).problems[0]).toMatch(/^map m: terrain zone 0 \(pond\): /);
  });
  it("a non-array terrainZones is ignored with a problem and the map loads", () => {
    const r = load("nope");
    expect(r.problems).toEqual(["map m: terrainZones is not an array; ignored"]);
    expect(r.maps[0].terrainZones).toEqual([]);
  });
  it("a bad zone keeps its siblings and the map", () => {
    const r = load([rect(), rect({ kind: "lava" }), rect({ kind: "water" })]);
    expect(r.maps[0].terrainZones.map((z) => z.zoneKind)).toEqual(["difficult", "water"]);
  });
  it("a map without the field has terrainZones []", () => {
    expect(parseCatalogueWithProblems([base]).maps[0].terrainZones).toEqual([]);
  });
  it("forbiddenZones parse unchanged beside terrainZones", () => {
    const f = [{ x: 1, y: 1, w: 2, h: 2, note: "pillar" }];
    const a = parseCatalogueWithProblems([{ ...base, forbiddenZones: f }]).maps[0].forbiddenZones;
    const b = parseCatalogueWithProblems([{ ...base, forbiddenZones: f, terrainZones: [rect()] }]).maps[0].forbiddenZones;
    expect(b).toEqual(a);
  });
});

describe("the schema", () => {
  const schema = JSON.parse(readFileSync(new URL("../data/schema/encounter-maps.schema.json", import.meta.url), "utf8"));
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  const doc = (zones) => ({ version: 1, maps: [{ ...base, terrainZones: zones }] });
  it("accepts a valid terrain zone and rejects an unknown kind, a depth on the wrong kind's value, walls and unknown keys", () => {
    expect(validate(doc([rect(), rect({ kind: "water", depth: "shallow" }), { kind: "greater-difficult", points: [[1, 1], [2, 1], [2, 2]], note: "x" }])), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(doc([rect({ kind: "lava" })]))).toBe(false);
    expect(validate(doc([rect({ kind: "water", depth: "bottomless" })]))).toBe(false);
    expect(validate(doc([rect({ walls: true })]))).toBe(false);
    expect(validate(doc([rect({ surprise: 1 })]))).toBe(false);
  });
});

describe("buildTerrainZoneRegionData", () => {
  const data = (zones) => buildTerrainZoneRegionData(load(zones).maps[0]);
  it("difficult and greater-difficult use the system environmentFeature behaviour", () => {
    const [a, b] = data([rect(), rect({ kind: "greater-difficult" })]);
    expect(a.behaviors).toEqual([expect.objectContaining({ type: "environmentFeature", system: { terrain: { difficult: 1 } } })]);
    expect(b.behaviors[0].system).toEqual({ terrain: { difficult: 2 } });
  });
  it("deep water is the module Terrain behaviour, submerged; shallow and depth-less are not", () => {
    const [d, s, n] = data([rect({ kind: "water", depth: "deep" }), rect({ kind: "water", depth: "shallow" }), rect({ kind: "water" })]);
    expect(d.behaviors[0]).toMatchObject({ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water", submerged: true } });
    expect(s.behaviors[0].system).toEqual({ kind: "water", submerged: false });
    expect(n.behaviors[0].system).toEqual({ kind: "water", submerged: false });
  });
  it("each Region carries its authored index and map id in the module flag, pixel shapes and names", () => {
    const rs = data([rect({ note: "scree" }), { kind: "water", points: [[1, 1], [5, 1], [3, 4]] }]);
    expect(rs[0].flags["pf2e-dungeon-crawl"].encounterTerrainZone).toEqual({ mapId: "m", index: 0 });
    expect(rs[1].flags["pf2e-dungeon-crawl"].encounterTerrainZone).toEqual({ mapId: "m", index: 1 });
    expect(rs[0].shapes[0]).toMatchObject({ type: "rectangle", x: 128, y: 192, width: 256, height: 128 });
    expect(rs[1].shapes[0]).toMatchObject({ type: "polygon", points: [64, 64, 320, 64, 192, 256] });
    expect(rs[0].name).toBe("Difficult: scree");
    expect(rs[1].name).toBe("Water: Map M");
  });
  it("no zones gives [] and terrain zones never make walls", () => {
    expect(buildTerrainZoneRegionData(load(undefined).maps[0])).toEqual([]);
    expect(buildZoneWallData(load([rect(), rect({ kind: "water" })]).maps[0])).toEqual([]);
    expect(buildTerrainZoneRegionData(null)).toEqual([]);
  });
});

describe("creating the Regions on the scene", () => {
  let created;
  const both = () => load([rect(), rect({ kind: "water", depth: "deep" })], { forbiddenZones: [{ x: 1, y: 1, w: 2, h: 2 }] }).maps[0];
  const only = (zones) => load(zones).maps[0];
  beforeEach(() => {
    created = [];
    globalThis.CONFIG = { RegionBehavior: { dataModels: { "pf2e-dungeon-crawl.terrain": class {}, environmentFeature: class {} } } };
    globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "new", createEmbeddedDocuments: vi.fn(async (type, docs) => { created.push([type, docs]); return docs.map((x, i) => ({ id: `r${i}`, ...x })); }) })) };
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const run = (map, extra = {}) => createEncounterScene({ map, originSceneId: "orig", encounterId: "e1", environment: "forest", ...extra });
  it("a map with only terrainZones makes one Region call and no Wall call", async () => {
    await run(only([rect(), rect({ kind: "water" })]));
    expect(created.map((c) => c[0])).toEqual(["Region"]);
    expect(created[0][1]).toHaveLength(2);
  });
  it("a map with both lists makes forbidden Regions, terrain Regions, then Walls in that order", async () => {
    await run(both());
    expect(created.map((c) => c[0])).toEqual(["Region", "Region", "Wall"]);
    expect(created[0][1][0].name).toMatch(/^Forbidden/);
    expect(created[1][1]).toHaveLength(2);
  });
  it("the outdoor-lighting path creates the terrain zones exactly once", async () => {
    await run(only([rect()]), { outdoorTimeLighting: true });
    expect(Scene.create).toHaveBeenCalledTimes(1);
    expect(created.map((c) => c[0])).toEqual(["Region"]);
  });
  it("createTerrainZoneRegions returns the count and never throws", async () => {
    const s = { createEmbeddedDocuments: vi.fn(async (_t, docs) => docs) };
    expect(await createTerrainZoneRegions(s, only([rect(), rect({ kind: "water" })]))).toBe(2);
    expect(await createTerrainZoneRegions(s, only(undefined))).toBe(0);
    expect(await createTerrainZoneRegions(null, only([rect()]))).toBe(0);
    expect(await createTerrainZoneRegions({ createEmbeddedDocuments: async () => { throw new Error("boom"); } }, only([rect()]))).toBe(0);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("#2740"), expect.anything());
  });
  it("when only environmentFeature is registered the water Regions are skipped, difficult ones created and the missing type named", async () => {
    globalThis.CONFIG = { RegionBehavior: { dataModels: { environmentFeature: class {} } } };
    const s = { createEmbeddedDocuments: vi.fn(async (_t, docs) => docs) };
    expect(await createTerrainZoneRegions(s, only([rect(), rect({ kind: "water" })]))).toBe(1);
    expect(s.createEmbeddedDocuments.mock.calls[0][1].map((d) => d.behaviors[0].type)).toEqual(["environmentFeature"]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("pf2e-dungeon-crawl.terrain"));
  });
});
