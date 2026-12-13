import { describe, it, expect, beforeEach, afterEach } from "vitest";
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

// #1928: forbidden zones on an encounter map (grid cells from the map's top-left; the scene is a fixed 30 by 16 cells).
import { parseCatalogueWithProblems, ENCOUNTER_GRID_CELLS } from "../scripts/encounter-maps.mjs";

describe("forbidden zones (#1928)", () => {
  const map = (zones, extra = {}) => ({ id: "m", label: "Map M", file: "maps/m.webp", environments: ["forest"], ...(zones === undefined ? {} : { forbiddenZones: zones }), ...extra });
  const parse = (zones) => parseCatalogueWithProblems([map(zones)]);

  it("ENCOUNTER_GRID_CELLS is derived from the scene constants", () => {
    expect(ENCOUNTER_GRID_CELLS).toEqual({ cols: 1920 / 64, rows: Math.floor(((1536 * 1920) / 2752) / 64) });
    expect(ENCOUNTER_GRID_CELLS).toEqual({ cols: 30, rows: 16 });
  });
  it("a map without zones gets [] and no problems; parseCatalogue is the same maps", () => {
    const r = parse(undefined);
    expect(r.maps[0].forbiddenZones).toEqual([]);
    expect(r.problems).toEqual([]);
    expect(parseCatalogue([map(undefined)])).toEqual(r.maps);
  });
  it("a good rectangle and a good polygon come back normalized, with their notes", () => {
    const r = parse([{ x: 2, y: 3, w: 4, h: 2, note: "the pillar" }, { points: [[1, 1], [5, 1], [3, 4]] }]);
    expect(r.problems).toEqual([]);
    expect(r.maps[0].forbiddenZones).toEqual([
      { kind: "rect", x: 2, y: 3, w: 4, h: 2, walls: true, note: "the pillar" },
      { kind: "polygon", points: [[1, 1], [5, 1], [3, 4]], walls: true },
    ]);
  });
  it("a zone touching the far edge exactly is inside the grid", () => {
    expect(parse([{ x: 26, y: 12, w: 4, h: 4 }, { points: [[0, 0], [30, 0], [30, 16]] }]).problems).toEqual([]);
  });
  it.each([
    ["runs past the right edge by one cell", { x: 27, y: 0, w: 4, h: 2 }],
    ["runs past the bottom edge by one cell", { x: 0, y: 15, w: 2, h: 2 }],
    ["has a negative x", { x: -1, y: 0, w: 2, h: 2 }],
    ["has a negative y", { x: 0, y: -1, w: 2, h: 2 }],
    ["has zero width", { x: 1, y: 1, w: 0, h: 2 }],
    ["has negative height", { x: 1, y: 1, w: 2, h: -1 }],
    ["has a non-numeric width", { x: 1, y: 1, w: "2", h: 2 }],
    ["has a non-finite coordinate", { x: Infinity, y: 1, w: 2, h: 2 }],
    ["has two polygon points", { points: [[1, 1], [2, 2]] }],
    ["has a polygon point off the grid", { points: [[1, 1], [31, 1], [3, 4]] }],
    ["has a non-numeric polygon coordinate", { points: [[1, 1], ["a", 1], [3, 4]] }],
    ["has a malformed polygon point", { points: [[1, 1], [5], [3, 4]] }],
    ["has both points and a rectangle", { points: [[1, 1], [5, 1], [3, 4]], x: 1, y: 1, w: 2, h: 2 }],
    ["has neither shape", { note: "empty" }],
    ["is not an object", 7],
    ["is null", null],
  ])("drops only a zone that %s, and names the map and the zone", (_why, bad) => {
    const good = { x: 2, y: 2, w: 2, h: 2 };
    const r = parse([good, bad, { x: 5, y: 5, w: 1, h: 1 }]);
    expect(r.maps).toHaveLength(1);
    expect(r.maps[0].forbiddenZones.map((z) => z.x)).toEqual([2, 5]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/^map m: forbidden zone 1/);
  });
  it("the problem line names the note too", () => {
    expect(parse([{ x: 40, y: 0, w: 1, h: 1, note: "the lake" }]).problems[0]).toMatch(/^map m: forbidden zone 0 \(the lake\): /);
  });
  it("a forbiddenZones value that is not an array is one problem, and the map survives with none", () => {
    const r = parse({ x: 1 });
    expect(r.maps[0].forbiddenZones).toEqual([]);
    expect(r.problems).toEqual([expect.stringMatching(/^map m: forbiddenZones is not an array/)]);
  });
  it("a bad zone never drops the map or its other fields", () => {
    const r = parseCatalogueWithProblems([map([{ x: -4, y: 0, w: 1, h: 1 }], { axis: "vertical" })]);
    expect(r.maps[0]).toMatchObject({ id: "m", file: "maps/m.webp", axis: "vertical", forbiddenZones: [] });
  });
  it("never throws on junk input", () => {
    for (const bad of [null, undefined, 3, "x", [null, 1, {}]]) expect(parseCatalogueWithProblems(bad)).toEqual({ maps: [], problems: [] });
  });
});

// #1928 Task 2: forbidden zones -> Region creation data (pixels), read back through the real terrainAt.
import { buildForbiddenRegionData } from "../scripts/encounter-maps.mjs";
import { terrainAt } from "../scripts/terrain.mjs";

describe("buildForbiddenRegionData (#1928)", () => {
  const entry = (zones, label = "Map M") => parseCatalogue([{ id: "m", label, file: "maps/m.webp", environments: ["forest"], forbiddenZones: zones }])[0];

  it("a rectangle becomes a pixel rectangle Region with the Terrain behavior at kind forbidden", () => {
    const [r] = buildForbiddenRegionData(entry([{ x: 2, y: 3, w: 4, h: 2 }]));
    expect(r.shapes).toEqual([{ type: "rectangle", x: 128, y: 192, width: 256, height: 128, rotation: 0, hole: false }]);
    expect(r.behaviors).toEqual([{ type: "pf2e-dungeon-crawl.terrain", name: r.name, system: { kind: "forbidden" } }]);
    expect(r.flags["pf2e-dungeon-crawl"].encounterForbiddenZone).toEqual({ mapId: "m", index: 0 });
    expect(r).toMatchObject({ color: "#8f3a3a", visibility: 2 });
  });
  it("a polygon becomes flat pixel points", () => {
    const [r] = buildForbiddenRegionData(entry([{ points: [[1, 1], [5, 1], [3, 4]] }]));
    expect(r.shapes).toEqual([{ type: "polygon", points: [64, 64, 320, 64, 192, 256], hole: false }]);
  });
  it("is named for the note, else the map label, and carries each zone's own index", () => {
    const rs = buildForbiddenRegionData(entry([{ x: 0, y: 0, w: 1, h: 1, note: "the lake" }, { x: 2, y: 2, w: 1, h: 1 }]));
    expect(rs.map((r) => r.name)).toEqual(["Forbidden: the lake", "Forbidden: Map M"]);
    expect(rs.map((r) => r.flags["pf2e-dungeon-crawl"].encounterForbiddenZone.index)).toEqual([0, 1]);
  });
  it("a map without zones, or no map, gives []", () => {
    expect(buildForbiddenRegionData(entry(undefined))).toEqual([]);
    expect(buildForbiddenRegionData({ id: "old", label: "Old" })).toEqual([]);
    expect(buildForbiddenRegionData(null)).toEqual([]);
  });
  it("scales with gridSize and honors a different behavior type and module id", () => {
    const [r] = buildForbiddenRegionData(entry([{ x: 2, y: 3, w: 4, h: 2 }]), { gridSize: 100, behaviorType: "x.terrain", moduleId: "x" });
    expect(r.shapes[0]).toMatchObject({ x: 200, y: 300, width: 400, height: 200 });
    expect(r.behaviors[0].type).toBe("x.terrain");
    expect(r.flags.x.encounterForbiddenZone).toBeTruthy();
  });

  // A fake Region with the live shape: testPoint takes the object form {x, y, elevation} and tests the pixel shape; behaviors is a collection-like.
  const fakeRegion = (data) => {
    const shape = data.shapes[0];
    const inside = ({ x, y }) => shape.type === "rectangle"
      ? x >= shape.x && x < shape.x + shape.width && y >= shape.y && y < shape.y + shape.height
      : (() => {
          const pts = []; for (let i = 0; i < shape.points.length; i += 2) pts.push([shape.points[i], shape.points[i + 1]]);
          let c = false;
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, yi] = pts[i], [xj, yj] = pts[j];
            if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
          }
          return c;
        })();
    return { id: "r1", behaviors: { contents: data.behaviors.map((b) => ({ ...b, disabled: false })) }, testPoint: (p) => inside(p) };
  };
  it("reads as forbidden through the real terrainAt inside a rectangle zone, and not outside it", () => {
    const [data] = buildForbiddenRegionData(entry([{ x: 2, y: 3, w: 4, h: 2 }]));
    const scene = { regions: { contents: [fakeRegion(data)] } };
    expect(terrainAt(scene, { x: 200, y: 250, elevation: 0 }).kinds.has("forbidden")).toBe(true);
    expect(terrainAt(scene, { x: 100, y: 250, elevation: 0 }).kinds.has("forbidden")).toBe(false);
    expect(terrainAt(scene, { x: 200, y: 400, elevation: 0 }).kinds.has("forbidden")).toBe(false);
  });
  it("reads as forbidden inside a polygon zone, and not outside it", () => {
    const [data] = buildForbiddenRegionData(entry([{ points: [[1, 1], [5, 1], [3, 4]] }]));
    const scene = { regions: { contents: [fakeRegion(data)] } };
    expect(terrainAt(scene, { x: 192, y: 130, elevation: 0 }).kinds.has("forbidden")).toBe(true);
    expect(terrainAt(scene, { x: 90, y: 230, elevation: 0 }).kinds.has("forbidden")).toBe(false);
  });
});

// #2414: a zone also makes real walls along its outline; `walls: false` opts out.
import { buildZoneWallData } from "../scripts/encounter-maps.mjs";
import { readFileSync } from "node:fs";
import Ajv from "ajv";

describe("zone walls (#2414)", () => {
  const MOD = "pf2e-dungeon-crawl";
  // Live shape of CONST (numbers), as the repo's other suites stub it (Foundry core is not bundled locally; see the report).
  const LIVE_CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_SENSE_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  const entry = (zones) => parseCatalogueWithProblems([{ id: "m", label: "Map M", file: "maps/m.webp", environments: ["forest"], forbiddenZones: zones }]);
  beforeEach(() => { globalThis.CONST = LIVE_CONST; });
  afterEach(() => { delete globalThis.CONST; });

  it("a parsed zone keeps walls, true by default", () => {
    const { maps } = entry([{ x: 1, y: 1, w: 1, h: 1 }, { x: 3, y: 1, w: 1, h: 1, walls: false }, { x: 5, y: 1, w: 1, h: 1, walls: true }]);
    expect(maps[0].forbiddenZones.map((z) => z.walls)).toEqual([true, false, true]);
  });
  it("a non-boolean walls drops only that zone, with a problem naming the map and the zone", () => {
    const { maps, problems } = entry([{ x: 1, y: 1, w: 1, h: 1 }, { x: 3, y: 1, w: 1, h: 1, walls: "no", note: "the lake" }, { x: 5, y: 1, w: 1, h: 1 }]);
    expect(maps[0].forbiddenZones.map((z) => z.x)).toEqual([1, 5]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^map m: forbidden zone 1 \(the lake\): .*walls/);
  });
  it("a rectangle gives four walls tracing its outline at 64 px", () => {
    const w = buildZoneWallData(entry([{ x: 2, y: 3, w: 4, h: 2 }]).maps[0]);
    expect(w.map((d) => d.c)).toEqual([[128, 192, 384, 192], [384, 192, 384, 320], [384, 320, 128, 320], [128, 320, 128, 192]]);
  });
  it("a triangle gives three walls, closed", () => {
    const w = buildZoneWallData(entry([{ points: [[1, 1], [5, 1], [3, 4]] }]).maps[0]);
    expect(w.map((d) => d.c)).toEqual([[64, 64, 320, 64], [320, 64, 192, 256], [192, 256, 64, 64]]);
  });
  it("every wall has the live wall shape and is flagged with its map and zone index", () => {
    const w = buildZoneWallData(entry([{ x: 0, y: 0, w: 1, h: 1 }, { points: [[1, 1], [5, 1], [3, 4]] }]).maps[0]);
    expect(w).toHaveLength(7);
    for (const d of w) {
      expect(Object.keys(d).sort()).toEqual(["c", "door", "ds", "flags", "move", "sight"]);
      expect(d.c).toHaveLength(4);
      expect(d.c.every((n) => typeof n === "number")).toBe(true);
      expect([d.move, d.sight, d.door, d.ds]).toEqual([20, 20, 0, 0]);
    }
    expect(w.slice(0, 4).every((d) => d.flags[MOD].encounterZoneWall.index === 0 && d.flags[MOD].encounterZoneWall.mapId === "m")).toBe(true);
    expect(w.slice(4).every((d) => d.flags[MOD].encounterZoneWall.index === 1)).toBe(true);
  });
  it("walls: false makes none for that zone and the others still do", () => {
    const w = buildZoneWallData(entry([{ x: 0, y: 0, w: 1, h: 1, walls: false }, { x: 3, y: 3, w: 1, h: 1 }]).maps[0]);
    expect(w).toHaveLength(4);
    expect(w.every((d) => d.flags[MOD].encounterZoneWall.index === 1)).toBe(true);
  });
  it("honours gridSize and moduleId, and reads the enums from CONST (not hard-coded)", () => {
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NORMAL: 7 }, WALL_SENSE_TYPES: { NORMAL: 8 }, WALL_DOOR_TYPES: { NONE: 9 }, WALL_DOOR_STATES: { CLOSED: 6 } };
    const [d] = buildZoneWallData(entry([{ x: 2, y: 3, w: 4, h: 2 }]).maps[0], { gridSize: 100, moduleId: "x" });
    expect(d.c).toEqual([200, 300, 600, 300]);
    expect([d.move, d.sight, d.door, d.ds]).toEqual([7, 8, 9, 6]);
    expect(d.flags.x.encounterZoneWall).toEqual({ mapId: "m", index: 0 });
  });
  it("is [] for a map without zones, a null map or an old map object", () => {
    expect(buildZoneWallData(entry(undefined).maps[0])).toEqual([]);
    expect(buildZoneWallData(null)).toEqual([]);
    expect(buildZoneWallData({ id: "old" })).toEqual([]);
  });
  it("the real schema accepts walls booleans on both zone shapes and rejects strings", () => {
    const schema = JSON.parse(readFileSync(new URL("../data/schema/encounter-maps.schema.json", import.meta.url), "utf8"));
    const real = JSON.parse(readFileSync(new URL("../data/encounter-maps.json", import.meta.url), "utf8"));
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withZones = (forbiddenZones) => ({ version: 2, maps: [{ ...real.maps[0], forbiddenZones }] });
    expect(validate(withZones([{ x: 1, y: 1, w: 1, h: 1, walls: false }, { points: [[1, 1], [5, 1], [3, 4]], walls: true }])), JSON.stringify(validate.errors)).toBe(true);
    for (const bad of [{ x: 1, y: 1, w: 1, h: 1, walls: "no" }, { points: [[1, 1], [5, 1], [3, 4]], walls: 1 }]) expect(validate(withZones([bad])), JSON.stringify(bad)).toBe(false);
  });
  it("the REAL catalogue parses through parseCatalogueWithProblems with no problems and every map builds its walls", () => {
    const real = JSON.parse(readFileSync(new URL("../data/encounter-maps.json", import.meta.url), "utf8"));
    const r = parseCatalogueWithProblems(real.maps);
    expect(r.problems).toEqual([]);
    expect(r.maps).toHaveLength(real.maps.length);
    for (const m of r.maps) for (const d of buildZoneWallData(m)) expect(d.c.every((n) => n >= 0 && n <= 1920)).toBe(true);
  });
});
