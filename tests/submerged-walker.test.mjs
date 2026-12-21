// #3463: a creature that walks on the surface of water is not submerged, so a deep map water zone (#2740) gives it no Remaining Air.
// Real generated map zones (alpine-meadow-tarn through buildTerrainZoneRegionData and the real terrainAt), a Bog Strider in the live
// shape (the Water Stride passive pinned by hash, slug null live, and the summon flag), and a plain air-breathing control.
// UNVERIFIED LIVE: a live Bog Strider token on a generated deep-water zone; the settled-position hooks themselves are unchanged.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { reconcileSubmersion } from "../scripts/submerged-regions.mjs";
import { terrainAt } from "../scripts/terrain.mjs";
import { parseCatalogueWithProblems, buildTerrainZoneRegionData } from "../scripts/encounter-maps.mjs";

const MODULE = "pf2e-dungeon-crawl";
const G = 64;
function pointIn(shape, { x, y }) {
  if (shape.type === "rectangle") return x >= shape.x && x < shape.x + shape.width && y >= shape.y && y < shape.y + shape.height;
  const pts = [];
  for (let i = 0; i < shape.points.length; i += 2) pts.push([shape.points[i], shape.points[i + 1]]);
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function sceneFromMap(map) {
  const regions = buildTerrainZoneRegionData(map, { gridSize: G }).map((d, i) => ({
    id: `r${i}`,
    behaviors: { contents: d.behaviors.map((b) => ({ ...b, disabled: false })) },
    testPoint: (p) => pointIn(d.shapes[0], p),
  }));
  return { id: "s1", regions: { contents: regions } };
}
const catalogue = JSON.parse(readFileSync(new URL("../data/encounter-maps.json", import.meta.url), "utf8")).maps;
const { maps } = parseCatalogueWithProblems(catalogue);
const scene = sceneFromMap(maps.find((m) => m.id === "alpine-meadow-tarn"));
const pointOf = (gx, gy) => ({ x: gx * G + G / 2, y: gy * G + G / 2, elevation: 0 });
let deep = null;
let dry = null;
for (let gx = 0; gx < 32; gx += 1) {
  for (let gy = 0; gy < 18; gy += 1) {
    const t = terrainAt(scene, pointOf(gx, gy), "land");
    if (!deep && t.zones.some((z) => z.submerged === true)) deep = pointOf(gx, gy);
    if (!dry && t.kinds.size === 0) dry = pointOf(gx, gy);
  }
}

const STRIDE_BOG = "<p>The bog strider can stand and move on the surface of water or other liquids without falling through. The bog strider can go underwater if they wish, but they must @UUID[Compendium.pf2e.actionspf2e.Item.Swim] to do so.</p>";
const waterStride = { name: "Water Stride", type: "action", slug: null, system: { slug: null, actionType: { value: "passive" }, description: { value: STRIDE_BOG } } };
const actorOf = ({ items = [], flag, effects = [] } = {}) => ({
  name: "Creature", traits: new Set(["animal"]), items, itemTypes: { effect: effects },
  system: { attributes: { immunities: [] } },
  getFlag: (scope, key) => (scope === MODULE && key === "walkOnWater" ? flag : undefined),
});
const airEffect = (submerged) => ({ id: "air", flags: { [MODULE]: { saveOutcome: { kind: "remainingAir", ...(submerged ? { submerged: true } : {}) } } } });
const depsAt = (point, over = {}) => ({
  isActiveGm: () => true,
  pointOf: () => point,
  terrainAt: (s, p) => terrainAt(s, p, "land"),
  createAir: vi.fn(async () => ({ created: true, rounds: 7 })),
  restoreAir: vi.fn(async () => ({ restored: true })),
  announce: vi.fn(async () => {}),
  ...over,
});
const tokenOf = (actor) => ({ id: "t1", name: "Creature", actor, parent: scene });

describe("a surface-water walker on a real deep map water zone (#3463)", () => {
  it("the fixture really has a deep (submerged) zone and dry ground", () => {
    expect(deep).not.toBeNull();
    expect(dry).not.toBeNull();
  });
  it("control: a plain air-breather ending on deep water starts holding its breath", async () => {
    const deps = depsAt(deep);
    expect(await reconcileSubmersion(tokenOf(actorOf()), deps)).toBe("start");
    expect(deps.createAir).toHaveBeenCalledTimes(1);
  });
  it("a Bog Strider (Water Stride, slug null live, pinned by hash) gets no Remaining Air and no announcement", async () => {
    const deps = depsAt(deep);
    expect(await reconcileSubmersion(tokenOf(actorOf({ items: [waterStride] })), deps)).toBeNull();
    expect(deps.createAir).not.toHaveBeenCalled();
    expect(deps.announce).not.toHaveBeenCalled();
  });
  it("a summon with the walkOnWater flag is exempt too", async () => {
    const deps = depsAt(deep);
    expect(await reconcileSubmersion(tokenOf(actorOf({ flag: true })), deps)).toBeNull();
    expect(deps.createAir).not.toHaveBeenCalled();
  });
  it("a creature whose Water Stride text changed (hash differs) is not exempt", async () => {
    const changed = { ...waterStride, system: { ...waterStride.system, description: { value: `${STRIDE_BOG} Extra.` } } };
    const deps = depsAt(deep);
    expect(await reconcileSubmersion(tokenOf(actorOf({ items: [changed] })), deps)).toBe("start");
  });
  it("a walker already holding air (e.g. forced under by Drown) is left alone, and one that leaves Region air still surfaces", async () => {
    const forced = depsAt(deep);
    expect(await reconcileSubmersion(tokenOf(actorOf({ items: [waterStride], effects: [airEffect(false)] })), forced)).toBeNull();
    expect(forced.createAir).not.toHaveBeenCalled();
    const leaving = depsAt(dry);
    expect(await reconcileSubmersion(tokenOf(actorOf({ items: [waterStride], effects: [airEffect(true)] })), leaving)).toBe("stop");
    expect(leaving.restoreAir).toHaveBeenCalledTimes(1);
  });
});
