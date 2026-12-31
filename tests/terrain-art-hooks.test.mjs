// #4373: the Foundry layer, driven with stub scenes (Region documents with a Collection of behaviours and a Color-less css colour).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { syncSceneTerrainArt, queueSceneSync, registerTerrainArt, registerTerrainArtSetting, resyncAllScenes, drawingSignature, resetTerrainArtWarnings, explainSceneTerrainArt, TERRAIN_ART_SETTING } from "../scripts/terrain-art-hooks.mjs";
import { createArtResolver, TEXTURE_LOAD_CEILING_MS } from "../scripts/terrain-art.mjs";

const T = "pf2e-dungeon-crawl.terrain";
const mkRegion = (id, kind, over = {}) => ({ id, name: id, color: "#445566", visibility: 2, hidden: false, shapes: [{ type: "rectangle", x: 0, y: 0, width: 100, height: 100, rotation: 0, hole: false }], behaviors: { contents: [{ type: T, system: { kind } }] }, ...over });

function stage({ regions = [], manifest = { version: 1, tiles: {} }, loadTexture = async () => {}, enabled = true, active = true } = {}) {
  const scene = { id: "s1", grid: { size: 100 }, regions: { contents: regions }, drawings: { contents: [] } };
  let n = 0;
  const log = vi.fn();
  const info = vi.fn();
  const resolver = createArtResolver({ manifest, gridSize: 100, loadTexture, log: info });
  const deps = {
    enabled: () => enabled,
    isActiveGm: () => active,
    resolverFor: async () => resolver,
    createDrawings: vi.fn(async (sc, data) => { for (const d of data) sc.drawings.contents.push({ ...d, id: `d${++n}` }); }),
    deleteDrawings: vi.fn(async (sc, ids) => { sc.drawings.contents = sc.drawings.contents.filter((d) => !ids.includes(d.id)); }),
    log,
  };
  return { scene, deps, info, log, setEnabled: (v) => { enabled = v; } };
}
const tiles = { version: 1, tiles: { rubble: { 64: "assets/terrain/rubble-64.webp", 100: "assets/terrain/rubble-100.webp" } } };

describe("syncSceneTerrainArt", () => {
  it("a created visible rubble Region gets a Drawing; a second sync creates nothing", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")] });
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 1, removed: 0 });
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 0, removed: 0 });
    expect(deps.createDrawings).toHaveBeenCalledTimes(1);
    expect(scene.drawings.contents[0].flags["pf2e-dungeon-crawl"].terrainArt.regionId).toBe("R1");
  });
  it("deleting the Region removes its Drawings", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble"), mkRegion("R2", "chasm")] });
    await syncSceneTerrainArt(scene, deps);
    scene.regions.contents = scene.regions.contents.filter((r) => r.id !== "R1");
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 0, removed: 1 });
    expect(scene.drawings.contents.map((d) => d.flags["pf2e-dungeon-crawl"].terrainArt.regionId)).toEqual(["R2"]);
  });
  it("excludeRegionId leaves a just-deleted Region out even if the collection still lists it", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")] });
    await syncSceneTerrainArt(scene, deps);
    expect(await syncSceneTerrainArt(scene, deps, { excludeRegionId: "R1" })).toEqual({ created: 0, removed: 1 });
  });
  it("a hidden Region and a GM-only Region get no Drawings", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("H", "rubble", { hidden: true }), mkRegion("G", "stone", { visibility: 1 })] });
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 0, removed: 0 });
  });
  it("a Region that becomes hidden loses its Drawings", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")] });
    await syncSceneTerrainArt(scene, deps);
    scene.regions.contents[0].hidden = true;
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 0, removed: 1 });
  });
  it("a missing tile gives the solid fallback and one log line per kind, however many Regions", async () => {
    const { scene, deps, info } = stage({ regions: [mkRegion("R1", "rubble"), mkRegion("R2", "rubble")] });
    await syncSceneTerrainArt(scene, deps);
    expect(scene.drawings.contents.every((d) => d.fillType === 1)).toBe(true);
    expect(info).toHaveBeenCalledTimes(1);
  });
  it("lava and forest are fallback only: solid Drawings, nothing logged for a missing tile", async () => {
    const { scene, deps, info } = stage({ regions: [mkRegion("L", "lava"), mkRegion("F", "forest")] });
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 2, removed: 0 });
    expect(info).not.toHaveBeenCalled();
  });
  it("a tile that loads gives a pattern Drawing; when the tile later fails the picture is replaced by the fallback", async () => {
    const ok = stage({ regions: [mkRegion("R1", "rubble")], manifest: tiles });
    await syncSceneTerrainArt(ok.scene, ok.deps);
    expect(ok.scene.drawings.contents[0]).toMatchObject({ fillType: 2, texture: "modules/pf2e-dungeon-crawl/assets/terrain/rubble-100.webp" });
    const bad = stage({ regions: [mkRegion("R1", "rubble")], manifest: tiles, loadTexture: async () => { throw new Error("404"); } });
    await syncSceneTerrainArt(bad.scene, bad.deps);
    expect(bad.scene.drawings.contents[0].fillType).toBe(1);
    expect(bad.info).toHaveBeenCalledTimes(1);
  });
  it("the setting off removes every terrain Drawing; on rebuilds them; other Drawings are untouched", async () => {
    const { scene, deps, setEnabled } = stage({ regions: [mkRegion("R1", "rubble"), mkRegion("R2", "stone")] });
    scene.drawings.contents.push({ id: "mine", flags: {} });
    await syncSceneTerrainArt(scene, deps);
    setEnabled(false);
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 0, removed: 2 });
    expect(scene.drawings.contents.map((d) => d.id)).toEqual(["mine"]);
    setEnabled(true);
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 2, removed: 0 });
  });
  it("a Region whose shapes changed has its Drawings replaced, not duplicated", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")] });
    await syncSceneTerrainArt(scene, deps);
    scene.regions.contents[0].shapes = [{ type: "rectangle", x: 0, y: 0, width: 300, height: 100, rotation: 0, hole: false }];
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 1, removed: 1 });
    expect(scene.drawings.contents).toHaveLength(1);
  });
  it("a Region whose colour changed has its solid fallback Drawing replaced", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")] });
    await syncSceneTerrainArt(scene, deps);
    scene.regions.contents[0].color = "#ff0000";
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 1, removed: 1 });
    expect(scene.drawings.contents[0].fillColor).toBe("#ff0000");
  });
  it("a client that is not the active GM creates and removes nothing", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")], active: false });
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 0, removed: 0 });
    expect(deps.createDrawings).not.toHaveBeenCalled();
  });
  it("a createDrawings that throws is logged and the sync resolves", async () => {
    const { scene, deps, log } = stage({ regions: [mkRegion("R1", "rubble")] });
    deps.createDrawings = vi.fn(async () => { throw new Error("denied"); });
    await expect(syncSceneTerrainArt(scene, deps)).resolves.toEqual({ created: 0, removed: 0 });
    expect(log).toHaveBeenCalledTimes(1);
  });
  it("a Region with no terrain behaviour (or forbidden) is ignored", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("C", "forbidden"), { ...mkRegion("X", "rubble"), behaviors: { contents: [] } }] });
    expect(await syncSceneTerrainArt(scene, deps)).toEqual({ created: 0, removed: 0 });
  });
  it("two syncs requested at once never double-create (queued per scene)", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")] });
    await Promise.all([queueSceneSync(scene, deps), queueSceneSync(scene, deps), queueSceneSync(scene, deps)]);
    expect(scene.drawings.contents).toHaveLength(1);
  });
  it("the signature ignores the id and rounds floating noise", () => {
    expect(drawingSignature({ id: "a", x: 1.04, y: 2, shape: { type: "r", width: 10, height: 10 }, fillType: 1, fillColor: "#fff" })).toBe(drawingSignature({ id: "b", x: 1.0, y: 2, shape: { type: "r", width: 10, height: 10 }, fillType: 1, fillColor: "#fff" }));
  });
});

describe("registerTerrainArt hooks", () => {
  function hooked() {
    const handlers = {};
    const s = stage({ regions: [mkRegion("R1", "rubble")] });
    const deps = { ...s.deps, hooks: { on: (name, fn) => { handlers[name] = fn; } }, viewedScene: () => s.scene, forgetScene: vi.fn(), scenes: () => [s.scene] };
    registerTerrainArt(deps);
    return { handlers, s, deps };
  }
  it("registers canvasReady, createRegion, updateRegion, deleteRegion and deleteScene", () => {
    expect(Object.keys(hooked().handlers).sort()).toEqual(["canvasReady", "createRegion", "deleteRegion", "deleteScene", "updateRegion"]);
  });
  it("canvasReady and createRegion sync the scene; an update of an irrelevant field does not", async () => {
    const { handlers, s } = hooked();
    handlers.canvasReady();
    await vi.waitFor(() => expect(s.scene.drawings.contents).toHaveLength(1));
    s.scene.drawings.contents.length = 0;
    handlers.updateRegion({ parent: s.scene }, { name: "x" });
    await new Promise((r) => setTimeout(r, 5));
    expect(s.scene.drawings.contents).toHaveLength(0);
    handlers.updateRegion({ parent: s.scene }, { shapes: [] });
    await vi.waitFor(() => expect(s.scene.drawings.contents).toHaveLength(1));
  });
  it("deleteRegion removes that Region's Drawings; deleteScene drops the scene's resolver", async () => {
    const { handlers, s, deps } = hooked();
    handlers.createRegion({ parent: s.scene });
    await vi.waitFor(() => expect(s.scene.drawings.contents).toHaveLength(1));
    handlers.deleteRegion({ id: "R1", parent: s.scene });
    await vi.waitFor(() => expect(s.scene.drawings.contents).toHaveLength(0));
    handlers.deleteScene(s.scene);
    expect(deps.forgetScene).toHaveBeenCalledWith(s.scene);
  });
  it("the setting changing re-syncs every scene", async () => {
    const { s, deps } = hooked();
    await resyncAllScenes(deps);
    expect(s.scene.drawings.contents).toHaveLength(1);
  });
  it("a non-GM client's hooks create nothing", async () => {
    const handlers = {};
    const s = stage({ regions: [mkRegion("R1", "rubble")], active: false });
    registerTerrainArt({ ...s.deps, hooks: { on: (n, f) => { handlers[n] = f; } }, viewedScene: () => s.scene, scenes: () => [s.scene] });
    handlers.createRegion({ parent: s.scene });
    await new Promise((r) => setTimeout(r, 5));
    expect(s.scene.drawings.contents).toHaveLength(0);
  });
});

describe("the setting", () => {
  it("is a world boolean defaulting on, with a change handler", () => {
    const register = vi.fn();
    const onChange = () => {};
    registerTerrainArtSetting(register, onChange);
    expect(register).toHaveBeenCalledWith("pf2e-dungeon-crawl", TERRAIN_ART_SETTING, expect.objectContaining({ scope: "world", type: Boolean, default: true, config: true, onChange }));
  });
});

describe("module.mjs wiring (source pins)", async () => {
  const { readFileSync } = await import("node:fs");
  const m = readFileSync("scripts/module.mjs", "utf8");
  it("registers the setting at init and the hooks at ready through safeRegister", () => {
    expect(m).toContain('from "./terrain-art-hooks.mjs"');
    expect(m).toContain("registerTerrainArt, registerTerrainArtSetting, resyncAllScenes, openTerrainLegend");
    expect(m).toContain("registerTerrainArtSetting((...args) => game.settings.register(...args), () => resyncAllScenes());");
    expect(m).toContain('Hooks.once("ready", () => safeRegister("registerTerrainArt", () => registerTerrainArt()));');
  });
  it("has the setting's lang strings", () => {
    const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
    expect(lang["PF2EDC.Settings.TerrainArt.Name"]).toBe("Terrain art");
    expect(lang["PF2EDC.Settings.TerrainArt.Hint"]).toBeTruthy();
  });
});

describe("#4373 live failure: a tile whose load never settles", () => {
  it("falls back to the solid fill after the load ceiling instead of hanging the scene's sync", async () => {
    vi.useFakeTimers();
    try {
      const tiles = { version: 1, tiles: { rubble: { 100: "assets/terrain/rubble-100.webp" } } };
      const logs = [];
      const resolve = createArtResolver({ manifest: tiles, gridSize: 100, loadTexture: () => new Promise(() => {}), log: (i) => logs.push(i) });
      const p = resolve("rubble");
      await vi.advanceTimersByTimeAsync(TEXTURE_LOAD_CEILING_MS + 1);
      await expect(p).resolves.toBeNull();
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ key: "rubble", reason: expect.stringMatching(/did not settle/) });
    } finally { vi.useRealTimers(); }
  });
  it("a load that settles in time is not cut short", async () => {
    vi.useFakeTimers();
    try {
      const tiles = { version: 1, tiles: { rubble: { 100: "assets/terrain/rubble-100.webp" } } };
      const resolve = createArtResolver({ manifest: tiles, gridSize: 100, loadTexture: () => new Promise((r) => setTimeout(r, 500)) });
      const p = resolve("rubble");
      await vi.advanceTimersByTimeAsync(600);
      await expect(p).resolves.toEqual({ path: "modules/pf2e-dungeon-crawl/assets/terrain/rubble-100.webp" });
    } finally { vi.useRealTimers(); }
  });
});

describe("#4373 live failure: a rejected pattern create", () => {
  const tiles = { version: 1, tiles: { rubble: { 100: "assets/terrain/rubble-100.webp" } } };
  beforeEach(() => resetTerrainArtWarnings());
  it("warns on screen once per scene and still draws the solid fallback", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble"), mkRegion("R2", "rubble")], manifest: tiles });
    const real = deps.createDrawings;
    deps.createDrawings = vi.fn(async (sc, data) => { if (data.some((d) => d.fillType === 2)) throw new Error("validation: texture"); return real(sc, data); });
    deps.notify = vi.fn();
    const r = await syncSceneTerrainArt(scene, deps);
    expect(r.created).toBe(2);
    expect(scene.drawings.contents.every((d) => d.fillType === 1)).toBe(true);
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(deps.notify.mock.calls[0][0]).toMatch(/validation: texture/);
    await syncSceneTerrainArt(scene, deps);
    expect(deps.notify).toHaveBeenCalledTimes(1);
  });
  it("a create that fails even as solid is logged and warned, and the sync resolves", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")] });
    deps.createDrawings = vi.fn(async () => { throw new Error("nope"); });
    deps.notify = vi.fn();
    deps.log = vi.fn();
    await expect(syncSceneTerrainArt(scene, deps)).resolves.toEqual({ created: 0, removed: 0 });
    expect(deps.notify).toHaveBeenCalledTimes(1);
  });
});

describe("#4373 dry run and the per-sync INFO line", () => {
  const manifest = { version: 1, tiles: { rubble: { 100: "assets/terrain/rubble-100.webp" } } };
  it("a sync logs one INFO line naming each Region's kind and outcome", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble"), mkRegion("R2", "forbidden"), mkRegion("R3", "rubble", { visibility: 1 })], manifest });
    deps.info = vi.fn();
    await syncSceneTerrainArt(scene, deps);
    expect(deps.info).toHaveBeenCalledTimes(1);
    const line = deps.info.mock.calls[0][0];
    expect(line).toMatch(/created 1/);
    expect(line).toMatch(/R1=rubble:drawn/);
    expect(line).toMatch(/R2=-:skipped: no art kind \(behaviours: pf2e-dungeon-crawl\.terrain kind=forbidden/);
    expect(line).toMatch(/R3=rubble:skipped: visibility is 1/);
  });
  it("a client that is not the active GM logs why it skipped", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble")], active: false });
    deps.info = vi.fn();
    await syncSceneTerrainArt(scene, deps);
    expect(deps.info.mock.calls[0][0]).toMatch(/not the active GM/);
  });
  it("explainSceneTerrainArt reports per Region what would be drawn and writes nothing", async () => {
    const { scene, deps } = stage({ regions: [mkRegion("R1", "rubble"), mkRegion("R2", "stone", { hidden: true })], manifest });
    deps.viewedScene = () => scene;
    const r = await explainSceneTerrainArt(scene, deps);
    expect(r.regions.map((x) => x.outcome)).toEqual(["drawn", "skipped: the Region is hidden"]);
    expect(r.wouldCreate).toBe(1);
    expect(r.regions[0].art).toMatch(/rubble-100\.webp$/);
    expect(deps.createDrawings).not.toHaveBeenCalled();
    expect(deps.deleteDrawings).not.toHaveBeenCalled();
    expect(r.gates.find((g) => g.name.startsWith("this client is the active GM")).pass).toBe(true);
  });
  it("names the first stop: not the active GM, the setting off, every Region skipped", async () => {
    const a = stage({ regions: [mkRegion("R1", "rubble")], active: false });
    expect((await explainSceneTerrainArt(a.scene, a.deps)).firstStop).toMatch(/hooks registered|active GM/);
    const off = stage({ regions: [mkRegion("R1", "rubble")], enabled: false });
    const o = await explainSceneTerrainArt(off.scene, off.deps);
    expect(o.gates.find((g) => g.name.includes("setting")).pass).toBe(false);
    const sk = stage({ regions: [mkRegion("R1", "rubble", { visibility: 0 })] });
    expect((await explainSceneTerrainArt(sk.scene, sk.deps)).firstStop).toMatch(/every Region was skipped|hooks registered/);
  });
});
