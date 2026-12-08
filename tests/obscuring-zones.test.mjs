import { describe, it, expect, vi } from "vitest";
import { obscuringCloudsAt } from "../scripts/obscuring-zones.mjs";
import { TERRAIN_BEHAVIOR_TYPE } from "../scripts/terrain.mjs";

// #1774: which Ink Cloud Regions cover a point (water only).
const FLAGS = "pf2e-dungeon-crawl";
const circle = (cx, cy, r) => ({ x, y }) => Math.hypot(x - cx, y - cy) <= r;
const cloud = (id, cx, cy, r, blocksSight = false, extra = {}) => ({
  id, behaviors: [], testPoint: circle(cx, cy, r),
  flags: { [FLAGS]: { zone: { obscuring: { blocksSight } } } },
  getFlag: (ns, key) => ({ [FLAGS]: { zone: { obscuring: { blocksSight } } } })[ns]?.[key],
  ...extra,
});
const water = { id: "w", behaviors: [{ type: TERRAIN_BEHAVIOR_TYPE, system: { kind: "water" } }], testPoint: () => true, flags: {} };
const lava = { id: "l", behaviors: [{ type: TERRAIN_BEHAVIOR_TYPE, system: { kind: "lava" } }], testPoint: () => true, flags: {} };
const sceneOf = (...regions) => ({ regions });
const P = (x, y) => ({ x, y, elevation: 0 });

describe("obscuringCloudsAt", () => {
  it("a point inside a flagged circle on water returns the cloud", () => {
    expect(obscuringCloudsAt(sceneOf(water, cloud("c1", 0, 0, 100, true)), P(10, 10))).toEqual([{ regionId: "c1", blocksSight: true }]);
  });
  it("inside the circle but on land (terrain without water, or no terrain) returns []", () => {
    expect(obscuringCloudsAt(sceneOf(lava, cloud("c1", 0, 0, 100)), P(10, 10))).toEqual([]);
    expect(obscuringCloudsAt(sceneOf(cloud("c1", 0, 0, 100)), P(10, 10))).toEqual([]);
  });
  it("outside the circle returns []", () => {
    expect(obscuringCloudsAt(sceneOf(water, cloud("c1", 0, 0, 100)), P(500, 0))).toEqual([]);
  });
  it("two overlapping clouds return both", () => {
    const out = obscuringCloudsAt(sceneOf(water, cloud("c1", 0, 0, 100), cloud("c2", 50, 0, 100, true)), P(20, 0));
    expect(out).toEqual([{ regionId: "c1", blocksSight: false }, { regionId: "c2", blocksSight: true }]);
  });
  it("skips a Region without the flag and one whose testPoint throws", () => {
    const plain = { id: "p", behaviors: [], testPoint: () => true, flags: {}, getFlag: () => undefined };
    const broken = cloud("b", 0, 0, 100, false, { testPoint: () => { throw new Error("boom"); } });
    expect(obscuringCloudsAt(sceneOf(water, plain, broken, cloud("ok", 0, 0, 100)), P(0, 0))).toEqual([{ regionId: "ok", blocksSight: false }]);
  });
  it("uses an injected terrainAt, and never throws on an unreadable scene or terrain", () => {
    const only = vi.fn(() => ({ kinds: new Set(["water"]) }));
    expect(obscuringCloudsAt(sceneOf(cloud("c1", 0, 0, 100)), P(0, 0), { terrainAt: only })).toHaveLength(1);
    expect(only).toHaveBeenCalledWith(expect.anything(), P(0, 0));
    expect(obscuringCloudsAt(null, P(0, 0))).toEqual([]);
    expect(obscuringCloudsAt(sceneOf(cloud("c1", 0, 0, 100)), P(0, 0), { terrainAt: () => { throw new Error("x"); } })).toEqual([]);
    expect(obscuringCloudsAt({ get regions() { throw new Error("x"); } }, P(0, 0))).toEqual([]);
  });
});
