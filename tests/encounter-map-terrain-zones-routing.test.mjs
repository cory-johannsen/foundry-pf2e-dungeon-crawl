import { describe, it, expect } from "vitest";
import { parseCatalogueWithProblems, buildTerrainZoneRegionData } from "../scripts/encounter-maps.mjs";
import { terrainAt } from "../scripts/terrain.mjs";
import { submergedAt } from "../scripts/submerged-regions.mjs";

// #2740: an authored terrain zone reaches terrainAt / submergedAt in the live Region shape (behaviors a collection, disabled false,
// testPoint over the pixel shape), so the zone the author wrote is the terrain the rules read.
const G = 64;
function regionFrom(data, i, { difficultAsValue = false } = {}) {
  const s = data.shapes[0];
  const behaviors = data.behaviors.map((b) => {
    const d = b.system?.terrain?.difficult;
    return { ...b, disabled: false, ...(difficultAsValue && d != null ? { system: { terrain: { difficult: { value: d } } } } : {}) };
  });
  return { id: `z${i}`, behaviors: { contents: behaviors }, getFlag: () => undefined, testPoint: ({ x, y }) => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height };
}
const scene = (zones, opts) => {
  const { maps, problems } = parseCatalogueWithProblems([{ id: "m", label: "M", file: "m.webp", environments: ["forest"], terrainZones: zones }]);
  expect(problems).toEqual([]);
  return { regions: { contents: buildTerrainZoneRegionData(maps[0], { gridSize: G }).map((d, i) => regionFrom(d, i, opts)) } };
};
const at = (gx, gy) => ({ x: gx * G + G / 2, y: gy * G + G / 2 });
const rect = (kind, extra = {}, x = 2) => ({ kind, x, y: 2, w: 3, h: 3, ...extra });

describe("terrain zones through terrainAt", () => {
  it("difficult 1, greater-difficult 2, outside 0", () => {
    const s = scene([rect("difficult"), rect("greater-difficult", {}, 10)]);
    expect(terrainAt(s, at(3, 3)).difficulty).toBe(1);
    expect(terrainAt(s, at(11, 3)).difficulty).toBe(2);
    expect(terrainAt(s, at(20, 12)).difficulty).toBe(0);
  });
  it("deep water is water and submerged; shallow is water, not submerged", () => {
    const s = scene([rect("water", { depth: "deep" }), rect("water", { depth: "shallow" }, 10)]);
    const deep = terrainAt(s, at(3, 3));
    expect([...deep.kinds]).toContain("water");
    expect(deep.zones[0].submerged).toBe(true);
    expect(submergedAt(s, at(3, 3))).toBe(true);
    const shallow = terrainAt(s, at(11, 3));
    expect([...shallow.kinds]).toContain("water");
    expect(shallow.zones[0].submerged).toBe(false);
    expect(submergedAt(s, at(11, 3))).toBe(false);
  });
  it("difficult overlapping water keeps both: difficulty 1 and water", () => {
    const s = scene([rect("difficult"), rect("water", { depth: "shallow" })]);
    const t = terrainAt(s, at(3, 3));
    expect(t.difficulty).toBe(1);
    expect([...t.kinds]).toContain("water");
  });
  it("the live variant with system.terrain.difficult as { value } still reads the same", () => {
    const s = scene([rect("difficult"), rect("greater-difficult", {}, 10)], { difficultAsValue: true });
    expect(terrainAt(s, at(3, 3)).difficulty).toBe(1);
    expect(terrainAt(s, at(11, 3)).difficulty).toBe(2);
  });
});
