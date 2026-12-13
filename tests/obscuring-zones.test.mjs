import { describe, it, expect, vi } from "vitest";
import { obscuringCloudsAt, concealingZonesAt } from "../scripts/obscuring-zones.mjs";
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

// #1965: concealing zones (Sanguine Rain), no terrain test.
describe("concealingZonesAt (#1965)", () => {
  const rain = (id, cx, cy, r, extra = {}) => ({
    id, behaviors: [], testPoint: circle(cx, cy, r),
    flags: { [FLAGS]: { zone: { concealsWithin: true } } },
    getFlag: (ns, key) => ({ [FLAGS]: { zone: { concealsWithin: true } } })[ns]?.[key],
    ...extra,
  });
  it("a Region flagged concealsWithin containing the point is returned, with no water needed", () => {
    expect(concealingZonesAt(sceneOf(rain("r1", 0, 0, 100)), P(10, 10))).toEqual([{ regionId: "r1" }]);
  });
  it("a Region without the flag, or one not containing the point, is not returned", () => {
    const plain = { id: "p", behaviors: [], testPoint: () => true, flags: { [FLAGS]: { zone: { obscuring: { blocksSight: false } } } }, getFlag: () => ({ obscuring: {} }) };
    expect(concealingZonesAt(sceneOf(plain, rain("r1", 0, 0, 100)), P(500, 0))).toEqual([]);
    expect(concealingZonesAt(sceneOf(plain), P(0, 0))).toEqual([]);
  });
  it("concealsWithin must be exactly true", () => {
    const odd = rain("o", 0, 0, 100, { flags: { [FLAGS]: { zone: { concealsWithin: "yes" } } }, getFlag: () => ({ concealsWithin: "yes" }) });
    expect(concealingZonesAt(sceneOf(odd), P(0, 0))).toEqual([]);
  });
  it("reads the flag through getFlag alone and through flags alone", () => {
    const viaGet = rain("g", 0, 0, 100, { flags: {} });
    const viaFlags = rain("f", 0, 0, 100, { getFlag: undefined });
    expect(concealingZonesAt(sceneOf(viaGet, viaFlags), P(0, 0))).toEqual([{ regionId: "g" }, { regionId: "f" }]);
  });
  it("accepts a plain array and an EmbeddedCollection-shaped scene.regions (.contents)", () => {
    const r = rain("r1", 0, 0, 100);
    expect(concealingZonesAt({ regions: [r] }, P(0, 0))).toEqual([{ regionId: "r1" }]);
    expect(concealingZonesAt({ regions: { contents: [r], size: 1 } }, P(0, 0))).toEqual([{ regionId: "r1" }]);
  });
  it("skips a Region whose testPoint throws and never throws on an unreadable scene", () => {
    const broken = rain("b", 0, 0, 100, { testPoint: () => { throw new Error("boom"); } });
    expect(concealingZonesAt(sceneOf(broken, rain("ok", 0, 0, 100)), P(0, 0))).toEqual([{ regionId: "ok" }]);
    expect(concealingZonesAt(null, P(0, 0))).toEqual([]);
    expect(concealingZonesAt({ get regions() { throw new Error("x"); } }, P(0, 0))).toEqual([]);
  });
});
