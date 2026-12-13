import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fireSourcesOnScene,
  spellFireRegionSources,
  fireSourcesInEmanation,
  fireSquaresNear,
  fireSourcesInSquare,
  isOversizedFire,
  extinguish,
  registerSpellFire,
} from "../scripts/fire-sources.mjs";
import { resolveSpellOrigin } from "../scripts/magical-darkness.mjs";
import { spellAreaRegion, installCaster, GRID } from "./helpers/reaction-wiring-stubs.mjs";

// #1594: a fire-trait spell area Region (flags.pf2e.origin, as placeRegionFromItem
// writes it) is a magical fire source Drench can counteract and remove.
const MODULE_ID = "pf2e-dungeon-crawl";
const list = (arr) => ({ contents: arr, get: (id) => arr.find((d) => d.id === id) });

/** A 10-ft burst on a 5-ft grid: a circle of radius 2 cells centered on the grid corner (4, 4). */
function circleRegion(opts = {}) {
  const { cx = 4 * GRID, cy = 4 * GRID, radius = 2 * GRID, ...rest } = opts;
  const region = spellAreaRegion({ id: "fire1", name: "Wildfire", slug: "wildfire", traits: ["concentrate", "fire", "manipulate"], castRank: 3, ...rest });
  region.testPoint = vi.fn(({ x, y }) => Math.hypot(x - cx, y - cy) <= radius);
  region.bounds = { x: cx - radius, y: cy - radius, width: 2 * radius, height: 2 * radius };
  return region;
}
function sceneWith(regions, flags = {}) {
  const scene = {
    id: "scene1", grid: { size: GRID, distance: 5 }, tokens: list([]), tiles: list([]), regions: list(regions),
    flags: { [MODULE_ID]: flags },
    getFlag: (m, k) => scene.flags[m]?.[k],
    setFlag: vi.fn(async (m, k, v) => { scene.flags[m] = { ...scene.flags[m], [k]: v }; }),
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };
  return scene;
}
const keyOf = (c) => `${c.gx},${c.gy}`;

beforeEach(() => {
  installCaster({ dc: 28 });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("resolveSpellOrigin", () => {
  it("returns { name, rank, dc } for a spell area Region and null without origin flags", () => {
    expect(resolveSpellOrigin(circleRegion())).toEqual({ name: "Wildfire", rank: 3, dc: 28 });
    expect(resolveSpellOrigin({ id: "gm", flags: {} })).toBeNull();
    expect(resolveSpellOrigin(null)).toBeNull();
  });
  it("gives dc null when the caster cannot be resolved and rank null when nothing gives one", () => {
    installCaster({ actor: false });
    expect(resolveSpellOrigin(circleRegion())).toEqual({ name: "Wildfire", rank: 3, dc: null });
    expect(resolveSpellOrigin(circleRegion({ castRank: null, rollOptions: [] }))).toEqual({ name: "Wildfire", rank: null, dc: null });
  });
});

describe("spellFireRegionSources", () => {
  it("makes one magical lit spellFire source with rank and DC from a fire-trait spell Region", () => {
    const sources = fireSourcesOnScene(sceneWith([circleRegion()]));
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ id: "region:fire1", kind: "spellFire", sceneId: "scene1", regionId: "fire1", magical: true, spellRank: 3, casterDc: 28, lit: true });
  });
  it("covers exactly the cells whose center the Region contains (a 10-ft burst is the 4x4 block minus its corners)", () => {
    const [source] = spellFireRegionSources(sceneWith([circleRegion()]));
    expect(source.position).toEqual({ x: 2 * GRID, y: 2 * GRID });
    expect([source.width, source.height]).toEqual([4, 4]);
    expect(source.cells).toHaveLength(12);
    const keys = new Set(source.cells.map(keyOf));
    for (const corner of ["2,2", "5,2", "2,5", "5,5"]) expect(keys.has(corner)).toBe(false);
    for (const inner of ["3,3", "4,4", "2,3", "5,4"]) expect(keys.has(inner)).toBe(true);
  });
  it("ignores a darkness Region, a fire-trait Region whose origin is not a spell, and a Region with no origin", () => {
    const darkness = spellAreaRegion({ id: "d" });
    const hazard = circleRegion({ id: "h", type: "hazard" });
    const untyped = circleRegion({ id: "u" });
    delete untyped.flags.pf2e.origin.type;
    const gm = { id: "gm", name: "Room", flags: {}, testPoint: () => true };
    expect(fireSourcesOnScene(sceneWith([darkness, hazard, untyped, gm]))).toEqual([]);
  });
  it("leaves casterDc off when the caster cannot be resolved, and spellRank off when no rank is known", () => {
    installCaster({ actor: false });
    const [source] = spellFireRegionSources(sceneWith([circleRegion()]));
    expect(source).toMatchObject({ spellRank: 3, magical: true, lit: true });
    expect("casterDc" in source).toBe(false);
    const [rankless] = spellFireRegionSources(sceneWith([circleRegion({ castRank: null, rollOptions: [] })]));
    expect("spellRank" in rankless).toBe(false);
    expect("casterDc" in rankless).toBe(false);
  });
  it("counts a registered fire and a detected Region with the same regionId once (the registration wins)", async () => {
    const scene = sceneWith([circleRegion(), circleRegion({ id: "fire2" })]);
    await registerSpellFire(scene, { regionId: "fire1", position: { x: 400, y: 400 }, spellRank: 2, casterDc: 20 });
    const sources = fireSourcesOnScene(scene);
    expect(sources.map((s) => s.id)).toEqual([expect.stringMatching(/^spell:/), "region:fire2"]);
    expect(sources.filter((s) => s.regionId === "fire1")).toHaveLength(1);
  });
  it("skips an unreadable Region with a warning and still reads the rest", () => {
    const broken = { id: "bad", get flags() { throw new Error("boom"); } };
    const sources = fireSourcesOnScene(sceneWith([broken, circleRegion()]));
    expect(sources.map((s) => s.regionId)).toEqual(["fire1"]);
    expect(console.warn).toHaveBeenCalled();
  });
  it("never throws on a scene with no regions or a Region whose testPoint throws", () => {
    expect(fireSourcesOnScene({ id: "s", tokens: list([]), tiles: list([]) })).toEqual([]);
    const bad = circleRegion();
    bad.testPoint = () => { throw new Error("nope"); };
    expect(() => fireSourcesOnScene(sceneWith([bad]))).not.toThrow();
    expect(fireSourcesOnScene(sceneWith([bad]))).toEqual([]);
  });
  it("over the 400-cell cap the bounding box is used whole, without testing every cell", () => {
    const huge = circleRegion({ radius: 15 * GRID, cx: 20 * GRID, cy: 20 * GRID }); // 30x30 = 900 cells
    const [source] = spellFireRegionSources(sceneWith([huge]));
    expect([source.width, source.height]).toEqual([30, 30]);
    expect(source.position).toEqual({ x: 5 * GRID, y: 5 * GRID });
    expect(source.cells).toBeUndefined();
    expect(huge.testPoint).not.toHaveBeenCalled();
    // exactly at the cap (20x20 = 400) still reads cells
    const atCap = circleRegion({ radius: 10 * GRID, cx: 20 * GRID, cy: 20 * GRID });
    expect(spellFireRegionSources(sceneWith([atCap]))[0].cells.length).toBeGreaterThan(0);
  });
  it("falls back to the shapes when the Region has no bounds", () => {
    const region = circleRegion();
    delete region.bounds;
    region.shapes = [{ type: "circle", x: 4 * GRID, y: 4 * GRID, radius: 2 * GRID }];
    expect(spellFireRegionSources(sceneWith([region]))[0].cells).toHaveLength(12);
  });
});

describe("a Region source in range", () => {
  const token = (gx, gy) => ({ x: gx * GRID, y: gy * GRID, width: 1, height: 1 });
  const region = () => fireSourcesOnScene(sceneWith([circleRegion()]));
  it("is in a 5-ft emanation when a covered cell is adjacent, and out one cell further", () => {
    expect(fireSourcesInEmanation(region(), token(1, 3), 5)).toHaveLength(1); // touches cell 2,3
    expect(fireSourcesInEmanation(region(), token(0, 3), 5)).toHaveLength(0);
  });
  it("tests the covered cells, not the bounding box (the corner cell is not covered)", () => {
    expect(fireSourcesInEmanation(region(), token(1, 1), 5)).toHaveLength(0); // only the empty corner 2,2 is adjacent
    expect(fireSourcesInEmanation(region(), token(1, 1), 10)).toHaveLength(1);
    expect(fireSourcesInEmanation(region(), token(1, 2), 5)).toHaveLength(1); // 2,3 is diagonal-adjacent
  });
  it("sources without cells behave as before", () => {
    const plain = { id: "t", kind: "torch", lit: true, magical: false, position: { x: 300, y: 300 }, width: 1, height: 1 };
    expect(fireSourcesInEmanation([plain], token(2, 3), 5)).toHaveLength(1);
    expect(fireSourcesInEmanation([plain], token(0, 3), 5)).toHaveLength(0);
  });
  it("single-square Drench reads the covered cells: fireSquaresNear and fireSourcesInSquare", () => {
    const sources = region();
    expect(fireSourcesInSquare(sources, { gx: 3, gy: 3 })).toHaveLength(1);
    expect(fireSourcesInSquare(sources, { gx: 2, gy: 2 })).toHaveLength(0); // an empty corner
    expect(fireSourcesInSquare(sources, { gx: 9, gy: 9 })).toHaveLength(0);
    const near = fireSquaresNear(sources, token(1, 2));
    expect(near.map(keyOf).sort()).toEqual(["2,3"]);
    expect(isOversizedFire(sources[0])).toBe(false); // magical: never "oversized"
  });
  it("a capped (bounding box) source covers its whole box", () => {
    const huge = fireSourcesOnScene(sceneWith([circleRegion({ radius: 15 * GRID, cx: 20 * GRID, cy: 20 * GRID })]));
    expect(fireSourcesInSquare(huge, { gx: 5, gy: 5 })).toHaveLength(1);
    expect(fireSourcesInEmanation(huge, token(3, 10), 10)).toHaveLength(1);
  });
});

describe("extinguish a detected Region fire (#1594)", () => {
  it("deletes the Region through the scene and reports it out", async () => {
    const scene = sceneWith([circleRegion()]);
    const [source] = fireSourcesOnScene(scene);
    expect(await extinguish(scene, source)).toEqual({ extinguished: true });
    expect(scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Region", ["fire1"]);
    expect(scene.setFlag).not.toHaveBeenCalled();
  });
  it("a Region that is already gone is a note, not a throw, and deletes nothing", async () => {
    const scene = sceneWith([circleRegion()]);
    const [source] = fireSourcesOnScene(scene);
    scene.regions = list([]);
    expect(await extinguish(scene, source)).toEqual({ extinguished: false, note: "the fire's Region is gone" });
    expect(scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("never throws when the deletion fails", async () => {
    const scene = sceneWith([circleRegion()]);
    const [source] = fireSourcesOnScene(scene);
    scene.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    const result = await extinguish(scene, source);
    expect(result.extinguished).toBe(false);
    expect(result.note).toMatch(/denied/);
  });
  it("a second look after the delete finds no fire", async () => {
    const scene = sceneWith([circleRegion()]);
    scene.deleteEmbeddedDocuments = vi.fn(async (_type, ids) => { scene.regions = list(scene.regions.contents.filter((r) => !ids.includes(r.id))); });
    await extinguish(scene, fireSourcesOnScene(scene)[0]);
    expect(fireSourcesOnScene(scene)).toEqual([]);
  });
  it("a registered spell fire still goes through its own branch", async () => {
    const scene = sceneWith([]);
    const source = await registerSpellFire(scene, { regionId: "r9", position: { x: 0, y: 0 } });
    expect(await extinguish(scene, source)).toEqual({ extinguished: true });
    expect(scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Region", ["r9"]);
  });
  it("registerSpellFire's doc comment says it is for fires a GM tags by hand", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(new URL("../scripts/fire-sources.mjs", import.meta.url), "utf8");
    const doc = text.slice(text.lastIndexOf("/**", text.indexOf("export async function registerSpellFire")), text.indexOf("export async function registerSpellFire"));
    expect(doc).toMatch(/for fires a GM tags by hand/);
    expect(doc).not.toMatch(/future spell executor/);
  });
});

describe("a Region source records its caster (#1978)", () => {
  it("reads the caster from flags.pf2e.origin.actor (a uuid string), for a linked and an unlinked token's actor", () => {
    for (const actor of ["Actor.caster1", "Scene.scene1.Token.tok9.Actor.tok9"]) {
      const [source] = spellFireRegionSources(sceneWith([circleRegion({ actor })]));
      expect(source.casterActorUuid).toBe(actor);
    }
  });
  it("has no field when the origin names no actor", () => {
    const region = circleRegion();
    delete region.flags.pf2e.origin.actor;
    const [source] = spellFireRegionSources(sceneWith([region]));
    expect("casterActorUuid" in source).toBe(false);
  });
  it("fireSourcesOnScene keeps the field", () => {
    expect(fireSourcesOnScene(sceneWith([circleRegion()]))[0].casterActorUuid).toBe("Actor.caster1");
  });
});
