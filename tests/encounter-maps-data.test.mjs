import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import Ajv from "ajv";
import { ENVIRONMENTS } from "../scripts/environments.mjs";
import { parseCatalogue, parseCatalogueWithProblems, buildZoneWallData, environmentsWithMaps } from "../scripts/encounter-maps.mjs";
import { loadEncounterMaps } from "../scripts/data-loader.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));

describe("data/encounter-maps.json", () => {
  const schema = load("data/schema/encounter-maps.schema.json");
  const json = load("data/encounter-maps.json");

  it("validates against its schema", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    validate(json);
    expect((validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`)).toEqual([]);
  });
  it("has unique ids and every file exists", () => {
    const ids = json.maps.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of json.maps) {
      expect(m.file).toBe(`assets/encounter-maps/${m.id}.webp`);
      expect(existsSync(new URL(`../${m.file}`, import.meta.url)), m.file).toBe(true);
    }
  });
  it("#1928: is data version 2", () => {
    expect(json.version).toBe(2);
  });
  it("#2414: batch 1 maps ship at least one forbidden zone", () => {
    for (const id of ["alpine-meadow-tarn", "summit-plateau", "desert-basin"]) {
      expect(json.maps.find((m) => m.id === id).forbiddenZones?.length ?? 0, id).toBeGreaterThan(0);
    }
  });
  it("#1928: the schema accepts good zones and rejects a malformed one", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withZones = (forbiddenZones) => ({ version: 2, maps: [{ ...json.maps[0], forbiddenZones }] });
    expect(validate(withZones([{ x: 2, y: 3, w: 4, h: 2, note: "pillar" }, { points: [[1, 1], [5, 1], [3, 4]] }])), JSON.stringify(validate.errors)).toBe(true);
    for (const bad of [{ x: 1, y: 1, w: 0, h: 2 }, { x: -1, y: 1, w: 2, h: 2 }, { points: [[1, 1], [2, 2]] }, { points: [[1, 1], [2, 2], [3]] }, { x: 1, y: 1, w: 2, h: 2, extra: 1 }, { x: 1, y: 1, w: 2, h: 2, points: [[1, 1], [2, 2], [3, 3]] }, {}]) {
      expect(validate(withZones([bad])), JSON.stringify(bad)).toBe(false);
    }
  });
  it("#2414: the schema accepts walls booleans and rejects other values", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withZones = (forbiddenZones) => ({ version: 2, maps: [{ ...json.maps[0], forbiddenZones }] });
    expect(validate(withZones([{ x: 1, y: 1, w: 1, h: 1, walls: false }, { points: [[1, 1], [5, 1], [3, 4]], walls: true }])), JSON.stringify(validate.errors)).toBe(true);
    for (const bad of [{ x: 1, y: 1, w: 1, h: 1, walls: "no" }, { points: [[1, 1], [5, 1], [3, 4]], walls: 0 }]) expect(validate(withZones([bad])), JSON.stringify(bad)).toBe(false);
  });
  it("#2414: the real catalogue loads through parseCatalogueWithProblems with no problems", () => {
    const r = parseCatalogueWithProblems(json.maps);
    expect(r.problems).toEqual([]);
    expect(r.maps).toHaveLength(json.maps.length);
  });
  it("only uses known environments", () => {
    for (const m of json.maps) for (const e of m.environments) expect(ENVIRONMENTS, m.id).toContain(e);
  });
  it("parses without loss and covers every Environment", () => {
    const cat = parseCatalogue(json.maps);
    expect(cat).toHaveLength(json.maps.length);
    expect(environmentsWithMaps(cat)).toEqual(ENVIRONMENTS);
  });
});

describe("loadEncounterMaps", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("returns the parsed catalogue", async () => {
    const json = load("data/encounter-maps.json");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => json })));
    expect(await loadEncounterMaps()).toHaveLength(json.maps.length);
  });
  it("#1928: a bad zone is dropped with one warning, the map still loads", async () => {
    const json = load("data/encounter-maps.json");
    const maps = [{ ...json.maps[0], forbiddenZones: [{ x: 1, y: 1, w: 2, h: 2 }, { x: 99, y: 1, w: 2, h: 2 }] }];
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ version: 2, maps }) })));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await loadEncounterMaps();
    expect(out).toHaveLength(1);
    expect(out[0].forbiddenZones).toEqual([{ kind: "rect", x: 1, y: 1, w: 2, h: 2, walls: true }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/pf2e-dungeon-crawl \| #1928: map .*forbidden zone 1/);
    warn.mockRestore();
  });
  it("returns [] on failure without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await loadEncounterMaps()).toEqual([]);
  });
});

// #2414 batch 1b: crystal-cavern-stream. The cave's outer outline and the void outside it are walls, with an opening
// (a gap between separate wall polygons) at every side tunnel, dark arch and the south door.
describe("#2414 batch 1b: crystal-cavern-stream zones", () => {
  const json = load("data/encounter-maps.json");
  const raw = json.maps.find((m) => m.id === "crystal-cavern-stream");
  const { maps, problems } = parseCatalogueWithProblems(json.maps);
  const map = maps.find((m) => m.id === "crystal-cavern-stream");
  const zonePoly = (z) => (z.kind === "polygon" ? z.points : [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h]]);
  const inside = (pt, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const segsCross = (p1, p2, p3, p4) => {
    const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
    return d1 * d2 < 0 && d3 * d4 < 0;
  };
  const wallZones = () => map.forbiddenZones.filter((z) => z.walls !== false);
  // Each exit: [name, room-side point, scene-edge point]; the segment between them runs through the opening.
  const EXITS = [
    ["north-west dark arch", [4.2, 3.0], [4.2, 0.1]],
    ["north middle dark arch", [13.2, 3.0], [13.2, 0.1]],
    ["north-east stream arch", [20.5, 3.0], [20.5, 0.1]],
    ["north-east dark arch", [27.0, 3.0], [27.0, 0.1]],
    ["west tunnel", [1.4, 7.2], [0.1, 7.2]],
    ["east tunnel", [28.4, 7.7], [29.9, 7.7]],
    ["south door, left side", [13.6, 12.6], [13.6, 15.9]],
    ["south door, middle", [14.0, 12.6], [14.0, 15.9]],
    ["south door, east", [16.4, 12.6], [16.4, 15.9]],
  ];

  it("ships zones that load with no problems", () => {
    expect(problems).toEqual([]);
    expect(raw.forbiddenZones?.length ?? 0).toBeGreaterThan(0);
    expect(map.forbiddenZones).toHaveLength(raw.forbiddenZones.length);
  });
  it("has no chasm zone below the south rim (the south opening is a door)", () => {
    expect(map.forbiddenZones.filter((z) => /chasm/i.test(z.note ?? ""))).toEqual([]);
    expect(map.forbiddenZones.filter((z) => z.walls === false)).toEqual([]);
  });
  it("walls the void outside the outline: every corner of the scene is inside a wall zone", () => {
    for (const pt of [[0.2, 0.2], [29.8, 0.2], [0.2, 15.8], [29.8, 15.8], [0.2, 3], [29.8, 12]]) {
      expect(wallZones().some((z) => inside(pt, zonePoly(z))), JSON.stringify(pt)).toBe(true);
    }
  });
  it("keeps every exit open: no wall zone holds an exit point and no wall segment crosses it", () => {
    const walls = buildZoneWallData(map).map((w) => [[w.c[0] / 64, w.c[1] / 64], [w.c[2] / 64, w.c[3] / 64]]);
    for (const [name, a, b] of EXITS) {
      for (const pt of [a, b]) expect(wallZones().some((z) => inside(pt, zonePoly(z))), `${name} ${pt}`).toBe(false);
      expect(walls.filter(([p, q]) => segsCross(a, b, p, q)), name).toEqual([]);
    }
  });
  it("walls the dark area south of the stalagmite cluster: only the lit floor right of it is the south door", () => {
    const walls = buildZoneWallData(map).map((w) => [[w.c[0] / 64, w.c[1] / 64], [w.c[2] / 64, w.c[3] / 64]]);
    for (const pt of [[8.0, 14.8], [9.0, 14.5], [10.0, 15.0], [11.0, 14.0], [11.5, 15.5], [12.0, 15.8]]) {
      expect(wallZones().some((z) => inside(pt, zonePoly(z))), `dark area ${pt}`).toBe(true);
    }
    for (const x of [8.5, 9.5, 10.3, 11.7]) {
      const a = [x, 12.4], b = [x, 15.9];
      expect(walls.filter(([p, q]) => segsCross(a, b, p, q)).length, `room to edge at x ${x}`).toBeGreaterThan(0);
    }
  });
  it("every outline wall zone names its area", () => {
    for (const z of map.forbiddenZones) expect(typeof z.note === "string" && z.note.length > 0, JSON.stringify(z).slice(0, 40)).toBe(true);
  });
});

// #2414 batch 2: druid-stone-clearing, wine-cellar, reef-shipwreck, autumn-ruined-cabin.
import { buildZoneWallData as buildB2Walls } from "../scripts/encounter-maps.mjs";

describe("#2414 batch 2: the four maps ship at least one forbidden zone", () => {
  const json = load("data/encounter-maps.json");
  const { maps, problems } = parseCatalogueWithProblems(json.maps);
  it("every batch-2 map has zones that load with no problems and a note each", () => {
    expect(problems).toEqual([]);
    for (const id of ["druid-stone-clearing", "wine-cellar", "reef-shipwreck", "autumn-ruined-cabin"]) {
      const raw = json.maps.find((m) => m.id === id);
      const map = maps.find((m) => m.id === id);
      expect(raw.forbiddenZones?.length ?? 0, id).toBeGreaterThan(0);
      expect(map.forbiddenZones, id).toHaveLength(raw.forbiddenZones.length);
      for (const z of map.forbiddenZones) expect(typeof z.note === "string" && z.note.length > 0, `${id} zone note`).toBe(true);
    }
  });
});

describe("#2414 batch 2: wine-cellar outline and stair exit", () => {
  const json = load("data/encounter-maps.json");
  const { maps } = parseCatalogueWithProblems(json.maps);
  const map = maps.find((m) => m.id === "wine-cellar");
  const zonePoly = (z) => (z.kind === "polygon" ? z.points : [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h]]);
  const inside = (pt, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const segsCross = (p1, p2, p3, p4) => {
    const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
    return d1 * d2 < 0 && d3 * d4 < 0;
  };
  const wallZones = () => map.forbiddenZones.filter((z) => z.walls !== false);
  // The stair up (x 10.1 to 17.3 along the north wall) is the cellar's one exit: [name, room-side point, scene-edge point].
  const EXITS = [
    ["stair, west landing", [11.0, 1.4], [11.0, 0.1]],
    ["stair, middle", [13.5, 1.4], [13.5, 0.1]],
    ["stair, east end", [16.2, 1.4], [16.2, 0.1]],
  ];
  it("walls the cellar's stone outline on all four sides", () => {
    for (const pt of [[0.4, 8], [29.6, 8], [15, 15.6], [5, 0.4], [24, 0.4], [0.4, 0.4], [29.6, 15.6]]) {
      expect(wallZones().some((z) => inside(pt, zonePoly(z))), JSON.stringify(pt)).toBe(true);
    }
  });
  it("keeps every exit open: no wall zone holds an exit probe point and no wall segment from buildZoneWallData crosses it", () => {
    const walls = buildB2Walls(map).map((w) => [[w.c[0] / 64, w.c[1] / 64], [w.c[2] / 64, w.c[3] / 64]]);
    for (const [name, a, b] of EXITS) {
      for (const pt of [a, b]) expect(wallZones().some((z) => inside(pt, zonePoly(z))), `${name} ${pt}`).toBe(false);
      expect(walls.filter(([p, q]) => segsCross(a, b, p, q)), name).toEqual([]);
    }
  });
  it("leaves the floor grate open (a floor drain, not a wall opening) and zones no wall across it", () => {
    for (const pt of [[26.6, 8.0], [26.9, 8.6]]) expect(wallZones().some((z) => inside(pt, zonePoly(z))), JSON.stringify(pt)).toBe(false);
  });
});

describe("#2414 batch 2: autumn-ruined-cabin ring and open edge path", () => {
  const json = load("data/encounter-maps.json");
  const { maps } = parseCatalogueWithProblems(json.maps);
  const map = maps.find((m) => m.id === "autumn-ruined-cabin");
  const zonePoly = (z) => (z.kind === "polygon" ? z.points : [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h]]);
  const inside = (pt, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const hits = (pt) => map.forbiddenZones.some((z) => inside(pt, zonePoly(z)));
  it("walls the cabin's four walls and leaves its floor and the south-west path open", () => {
    for (const pt of [[19.2, 2.0], [23.4, 1.6], [24.6, 4.1], [20.6, 5.1]]) expect(hits(pt), `wall ${pt}`).toBe(true);
    for (const pt of [[21.6, 3.4], [22.4, 4.0]]) expect(hits(pt), `cabin floor ${pt}`).toBe(false);
    for (const pt of [[0.5, 14.5], [3.0, 13.2], [6.0, 11.6]]) expect(hits(pt), `path ${pt}`).toBe(false);
  });
});

// #2414 batch 3: swamp-stilt-village, forest-glade, flooded-temple-ruins, swamp-plank-crossing.
describe("#2414 batch 3: the four maps ship at least one forbidden zone", () => {
  const json = load("data/encounter-maps.json");
  const { maps, problems } = parseCatalogueWithProblems(json.maps);
  it("every batch-3 map has zones that load with no problems and a note each", () => {
    expect(problems).toEqual([]);
    for (const id of ["swamp-stilt-village", "forest-glade", "flooded-temple-ruins", "swamp-plank-crossing"]) {
      const raw = json.maps.find((m) => m.id === id);
      const map = maps.find((m) => m.id === id);
      expect(raw.forbiddenZones?.length ?? 0, id).toBeGreaterThan(0);
      expect(map.forbiddenZones, id).toHaveLength(raw.forbiddenZones.length);
      for (const z of map.forbiddenZones) expect(typeof z.note === "string" && z.note.length > 0, `${id} zone note`).toBe(true);
    }
  });
});

describe("#2414 batch 3: walkways, paths and floors stay open and solid props are walled", () => {
  const json = load("data/encounter-maps.json");
  const { maps } = parseCatalogueWithProblems(json.maps);
  const zonePoly = (z) => (z.kind === "polygon" ? z.points : [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h]]);
  const inside = (pt, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const segsCross = (p1, p2, p3, p4) => {
    const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
    return d1 * d2 < 0 && d3 * d4 < 0;
  };
  const MAP = (id) => maps.find((m) => m.id === id);
  const held = (map, pt) => map.forbiddenZones.filter((z) => z.walls !== false).some((z) => inside(pt, zonePoly(z)));
  // Each open run is a probe segment [name, from, to]: neither end nor any point along it is inside a wall zone, and
  // no wall segment buildZoneWallData emits crosses it.
  const expectOpen = (id, runs) => {
    const map = MAP(id);
    const walls = buildZoneWallData(map).map((w) => [[w.c[0] / 64, w.c[1] / 64], [w.c[2] / 64, w.c[3] / 64]]);
    for (const [name, a, b] of runs) {
      for (let t = 0; t <= 20; t++) {
        const pt = [a[0] + ((b[0] - a[0]) * t) / 20, a[1] + ((b[1] - a[1]) * t) / 20];
        expect(held(map, pt), `${id} ${name} ${pt.map((n) => n.toFixed(2))}`).toBe(false);
      }
      expect(walls.filter(([p, q]) => segsCross(a, b, p, q)), `${id} ${name}`).toEqual([]);
    }
  };
  const expectWalled = (id, pts) => {
    const map = MAP(id);
    for (const pt of pts) expect(held(map, pt), `${id} ${JSON.stringify(pt)}`).toBe(true);
  };

  it("swamp-stilt-village: the plank walkways off the north, west, east and south edges are open", () => {
    expectOpen("swamp-stilt-village", [
      ["north walkway", [15.0, 0.1], [15.0, 6.0]],
      ["west walkway", [0.1, 8.0], [12.2, 8.0]],
      ["east walkway", [17.8, 8.0], [28.0, 8.0]],
      ["south walkway", [17.9, 9.8], [17.9, 15.9]],
      ["north-east plank walk", [15.8, 2.9], [19.0, 3.2]],
      ["north-west house ramp", [9.9, 5.5], [10.3, 7.0]],
      ["south-west house ramp", [12.0, 9.3], [11.3, 10.3]],
      ["north-east house ramp", [19.3, 6.9], [20.8, 5.7]],
    ]);
  });
  it("swamp-stilt-village: the four stilt-house bodies are walled", () => {
    expectWalled("swamp-stilt-village", [[10.0, 2.0], [22.0, 2.6], [10.5, 13.0], [22.5, 12.0]]);
  });
  it("forest-glade: the four paths off the edges are open", () => {
    expectOpen("forest-glade", [
      ["west path", [0.1, 8.2], [7.5, 8.2]],
      ["east path", [22.5, 8.2], [29.9, 8.2]],
      ["north path", [14.7, 0.1], [14.7, 3.0]],
      ["south path", [14.7, 15.9], [14.7, 13.5]],
    ]);
  });
  it("forest-glade: the boulders and the fallen log are walled and the glade floor is open", () => {
    expectWalled("forest-glade", [[8.2, 4.8], [20.0, 3.2], [22.0, 6.4], [22.2, 9.8], [9.0, 12.0]]);
    expectOpen("forest-glade", [["glade floor", [10.0, 7.0], [20.0, 9.0]]]);
  });
  it("flooded-temple-ruins: ruin walls and fallen masonry are walled; the paving, water and the ruins' open sides are open", () => {
    expectWalled("flooded-temple-ruins", [[8.0, 3.2], [5.5, 5.0], [5.5, 10.5], [8.0, 12.0], [23.7, 11.0], [22.0, 12.0], [20.5, 3.3], [23.8, 5.0], [20.0, 7.7], [11.3, 5.8], [14.0, 10.5]]);
    expectOpen("flooded-temple-ruins", [
      ["paving", [8.5, 7.5], [11.0, 8.5]],
      ["north-west ruin, open east side", [6.5, 4.3], [12.5, 4.3]],
      ["north-west ruin, open south side", [10.0, 4.0], [10.0, 8.5]],
      ["flooded south water", [13.0, 13.0], [16.0, 14.5]],
    ]);
  });
  it("swamp-plank-crossing: every plank bridge is open and the fallen logs and boulders are walled", () => {
    expectOpen("swamp-plank-crossing", [
      ["north plank", [15.4, 2.0], [15.0, 5.5]],
      ["south plank", [15.2, 10.3], [15.1, 13.9]],
      ["west bridge", [3.6, 7.7], [6.8, 7.7]],
      ["middle-west bridge", [10.0, 8.0], [12.0, 8.0]],
      ["east bridge", [17.8, 8.0], [20.5, 8.0]],
      ["central mud", [13.0, 8.0], [17.0, 9.0]],
    ]);
    expectWalled("swamp-plank-crossing", [[5.5, 1.5], [9.0, 4.6], [13.0, 6.0], [5.5, 13.1], [28.5, 1.9], [29.2, 6.4], [0.8, 10.7]]);
  });
});

// #2414 owner ruling: the centre trunk of each tree at an edge or corner is a wall, the canopy stays open.
describe("#2414 batch 3: corner and edge tree trunk cores are walls, small, and clear of every path", () => {
  const json = load("data/encounter-maps.json");
  const { maps } = parseCatalogueWithProblems(json.maps);
  const poly = (z) => (z.kind === "polygon" ? z.points : [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h]]);
  const inside = (pt, pg) => {
    let c = false;
    for (let i = 0, j = pg.length - 1; i < pg.length; j = i++) {
      const [xi, yi] = pg[i], [xj, yj] = pg[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const sx = (p1, p2, p3, p4) => cr(p3, p4, p1) * cr(p3, p4, p2) < 0 && cr(p1, p2, p3) * cr(p1, p2, p4) < 0;
  const trunks = (id, re) => maps.find((m) => m.id === id).forbiddenZones.filter((z) => re.test(z.note));
  // [id, note pattern, how many, [[cx, cy] inside each, in order of the zones], max across in cells]
  const cases = [
    ["forest-glade", /corner tree trunk|conifer trunk|edge tree trunk/, [["NW", 1.7, 1.1], ["NE", 24.4, 2.3], ["SW", 5.0, 11.2], ["SE", 25.9, 11.0], ["NE conifer", 29.1, 1.4], ["E conifer", 29.1, 4.9], ["SE conifer", 29.1, 10.2], ["W conifer", 0.9, 4.8], ["W broadleaf", 1.5, 14.8]]],
    ["flooded-temple-ruins", /[Ss]outh-(west|east) tree trunk/, [["SW", 1.6, 14.6], ["SE", 29.2, 15.2]]],
    ["swamp-plank-crossing", /dead tree trunk/, [["NW", 0.9, 1.2], ["NE", 21.0, 1.0], ["S", 19.0, 14.9], ["SE", 29.3, 15.2], ["W interior", 7.5, 10.0], ["E interior", 22.4, 9.4]]],
  ];
  for (const [id, re, expected] of cases) {
    it(`${id}: ${expected.length} trunk-core zones exist, are walled, about 1.5 cells across at most, and hold their tree centre`, () => {
      const zs = trunks(id, re);
      expect(zs.map((z) => z.note.split(" ")[0]).length, id).toBe(expected.length);
      for (const [, cx, cy] of expected) {
        const hit = zs.filter((z) => inside([cx, cy], poly(z)));
        expect(hit, `${id} trunk at ${cx},${cy}`).toHaveLength(1);
        expect(hit[0].walls !== false, `${id} ${hit[0].note} walled`).toBe(true);
        const xs = poly(hit[0]).map((p) => p[0]), ys = poly(hit[0]).map((p) => p[1]);
        expect(Math.max(...xs) - Math.min(...xs), `${hit[0].note} width`).toBeLessThanOrEqual(1.5 + 1e-9);
        expect(Math.max(...ys) - Math.min(...ys), `${hit[0].note} height`).toBeLessThanOrEqual(1.5 + 1e-9);
      }
    });
  }
  it("forest-glade: no corner or conifer trunk touches a path's centreline or either edge", () => {
    const paths = [];
    for (const d of [-0.8, 0, 0.8]) {
      paths.push(["west path", [0, 8.2 + d], [7.5, 8.2 + d]], ["east path", [22.5, 8.2 + d], [30, 8.2 + d]]);
      paths.push(["north path", [14.7 + d, 0], [14.7 + d, 3.0]], ["south path", [14.7 + d, 16], [14.7 + d, 13.5]]);
    }
    for (const z of trunks("forest-glade", /corner tree trunk|conifer trunk|edge tree trunk/)) {
      const pg = poly(z);
      for (const [name, a, b] of paths) {
        for (let t = 0; t <= 20; t++) {
          const pt = [a[0] + ((b[0] - a[0]) * t) / 20, a[1] + ((b[1] - a[1]) * t) / 20];
          expect(inside(pt, pg), `${z.note} ${name} ${pt}`).toBe(false);
        }
        for (let i = 0; i < pg.length; i++) expect(sx(a, b, pg[i], pg[(i + 1) % pg.length]), `${z.note} edge ${name}`).toBe(false);
      }
    }
  });
  it("the plank-crossing trunks stay clear of both plank bridges' ends and the temple trunks of the paving", () => {
    for (const z of trunks("swamp-plank-crossing", /dead tree trunk/)) {
      for (const pt of [[15.4, 2.0], [15.0, 5.5], [15.2, 10.3], [15.1, 13.9], [3.6, 7.7], [6.8, 7.7], [7.5, 8.0], [8.5, 8.0], [9.5, 8.0], [10.0, 8.0], [17.8, 8.0], [20.5, 8.0], [21.5, 8.0], [22.4, 8.0], [23.5, 8.0], [14.0, 8.5], [15.0, 8.5], [16.0, 8.8]]) expect(inside(pt, poly(z)), z.note).toBe(false);
    }
    for (const z of trunks("flooded-temple-ruins", /[Ss]outh-(west|east) tree trunk/)) {
      for (const pt of [[8.5, 7.5], [11.0, 8.5], [13.0, 13.0], [16.0, 14.5]]) expect(inside(pt, poly(z)), z.note).toBe(false);
    }
  });
});
