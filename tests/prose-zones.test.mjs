import { describe, it, expect, vi } from "vitest";
import {
  createZone, removeZone, sweepExpiredZones, followSourceToken, removeZonesOfDeletedToken,
  removeZonesOfDefeatedSource, removeAllZones, findZones, removeZonesOfSource, zoneRadiusPx, buildZoneRegionData, TERRAIN_BEHAVIOR_TYPE, TRIGGER_BEHAVIOR_TYPE,
} from "../scripts/prose-zones.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function fakeScene() {
  const regions = [];
  let n = 0;
  const scene = {
    grid: { size: 100, distance: 5 },
    regions: {
      get contents() { return regions; },
      get: (id) => regions.find((r) => r.id === id),
    },
    createEmbeddedDocuments: vi.fn(async (_type, docs) => docs.map((d) => {
      const region = {
        id: `r${++n}`, ...d,
        getFlag: (ns, key) => region.flags?.[ns]?.[key],
        update: vi.fn(async (u) => Object.assign(region, u)),
      };
      regions.push(region);
      return region;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_type, ids) => {
      for (const id of ids) regions.splice(regions.findIndex((r) => r.id === id), 1);
    }),
  };
  return { scene, regions };
}

const params = {
  name: "Belly Grease", shape: "emanation", distanceFeet: 5, center: { x: 250, y: 250 }, tokenRadiusPx: 50,
  terrain: { kind: "uneven", balanceDC: 18 }, durationSeconds: 600, followsSource: false, sourceTokenId: "tk1", itemKey: "belly-grease|slurk",
};

describe("createZone / removeZone (#984)", () => {
  it("sizes an emanation from the token edge and a burst from the point", () => {
    expect(zoneRadiusPx({ shape: "emanation", distanceFeet: 5, tokenRadiusPx: 50 })).toBe(150);
    expect(zoneRadiusPx({ shape: "burst", distanceFeet: 10 })).toBe(200);
  });

  it("creates a circle Region with one Terrain behavior carrying the step's terrain params", async () => {
    const { scene, regions } = fakeScene();
    const { regionId } = await createZone(scene, params, { worldTime: 1000, behaviorRegistered: true });
    const region = regions[0];
    expect(regionId).toBe(region.id);
    expect(region.shapes).toEqual([{ type: "circle", x: 250, y: 250, radius: 150, hole: false }]);
    expect(region.behaviors).toEqual([{ type: TERRAIN_BEHAVIOR_TYPE, name: "Belly Grease", system: { kind: "uneven", balanceDC: 18 } }]);
  });

  it("resolves excludeSource to the exact source token id at creation (never baked into the table)", () => {
    const data = buildZoneRegionData({ ...params, terrain: { kind: "rubble", appliesToModes: ["fly", "swim"], excludeSource: true } });
    expect(data.behaviors[0].system).toEqual({ kind: "rubble", appliesToModes: ["fly", "swim"], excludeSourceTokenId: "tk1" });
  });

  it("records the zone flag with itemKey, sourceTokenId, createdAtWorldTime, expiresAtWorldTime, followsSource", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, { ...params, followsSource: true }, { worldTime: 1000, behaviorRegistered: true });
    expect(regions[0].flags[MODULE_ID].zone).toMatchObject({
      itemKey: "belly-grease|slurk", sourceTokenId: "tk1", createdAtWorldTime: 1000, expiresAtWorldTime: 1600, followsSource: true,
    });
  });

  it("without the Terrain behavior registered (#973 not yet shipped) the zone is still created, behavior-less, params in the flag", async () => {
    const { scene, regions } = fakeScene();
    const out = await createZone(scene, params, { worldTime: 0, behaviorRegistered: false });
    expect(out.behaviorRegistered).toBe(false);
    expect(regions[0].behaviors).toEqual([]);
    expect(regions[0].flags[MODULE_ID].zone.terrain).toEqual({ kind: "uneven", balanceDC: 18 });
  });

  it("throws when the Region can't be created (nothing is left behind)", async () => {
    const { scene } = fakeScene();
    scene.createEmbeddedDocuments = vi.fn(async () => []);
    await expect(createZone(scene, params, { behaviorRegistered: true })).rejects.toThrow();
  });

  it("removeZone deletes the region", async () => {
    const { scene, regions } = fakeScene();
    const { regionId } = await createZone(scene, params, { behaviorRegistered: true });
    expect(await removeZone(scene, regionId)).toBe(true);
    expect(regions).toHaveLength(0);
    expect(await removeZone(scene, regionId)).toBe(false);
  });
});

describe("sweepExpiredZones (#984)", () => {
  it("removes a zone whose expiresAtWorldTime has passed, reading worldTime as given", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, params, { worldTime: 1000, behaviorRegistered: true });
    expect(await sweepExpiredZones(scene, 1599)).toHaveLength(0);
    expect(await sweepExpiredZones(scene, 1600)).toHaveLength(1);
    expect(regions).toHaveLength(0);
  });

  it("leaves a zone with no expiresAtWorldTime (toggle-controlled) alone", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, { ...params, durationSeconds: null }, { worldTime: 0, behaviorRegistered: true });
    await sweepExpiredZones(scene, 999999);
    expect(regions).toHaveLength(1);
  });

  it("removeAllZones (combat end) removes every zone but leaves unrelated regions", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, params, { behaviorRegistered: true });
    regions.push({ id: "other", getFlag: () => undefined, flags: {} });
    await removeAllZones(scene);
    expect(regions.map((r) => r.id)).toEqual(["other"]);
  });
});

describe("followsSource (#984, Review Focus)", () => {
  const token = (scene, over = {}) => ({ id: "tk1", parent: scene, x: 200, y: 200, width: 1, height: 1, ...over });

  it("moves the region's shape when the source token moves", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, { ...params, followsSource: true }, { behaviorRegistered: true });
    await followSourceToken(token(scene), { x: 400, y: 600 });
    expect(regions[0].update).toHaveBeenCalledWith({ shapes: [{ type: "circle", x: 450, y: 650, radius: 150, hole: false }] });
  });

  it("does not move a zone that doesn't follow, or another token's zone, or react to a non-position change", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, params, { behaviorRegistered: true });
    await createZone(scene, { ...params, followsSource: true, sourceTokenId: "other" }, { behaviorRegistered: true });
    await followSourceToken(token(scene), { x: 400, y: 600 });
    await followSourceToken(token(scene), { hidden: true });
    expect(regions.every((r) => r.update.mock.calls.length === 0)).toBe(true);
  });

  it("removes the zone (not just stops following) when the source token is deleted", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, { ...params, followsSource: true }, { behaviorRegistered: true });
    await createZone(scene, { ...params, sourceTokenId: "other" }, { behaviorRegistered: true });
    await removeZonesOfDeletedToken(token(scene));
    expect(regions.map((r) => r.flags[MODULE_ID].zone.sourceTokenId)).toEqual(["other"]);
  });

  it("removes the zone when the source combatant is defeated, and only then", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, { ...params, followsSource: true }, { behaviorRegistered: true });
    const combatant = { tokenId: "tk1", combat: { scene } };
    await removeZonesOfDefeatedSource(combatant, { initiative: 4 });
    expect(regions).toHaveLength(1);
    await removeZonesOfDefeatedSource(combatant, { defeated: true });
    expect(regions).toHaveLength(0);
  });
});

describe("trigger zones (#1611)", () => {
  const rune = { state: "armed", holdingTokenId: null, dc: 34, sourceTokenId: "tk1", insideAtCreation: ["a"] };
  const runeParams = {
    name: "Entangling Rune", shape: "burst", distanceFeet: 10, center: { x: 500, y: 500 }, behavior: "trigger",
    rune, persistsWithoutSource: true, durationSeconds: 60, sourceTokenId: "tk1", itemKey: "entangling-rune|d1",
  };

  it("builds a circle Region with the trigger behavior (not terrain) and the rune in the zone flag", () => {
    const data = buildZoneRegionData({ ...runeParams, worldTime: 100 });
    expect(data.shapes[0]).toMatchObject({ type: "circle", x: 500, y: 500, radius: 200 });
    expect(data.behaviors.map((b) => b.type)).toEqual([TRIGGER_BEHAVIOR_TYPE]);
    const zone = data.flags[MODULE_ID].zone;
    expect(zone).toMatchObject({ rune, persistsWithoutSource: true, expiresAtWorldTime: 160, sourceTokenId: "tk1" });
    expect(zone).not.toHaveProperty("terrain");
  });

  it("createZone refuses (throws) when the trigger behavior is not registered", async () => {
    const { scene } = fakeScene();
    await expect(createZone(scene, runeParams, { behaviorRegistered: false })).rejects.toThrow(/trigger/i);
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("createZone creates the rune Region when registered", async () => {
    const { scene, regions } = fakeScene();
    const { regionId } = await createZone(scene, runeParams, { behaviorRegistered: true, worldTime: 0 });
    expect(regions.find((r) => r.id === regionId).flags[MODULE_ID].zone.rune.dc).toBe(34);
  });

  it("a persistsWithoutSource zone survives its source's defeat and token deletion; others do not", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, runeParams, { behaviorRegistered: true });
    await createZone(scene, params, { behaviorRegistered: true });
    await removeZonesOfDefeatedSource({ tokenId: "tk1", combat: { scene } }, { defeated: true });
    expect(regions.map((r) => r.flags[MODULE_ID].zone.itemKey)).toEqual(["entangling-rune|d1"]);
    await removeZonesOfDeletedToken({ id: "tk1", parent: scene });
    expect(regions).toHaveLength(1);
  });

  it("combat-end cleanup and the expiry sweep still remove it", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, runeParams, { behaviorRegistered: true, worldTime: 0 });
    expect(await sweepExpiredZones(scene, 59)).toHaveLength(0);
    expect(await sweepExpiredZones(scene, 60)).toHaveLength(1);
    await createZone(scene, runeParams, { behaviorRegistered: true, worldTime: 0 });
    await removeAllZones(scene);
    expect(regions).toHaveLength(0);
  });
});

describe("obscuring zones (#1774)", () => {
  const ink = {
    name: "Ink Cloud", shape: "emanation", distanceFeet: 30, center: { x: 250, y: 250 }, tokenRadiusPx: 100,
    obscure: { blocksSight: false }, durationSeconds: 60, followsSource: false, sourceTokenId: "tk1", itemKey: "ink-cloud|giant-octopus",
  };

  it("builds a behavior-less Region with the obscuring flag, no terrain key and a 60 s lifetime", () => {
    const data = buildZoneRegionData({ ...ink, worldTime: 500 });
    expect(data.behaviors).toEqual([]);
    expect(data.shapes).toEqual([{ type: "circle", x: 250, y: 250, radius: 700, hole: false }]);
    const zone = data.flags[MODULE_ID].zone;
    expect(zone.obscuring).toEqual({ blocksSight: false });
    expect(zone).not.toHaveProperty("terrain");
    expect(zone).toMatchObject({ expiresAtWorldTime: 560, createdAtWorldTime: 500, followsSource: false, sourceTokenId: "tk1", itemKey: "ink-cloud|giant-octopus" });
  });

  it("carries blocksSight true through the flag", () => {
    expect(buildZoneRegionData({ ...ink, obscure: { blocksSight: true } }).flags[MODULE_ID].zone.obscuring).toEqual({ blocksSight: true });
  });

  it("createZone with obscure creates the Region even when the terrain behavior is not registered", async () => {
    const { scene, regions } = fakeScene();
    const out = await createZone(scene, ink, { worldTime: 0, behaviorRegistered: false });
    expect(out.regionId).toBe(regions[0].id);
    expect(regions[0].behaviors).toEqual([]);
    expect(regions[0].flags[MODULE_ID].zone.obscuring).toEqual({ blocksSight: false });
  });

  it("findZones, sweepExpiredZones, removeZonesOfSource and removeAllZones treat it like any zone", async () => {
    const { scene, regions } = fakeScene();
    await createZone(scene, ink, { worldTime: 1000, behaviorRegistered: false });
    expect(findZones(scene, { sourceTokenId: "tk1", itemKey: "ink-cloud|giant-octopus" })).toHaveLength(1);
    expect(await sweepExpiredZones(scene, 1059)).toHaveLength(0);
    expect(await sweepExpiredZones(scene, 1060)).toHaveLength(1);
    expect(regions).toHaveLength(0);
    await createZone(scene, ink, { worldTime: 0, behaviorRegistered: false });
    expect(await removeZonesOfSource(scene, "tk1")).toHaveLength(1);
    expect(regions).toHaveLength(0);
    await createZone(scene, ink, { worldTime: 0, behaviorRegistered: false });
    await removeAllZones(scene);
    expect(regions).toHaveLength(0);
  });
});
