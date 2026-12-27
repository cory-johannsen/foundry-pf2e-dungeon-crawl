// #1043: the glue that turns planned terrain into Regions: Region data shape, the registration check, the off switch, and the
// wiring from buildRoomAtGraphNode / the new-run stamp / the world setting (source pins).
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildRoomTerrainRegionData, cellsToRectangles, createRoomTerrain } from "../scripts/room-terrain-regions.mjs";
import { doorFaceCells, planRoomTerrain, NEW_RUN_TERRAIN_VERSION } from "../scripts/room-terrain.mjs";

const rect = { gx: 300, gy: 40, gw: 12, gh: 12 };
const args = (over = {}) => ({ enabled: true, seed: "s1", roomId: "room-3", kind: "combat", theme: "beast", rect, faces: ["north", "south"], gridSize: 100, ...over });
const scene = () => ({ createEmbeddedDocuments: vi.fn(async (_t, d) => d) });
const ok = { "pf2e-dungeon-crawl.terrain": class {} };
afterEach(() => vi.restoreAllMocks());

// a room id whose plan is non-empty for these arguments (seeded, so stable)
const busyRoom = () => {
  for (let i = 0; i < 200; i++) {
    const a = args({ roomId: `room-${i}` });
    if (planRoomTerrain({ ...a, doors: doorFaceCells(rect, a.faces) }).zones.length) return a;
  }
  throw new Error("no busy room");
};

describe("cellsToRectangles", () => {
  it("merges a horizontal run into one rectangle and splits at a gap, in pixels", () => {
    const r = cellsToRectangles([[3, 2], [4, 2], [6, 2], [3, 3]], 100);
    expect(r).toEqual([
      { type: "rectangle", x: 300, y: 200, width: 200, height: 100, rotation: 0, hole: false },
      { type: "rectangle", x: 600, y: 200, width: 100, height: 100, rotation: 0, hole: false },
      { type: "rectangle", x: 300, y: 300, width: 100, height: 100, rotation: 0, hole: false },
    ]);
  });
});

describe("buildRoomTerrainRegionData", () => {
  it("one Region per zone carrying the Terrain behavior, the zone kind, and the generatedTerrain flag", () => {
    const data = buildRoomTerrainRegionData({ zones: [
      { kind: "water", depth: "deep", cells: [[1, 1], [2, 1]] },
      { kind: "water", depth: "shallow", cells: [[5, 5]] },
      { kind: "chasm", cells: [[8, 8]] },
      { kind: "rubble", cells: [[9, 9]] },
    ] }, { roomId: "room-7", gridSize: 100 });
    expect(data.map((d) => d.behaviors[0].system)).toEqual([{ kind: "water", submerged: true }, { kind: "water", submerged: false }, { kind: "chasm" }, { kind: "rubble" }]);
    for (const [i, d] of data.entries()) {
      expect(d.behaviors[0].type).toBe("pf2e-dungeon-crawl.terrain");
      expect(d.flags["pf2e-dungeon-crawl"].generatedTerrain).toEqual({ roomId: "room-7", index: i });
      expect(d.shapes.length).toBeGreaterThan(0);
    }
  });
  it("an empty plan is no Regions", () => {
    expect(buildRoomTerrainRegionData({ zones: [] }, { roomId: "r" })).toEqual([]);
    expect(buildRoomTerrainRegionData(undefined, { roomId: "r" })).toEqual([]);
  });
});

describe("createRoomTerrain", () => {
  it("creates all of a room's Regions in ONE call", async () => {
    const s = scene();
    const n = await createRoomTerrain(s, { ...busyRoom(), registeredTypes: ok });
    expect(n).toBeGreaterThan(0);
    expect(s.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(s.createEmbeddedDocuments.mock.calls[0][0]).toBe("Region");
  });
  it("one call even for a room with several zones, and blocking zones keep off every named face", async () => {
    let multi = 0;
    for (let i = 0; i < 300; i++) {
      const s = scene();
      const a = { ...args({ roomId: `m${i}`, faces: ["north", "south", "east", "west"] }), registeredTypes: ok };
      await createRoomTerrain(s, a);
      if (!s.createEmbeddedDocuments.mock.calls.length) continue;
      // #3955: a chasm adds its outline walls as a second, Wall-typed call; the Regions are still ONE call
      const regionCalls = s.createEmbeddedDocuments.mock.calls.filter((c) => c[0] === "Region");
      expect(regionCalls).toHaveLength(1);
      const regions = regionCalls[0][1];
      if (regions.length >= 2) multi++;
      for (const r of regions.filter((x) => ["chasm", "stone"].includes(x.behaviors[0].system.kind))) {
        for (const sh of r.shapes) {
          expect(sh.x).toBeGreaterThan((rect.gx + 1) * 100 - 1);
          expect(sh.x + sh.width).toBeLessThan((rect.gx + rect.gw - 1) * 100 + 1);
          expect(sh.y).toBeGreaterThan((rect.gy + 1) * 100 - 1);
          expect(sh.y + sh.height).toBeLessThan((rect.gy + rect.gh - 1) * 100 + 1);
        }
      }
    }
    expect(multi).toBeGreaterThan(0);
  });
  it("does nothing when disabled", async () => {
    const s = scene();
    expect(await createRoomTerrain(s, { ...busyRoom(), enabled: false, registeredTypes: ok })).toBe(0);
    expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("skips and logs when the Terrain behavior is not registered", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = scene();
    expect(await createRoomTerrain(s, { ...busyRoom(), registeredTypes: {} })).toBe(0);
    expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(err.mock.calls[0][0]).toContain("not registered");
  });
  it("never throws when the create call fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = { createEmbeddedDocuments: vi.fn(async () => { throw new Error("boom"); }) };
    expect(await createRoomTerrain(s, { ...busyRoom(), registeredTypes: ok })).toBe(0);
    expect(err).toHaveBeenCalled();
  });
  it("a room that may host a trap and the entry room get none", async () => {
    const s = scene();
    expect(await createRoomTerrain(s, { ...busyRoom(), hasTrap: true, registeredTypes: ok })).toBe(0);
    expect(await createRoomTerrain(s, { ...busyRoom(), kind: "safe_entry", registeredTypes: ok })).toBe(0);
    expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("doorFaceCells", () => {
  it("lists the border cells of each named face once", () => {
    const cells = doorFaceCells({ gx: 0, gy: 0, gw: 4, gh: 3 }, ["north", "west", "north"]);
    expect(cells).toHaveLength(4 + 3 - 1);
    expect(doorFaceCells(rect, [])).toEqual([]);
  });
});

describe("wiring pins", () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  it("buildRoomAtGraphNode builds terrain after the light, gated on terrainVersion and the setting, with the trap roll", () => {
    const s = read("scripts/dungeon-scene.mjs");
    expect(s).toMatch(/enabled: terrainVersion >= 1 && [^\n]*"generateTerrainRegions"\) !== false/);
    expect(s).toMatch(/hasTrap: trapRollSucceeds\(seed, roomId\)/);
    expect(s.indexOf('createEmbeddedDocuments("AmbientLight"')).toBeLessThan(s.indexOf("await createRoomTerrain("));
    expect(s).toMatch(/terrainVersion: state\.terrainVersion \?\? 0/);
  });
  it("a new run is stamped terrainVersion; the setting is a visible world Boolean defaulting on", () => {
    expect(NEW_RUN_TERRAIN_VERSION).toBe(1);
    expect(read("scripts/ui/dungeon-app.mjs")).toMatch(/terrainVersion: NEW_RUN_TERRAIN_VERSION/);
    const m = read("scripts/module.mjs");
    const block = m.slice(m.indexOf('"generateTerrainRegions"'), m.indexOf('"generateTerrainRegions"') + 300);
    expect(block).toMatch(/scope: "world"/);
    expect(block).toMatch(/config: true/);
    expect(block).toMatch(/type: Boolean/);
    expect(block).toMatch(/default: true/);
    const lang = JSON.parse(read("lang/en.json"));
    expect(lang["PF2EDC.Settings.GenerateTerrainRegions.Name"]).toBeTruthy();
    expect(lang["PF2EDC.Settings.GenerateTerrainRegions.Hint"]).toBeTruthy();
  });
});
