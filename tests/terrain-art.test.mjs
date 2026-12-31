// #4373: the terrain art leaf. Fixtures are the data the real builders return (Region creation data in pixels) plus a live-document
// shaped Region (Collection of behaviours, Color object, no texture field).
import { describe, it, expect, vi } from "vitest";
import {
  ART_KEYS, FALLBACK_ONLY, NO_ART, ART_EDGE_COLORS, TILE_SIZES, FALLBACK_FILL_ALPHA,
  terrainArtKey, buildTerrainArtDrawingData, createArtResolver,
} from "../scripts/terrain-art.mjs";
import { buildRoomTerrainRegionData, STYLE } from "../scripts/room-terrain-regions.mjs";
import { buildTerrainZoneRegionData, buildForbiddenRegionData, TERRAIN_ZONE_STYLE } from "../scripts/encounter-maps.mjs";
import { buildZoneRegionData } from "../scripts/prose-zones.mjs";

const T = "pf2e-dungeon-crawl.terrain";
const room = (zones) => buildRoomTerrainRegionData({ zones }, { roomId: "r1", gridSize: 100 });
const one = (zone) => room([zone])[0];
const rect = (x, y, w, h, extra = {}) => ({ type: "rectangle", x, y, width: w, height: h, rotation: 0, hole: false, ...extra });
const region = (kind, over = {}) => ({ name: "n", color: "#112233", visibility: 2, shapes: [rect(0, 0, 100, 100)], behaviors: [{ type: T, system: { kind } }], ...over });

describe("terrainArtKey", () => {
  it.each([
    [{ kind: "rubble", cells: [[0, 0]] }, "rubble"],
    [{ kind: "water", depth: "shallow", cells: [[0, 0]] }, "water-shallow"],
    [{ kind: "water", depth: "deep", cells: [[0, 0]] }, "water-deep"],
    [{ kind: "chasm", cells: [[0, 0]] }, "chasm"],
    [{ kind: "stone", cells: [[0, 0]] }, "stone"],
    [{ kind: "climbable", cells: [[0, 0]] }, "climbable"],
    [{ kind: "ceiling", cells: [[0, 0]] }, "low-ceiling"],
  ])("a generated room zone %j maps to %s", (zone, key) => {
    expect(terrainArtKey(one(zone))).toBe(key);
  });
  it("maps the encounter terrain zones: difficult, greater difficult, shallow and deep water", () => {
    const map = { id: "m", label: "L", terrainZones: [
      { kind: "rect", zoneKind: "difficult", x: 0, y: 0, w: 2, h: 2 },
      { kind: "rect", zoneKind: "greater-difficult", x: 0, y: 0, w: 2, h: 2 },
      { kind: "rect", zoneKind: "water", depth: "deep", x: 0, y: 0, w: 2, h: 2 },
      { kind: "rect", zoneKind: "water", x: 0, y: 0, w: 2, h: 2 },
    ] };
    expect(buildTerrainZoneRegionData(map).map(terrainArtKey)).toEqual(["difficult", "greater-difficult", "water-deep", "water-shallow"]);
  });
  it("maps a prose zone: uneven; an obscuring cloud and a trigger rune have no art", () => {
    const base = { name: "z", shape: "circle", distanceFeet: 10, center: { x: 100, y: 100 }, itemKey: "k" };
    expect(terrainArtKey(buildZoneRegionData({ ...base, terrain: { kind: "uneven" } }))).toBe("uneven");
    expect(terrainArtKey(buildZoneRegionData({ ...base, terrain: { kind: "rubble" } }))).toBe("rubble");
    expect(terrainArtKey(buildZoneRegionData({ ...base, obscure: { blocksSight: false } }))).toBeNull();
    expect(terrainArtKey(buildZoneRegionData({ ...base, behavior: "trigger", rune: {} }))).toBeNull();
  });
  it("forbidden and unknown kinds have no art; lava and forest stay as they are (fallback only)", () => {
    const forbidden = buildForbiddenRegionData({ id: "m", forbiddenZones: [{ kind: "rect", x: 0, y: 0, w: 1, h: 1 }] })[0];
    expect(terrainArtKey(forbidden)).toBeNull();
    expect(terrainArtKey(region("mystery"))).toBeNull();
    expect(terrainArtKey(region("lava"))).toBe("lava");
    expect(terrainArtKey(region("forest"))).toBe("forest");
    expect(terrainArtKey({ behaviors: [] })).toBeNull();
    expect(terrainArtKey(null)).toBeNull();
  });
  it("reads a live Region document: behaviours as a Collection with .contents, disabled behaviour ignored", () => {
    const doc = { behaviors: { contents: [{ type: T, disabled: true, system: { kind: "chasm" } }, { type: T, system: { kind: "stone" } }] } };
    expect(terrainArtKey(doc)).toBe("stone");
  });
});

describe("buildTerrainArtDrawingData", () => {
  const tile = { path: "modules/pf2e-dungeon-crawl/assets/terrain/rubble-100.webp" };
  it("a rectangle becomes a rectangle Drawing with the art as a pattern fill and the module flag", () => {
    const [d] = buildTerrainArtDrawingData(region("rubble", { shapes: [rect(200, 300, 400, 100)] }), { regionId: "R1", art: tile });
    expect(d).toMatchObject({ x: 200, y: 300, shape: { type: "r", width: 400, height: 100 }, fillType: 2, texture: tile.path, fillAlpha: 1, strokeColor: "#112233", locked: true, hidden: false });
    expect(d.flags["pf2e-dungeon-crawl"].terrainArt).toEqual({ regionId: "R1", key: "rubble", shapeIndex: 0 });
  });
  it("without art it is a solid fill in the Region colour at the fallback alpha, no stroke", () => {
    const [d] = buildTerrainArtDrawingData(region("rubble"), { regionId: "R1", art: null });
    expect(d).toMatchObject({ fillType: 1, fillColor: "#112233", fillAlpha: FALLBACK_FILL_ALPHA, strokeWidth: 0, locked: true });
    expect(d.texture).toBeUndefined();
  });
  it("a polygon becomes a closed polygon Drawing with points relative to its bounding box", () => {
    const poly = { type: "polygon", points: [100, 100, 300, 100, 200, 250], hole: false };
    const [d] = buildTerrainArtDrawingData(region("chasm", { shapes: [poly] }), { regionId: "R", art: null });
    expect(d).toMatchObject({ x: 100, y: 100, shape: { type: "p", width: 200, height: 150, points: [0, 0, 200, 0, 100, 150, 0, 0] } });
  });
  it("a circle becomes a 32-point polygon (closed: 33 points)", () => {
    const [d] = buildTerrainArtDrawingData(region("rubble", { shapes: [{ type: "circle", x: 500, y: 500, radius: 100, hole: false }] }), { regionId: "R" });
    expect(d.shape.type).toBe("p");
    expect(d.shape.points).toHaveLength((32 + 1) * 2);
    expect(d.x).toBeCloseTo(400);
    expect(d.shape.width).toBeCloseTo(200, 0);
  });
  it("a rotated rectangle becomes a polygon", () => {
    const [d] = buildTerrainArtDrawingData(region("rubble", { shapes: [rect(0, 0, 100, 100, { rotation: 45 })] }), { regionId: "R" });
    expect(d.shape.type).toBe("p");
  });
  it("a Region with several rectangles gets one Drawing per shape, indexed; a hole shape gets none", () => {
    const shapes = [rect(0, 0, 100, 100), rect(100, 0, 100, 100, { hole: true }), rect(0, 100, 200, 100)];
    const out = buildTerrainArtDrawingData(region("stone", { shapes }), { regionId: "R" });
    expect(out.map((d) => d.flags["pf2e-dungeon-crawl"].terrainArt.shapeIndex)).toEqual([0, 2]);
  });
  it("a hidden Region and a GM-only Region (visibility 1) get no Drawings; neither does a Region with no art key", () => {
    expect(buildTerrainArtDrawingData(region("rubble", { hidden: true }), { regionId: "R" })).toEqual([]);
    expect(buildTerrainArtDrawingData(region("rubble", { visibility: 1 }), { regionId: "R" })).toEqual([]);
    expect(buildTerrainArtDrawingData(region("forbidden"), { regionId: "R" })).toEqual([]);
  });
  it("reads a live Region document colour (a Color object) as css", () => {
    const doc = region("rubble", { color: { css: "#abcdef" } });
    expect(buildTerrainArtDrawingData(doc, { regionId: "R" })[0].fillColor).toBe("#abcdef");
    class Color extends Number { toString() { return "#123456"; } }
    expect(buildTerrainArtDrawingData(region("rubble", { color: new Color(0x123456) }), { regionId: "R" })[0].fillColor).toBe("#123456");
  });
});

describe("createArtResolver", () => {
  const manifest = { version: 1, tiles: { rubble: { 64: "assets/terrain/rubble-64.webp", 100: "assets/terrain/rubble-100.webp" } } };
  it("an empty manifest gives null with one log per key, however often it is asked", async () => {
    const log = vi.fn();
    const r = createArtResolver({ manifest: { version: 1, tiles: {} }, gridSize: 100, loadTexture: vi.fn(), log });
    expect(await r("rubble")).toBeNull();
    expect(await r("rubble")).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toMatchObject({ key: "rubble" });
  });
  it("a present tile that loads gives its module path; the exact grid size wins, else the nearest", async () => {
    const loadTexture = vi.fn(async () => {});
    const r = createArtResolver({ manifest, gridSize: 64, loadTexture });
    expect(await r("rubble")).toEqual({ path: "modules/pf2e-dungeon-crawl/assets/terrain/rubble-64.webp" });
    const r2 = createArtResolver({ manifest, gridSize: 90, loadTexture });
    expect(await r2("rubble")).toEqual({ path: "modules/pf2e-dungeon-crawl/assets/terrain/rubble-100.webp" });
    const only64 = { version: 1, tiles: { rubble: { 64: "assets/terrain/rubble-64.webp" } } };
    expect(await createArtResolver({ manifest: only64, gridSize: 100, loadTexture })("rubble")).toEqual({ path: "modules/pf2e-dungeon-crawl/assets/terrain/rubble-64.webp" });
  });
  it("a tile whose loadTexture rejects gives null with one log naming the key and path; the key is memoised", async () => {
    const log = vi.fn();
    const loadTexture = vi.fn(async () => { throw new Error("404"); });
    const r = createArtResolver({ manifest, gridSize: 100, loadTexture, log });
    expect(await r("rubble")).toBeNull();
    expect(await r("rubble")).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toMatchObject({ key: "rubble", path: "modules/pf2e-dungeon-crawl/assets/terrain/rubble-100.webp" });
    expect(loadTexture).toHaveBeenCalledTimes(1);
  });
  it("a missing or absent manifest is the solid fallback, never a throw", async () => {
    const r = createArtResolver({ manifest: null, gridSize: 100, loadTexture: vi.fn(), log: vi.fn() });
    expect(await r("chasm")).toBeNull();
  });
});

describe("the sweep (#4373 Task 6): every kind the builders can emit has an art, fallback or no-art decision", () => {
  const known = new Set([...ART_KEYS, ...FALLBACK_ONLY]);
  it("room terrain: every STYLE kind maps to an art key (ceiling to low-ceiling, water both depths)", () => {
    for (const kind of Object.keys(STYLE)) {
      const zone = { kind, cells: [[0, 0]], ...(kind === "water" ? { depth: "deep" } : {}) };
      expect(known.has(terrainArtKey(one(zone))), kind).toBe(true);
    }
  });
  it("encounter terrain zones: every zone style maps to an art key", () => {
    for (const zoneKind of Object.keys(TERRAIN_ZONE_STYLE)) {
      const r = buildTerrainZoneRegionData({ id: "m", terrainZones: [{ kind: "rect", zoneKind, x: 0, y: 0, w: 1, h: 1 }] })[0];
      expect(known.has(terrainArtKey(r)), zoneKind).toBe(true);
    }
  });
  it("forbidden is a NO_ART kind and stays without a Drawing", () => {
    expect(NO_ART).toEqual(["forbidden"]);
    expect(ART_KEYS.includes("forbidden")).toBe(false);
  });
  it("ART_EDGE_COLORS equals the source colour tables for its kinds, and has one colour per art key", () => {
    expect(Object.keys(ART_EDGE_COLORS).sort()).toEqual([...ART_KEYS].sort());
    expect(ART_EDGE_COLORS.rubble).toBe(STYLE.rubble.color);
    expect(ART_EDGE_COLORS["water-shallow"]).toBe(STYLE.water.color);
    expect(ART_EDGE_COLORS["water-deep"]).toBe(STYLE.water.color);
    expect(ART_EDGE_COLORS.chasm).toBe(STYLE.chasm.color);
    expect(ART_EDGE_COLORS.stone).toBe(STYLE.stone.color);
    expect(ART_EDGE_COLORS.climbable).toBe(STYLE.climbable.color);
    expect(ART_EDGE_COLORS["low-ceiling"]).toBe(STYLE.ceiling.color);
    expect(ART_EDGE_COLORS.difficult).toBe(TERRAIN_ZONE_STYLE.difficult.color);
    expect(ART_EDGE_COLORS["greater-difficult"]).toBe(TERRAIN_ZONE_STYLE["greater-difficult"].color);
  });
  it("the fallback fill alpha is the plan's 0.4", () => {
    expect(FALLBACK_FILL_ALPHA).toBe(0.4);
  });
  it("tile sizes are the two grid sizes the module builds", () => {
    expect(TILE_SIZES).toEqual([64, 100]);
  });
});
