import { describe, it, expect, vi } from "vitest";
import {
  FIRE_LIGHT_CONFIG,
  isFireLight,
  fireSourcesOnScene,
  registerSpellFire,
  fireSourcesInEmanation,
  extinguish,
  isOversizedFire,
  fireSquaresNear,
  fireSourcesInSquare,
  fireControllerOf,
  setFireController,
  clearFireController,
} from "../scripts/fire-sources.mjs";

// #1078: the scene fire-source registry.
const MODULE_ID = "pf2e-dungeon-crawl";
const GRID = { gridSize: 100, gridDistanceFt: 5 };

const list = (arr) => ({ contents: arr, get: (id) => arr.find((d) => d.id === id) });
function doc(id, fields, flag) {
  const d = {
    id, width: 1, height: 1, x: 0, y: 0, light: { dim: 0, bright: 0, color: null, animation: { type: null } },
    ...fields,
    flags: flag ? { [MODULE_ID]: { fireSource: flag } } : {},
    update: vi.fn(async () => d),
  };
  return d;
}
function sceneWith({ tokens = [], tiles = [], regions = [], flags = {} } = {}) {
  const scene = {
    id: "scene1", tokens: list(tokens), tiles: list(tiles), regions: list(regions),
    flags: { [MODULE_ID]: flags },
    getFlag: (m, k) => scene.flags[m]?.[k],
    setFlag: vi.fn(async (m, k, v) => { scene.flags[m] = { ...(scene.flags[m] ?? {}), [k]: v }; }),
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };
  return scene;
}

describe("isFireLight / FIRE_LIGHT_CONFIG", () => {
  it("is frozen and matches a warm torch-animated light", () => {
    expect(Object.isFrozen(FIRE_LIGHT_CONFIG)).toBe(true);
    expect(isFireLight({ dim: 20, bright: 10, color: "#ff8800", animation: { type: "torch" } })).toBe(true);
    expect(isFireLight({ dim: 20, bright: 10, color: "#ff3300", animation: { type: "flame" } })).toBe(true);
  });
  it("rejects a blue light, a non-fire animation, and an unlit config", () => {
    expect(isFireLight({ dim: 20, bright: 0, color: "#3366ff", animation: { type: "torch" } })).toBe(false);
    expect(isFireLight({ dim: 20, bright: 0, color: "#ff8800", animation: { type: "pulse" } })).toBe(false);
    expect(isFireLight({ dim: 0, bright: 0, color: "#ff8800", animation: { type: "torch" } })).toBe(false);
    expect(isFireLight({})).toBe(false);
    expect(isFireLight(null)).toBe(false);
  });
});

describe("fireSourcesOnScene", () => {
  it("reads tagged tokens and tiles", () => {
    const scene = sceneWith({
      tokens: [doc("t1", { x: 200, y: 300 }, { kind: "brazier" })],
      tiles: [doc("l1", { x: 0, y: 100 }, { kind: "campfire", magical: true, spellRank: 3, casterDc: 25 })],
    });
    const sources = fireSourcesOnScene(scene);
    expect(sources).toHaveLength(2);
    expect(sources.find((s) => s.tokenId === "t1")).toMatchObject({ kind: "brazier", sceneId: "scene1", magical: false, lit: true, position: { x: 200, y: 300 } });
    expect(sources.find((s) => s.tileId === "l1")).toMatchObject({ kind: "campfire", magical: true, spellRank: 3, casterDc: 25, lit: true });
  });
  it("picks up a warm torch-animation light token and ignores a blue one", () => {
    const scene = sceneWith({
      tokens: [
        doc("warm", { light: { dim: 20, bright: 10, color: "#ff8800", animation: { type: "torch" } } }),
        doc("blue", { light: { dim: 20, bright: 10, color: "#3366ff", animation: { type: "torch" } } }),
      ],
    });
    const sources = fireSourcesOnScene(scene);
    expect(sources.map((s) => s.tokenId)).toEqual(["warm"]);
    expect(sources[0]).toMatchObject({ kind: "torch", magical: false, lit: true });
  });
  it("a tagged source flagged lit:false is unlit, and a tagged token is not counted twice", () => {
    const scene = sceneWith({
      tokens: [doc("t1", { light: { dim: 20, bright: 10, color: "#ff8800", animation: { type: "torch" } } }, { kind: "brazier", lit: false })],
    });
    const sources = fireSourcesOnScene(scene);
    expect(sources).toHaveLength(1);
    expect(sources[0].lit).toBe(false);
  });
  it("reads spell-fire registrations stored on the scene", () => {
    const scene = sceneWith({ flags: { spellFires: [{ id: "sf1", regionId: "r1", position: { x: 500, y: 500 }, magical: true, spellRank: 2, casterDc: 22 }] } });
    expect(fireSourcesOnScene(scene)).toEqual([
      expect.objectContaining({ id: "spell:sf1", kind: "spellFire", magical: true, spellRank: 2, casterDc: 22, lit: true, regionId: "r1" }),
    ]);
  });
  it("only reads the scene it is given (another scene's torch is never seen)", () => {
    const other = sceneWith({ tokens: [doc("t9", {}, { kind: "torch" })] });
    const mine = sceneWith();
    expect(fireSourcesOnScene(mine)).toEqual([]);
    expect(fireSourcesOnScene(other)).toHaveLength(1);
    expect(fireSourcesOnScene(null)).toEqual([]);
  });
});

describe("registerSpellFire", () => {
  it("stores the registration on the scene and it reads back", async () => {
    const scene = sceneWith();
    const source = await registerSpellFire(scene, { regionId: "r7", position: { x: 100, y: 100 }, magical: true, spellRank: 4, casterDc: 30 });
    expect(source.id).toMatch(/^spell:/);
    expect(scene.setFlag).toHaveBeenCalledWith(MODULE_ID, "spellFires", expect.any(Array));
    expect(fireSourcesOnScene(scene)).toHaveLength(1);
  });
});

describe("fireSourcesInEmanation", () => {
  const src = (x, y, extra = {}) => ({ id: `s${x}-${y}`, kind: "torch", lit: true, magical: false, position: { x, y }, ...extra });
  const center = { x: 500, y: 500, width: 1, height: 1 };
  it("covers a fire at the 5 ft edge and not one at 10 ft", () => {
    const hits = fireSourcesInEmanation([src(600, 500), src(700, 500)], center, 5, GRID);
    expect(hits.map((s) => s.id)).toEqual(["s600-500"]);
  });
  it("counts a diagonal neighbour in a 5 ft emanation (squares, not feet-by-diagonal)", () => {
    expect(fireSourcesInEmanation([src(600, 600)], center, 5, GRID)).toHaveLength(1);
  });
  it("is footprint aware: a large creature's far edge reaches farther", () => {
    const big = { x: 500, y: 500, width: 3, height: 3 };
    expect(fireSourcesInEmanation([src(800, 600)], big, 5, GRID)).toHaveLength(1);
    expect(fireSourcesInEmanation([src(900, 600)], big, 5, GRID)).toHaveLength(0);
  });
  it("excludes unlit sources", () => {
    expect(fireSourcesInEmanation([src(600, 500, { lit: false })], center, 5, GRID)).toEqual([]);
  });
});

describe("extinguish", () => {
  it("turns a token light off and records restoreLight", async () => {
    const token = doc("t1", { light: { dim: 20, bright: 10, color: "#ff8800", animation: { type: "torch" } } }, { kind: "brazier" });
    const scene = sceneWith({ tokens: [token] });
    const [source] = fireSourcesOnScene(scene);
    const result = await extinguish(scene, source);
    expect(result.extinguished).toBe(true);
    const update = token.update.mock.calls[0][0];
    expect(update["light.dim"]).toBe(0);
    expect(update["light.bright"]).toBe(0);
    expect(update[`flags.${MODULE_ID}.fireSource`]).toMatchObject({ kind: "brazier", lit: false, restoreLight: { dim: 20, bright: 10 } });
  });
  it("marks a tagged tile unlit", async () => {
    const tile = doc("l1", {}, { kind: "campfire" });
    const scene = sceneWith({ tiles: [tile] });
    const [source] = fireSourcesOnScene(scene);
    expect((await extinguish(scene, source)).extinguished).toBe(true);
    expect(tile.update.mock.calls[0][0][`flags.${MODULE_ID}.fireSource`]).toMatchObject({ lit: false });
  });
  it("deletes a spell-fire region and drops its registration", async () => {
    const scene = sceneWith({ flags: { spellFires: [{ id: "sf1", regionId: "r1", position: { x: 0, y: 0 }, magical: true }] } });
    const [source] = fireSourcesOnScene(scene);
    expect((await extinguish(scene, source)).extinguished).toBe(true);
    expect(scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Region", ["r1"]);
    expect(fireSourcesOnScene(scene)).toEqual([]);
  });
  it("leaves a hazard untouched, with a note for the GM", async () => {
    const token = doc("h1", {}, { kind: "hazard" });
    const scene = sceneWith({ tokens: [token] });
    const [source] = fireSourcesOnScene(scene);
    const result = await extinguish(scene, source);
    expect(result.extinguished).toBe(false);
    expect(result.note).toMatch(/hazard/i);
    expect(token.update).not.toHaveBeenCalled();
  });
  it("never touches an unlit source", async () => {
    const token = doc("t1", {}, { kind: "torch", lit: false });
    const scene = sceneWith({ tokens: [token] });
    const [source] = fireSourcesOnScene(scene);
    expect((await extinguish(scene, source)).extinguished).toBe(false);
    expect(token.update).not.toHaveBeenCalled();
  });
  it("a failing update is reported, not thrown", async () => {
    const token = doc("t1", {}, { kind: "torch" });
    token.update = vi.fn(async () => { throw new Error("boom"); });
    const scene = sceneWith({ tokens: [token] });
    const [source] = fireSourcesOnScene(scene);
    const result = await extinguish(scene, source);
    expect(result).toMatchObject({ extinguished: false });
    expect(result.note).toMatch(/boom/);
  });
});

// #1592: the single-square helpers behind Drench's squareFeet variant.
describe("fire square helpers (#1592)", () => {
  const fire = (id, gx, gy, extra = {}) => ({ id, kind: "torch", magical: false, lit: true, position: { x: gx * 100, y: gy * 100 }, width: 1, height: 1, ...extra });
  const wisp = { x: 500, y: 500, width: 1, height: 1 };
  const cells = (sources, token = wisp) => fireSquaresNear(sources, token, GRID).map((c) => `${c.gx},${c.gy}`);

  it("isOversizedFire: non-magical and wider or taller than one cell", () => {
    expect(isOversizedFire(fire("a", 0, 0))).toBe(false);
    expect(isOversizedFire(fire("a", 0, 0, { width: 2, height: 2 }))).toBe(true);
    expect(isOversizedFire(fire("a", 0, 0, { height: 2 }))).toBe(true);
    expect(isOversizedFire(fire("a", 0, 0, { width: 2, height: 2, magical: true }))).toBe(false);
    expect(isOversizedFire({ position: { x: 0, y: 0 } })).toBe(false);
  });

  it("finds a fire in the own square and in each of the 8 adjacent squares, not 2 away", () => {
    expect(cells([fire("own", 5, 5)])).toEqual(["5,5"]);
    for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) {
      expect(cells([fire("n", 5 + dx, 5 + dy)]), `${dx},${dy}`).toEqual([`${5 + dx},${5 + dy}`]);
    }
    expect(cells([fire("far", 7, 5)])).toEqual([]);
    expect(cells([fire("far", 3, 3)])).toEqual([]);
  });

  it("returns the square's top-left pixel and its fires", () => {
    const f = fire("a", 6, 5);
    expect(fireSquaresNear([f], wisp, GRID)).toEqual([{ gx: 6, gy: 5, x: 600, y: 500, fires: [f] }]);
  });

  it("ranks by fire count, then the own square, then gy, gx", () => {
    const sources = [fire("a", 6, 5), fire("b", 6, 5), fire("c", 5, 5), fire("d", 4, 4), fire("e", 4, 5)];
    expect(cells(sources)).toEqual(["6,5", "5,5", "4,4", "4,5"]);
    expect(fireSquaresNear(sources, wisp, GRID)[0].fires).toHaveLength(2);
    expect(cells([fire("a", 4, 5), fire("b", 5, 5), fire("c", 6, 4)])).toEqual(["5,5", "6,4", "4,5"]);
  });

  it("excludes unlit and oversized non-magical sources; keeps a magical 2x2 on every covered cell", () => {
    expect(cells([fire("off", 5, 5, { lit: false })])).toEqual([]);
    expect(cells([fire("big", 5, 5, { width: 2, height: 2 })])).toEqual([]);
    expect(cells([fire("magic", 6, 5, { width: 2, height: 2, magical: true })])).toEqual(["6,5", "6,6"]);
  });

  it("a larger token's own cells and its one-square ring", () => {
    const big = { x: 500, y: 500, width: 2, height: 2 };
    expect(cells([fire("a", 6, 6)], big)).toEqual(["6,6"]);
    expect(cells([fire("a", 7, 7)], big)).toEqual(["7,7"]);
    expect(cells([fire("a", 8, 8)], big)).toEqual([]);
    expect(cells([fire("a", 4, 4)], big)).toEqual(["4,4"]);
  });

  it("fireSourcesInSquare: lit sources covering the cell, oversized ones included", () => {
    const small = fire("s", 5, 5);
    const big = fire("big", 4, 4, { width: 2, height: 2 });
    const off = fire("off", 5, 5, { lit: false });
    const elsewhere = fire("e", 6, 5);
    expect(fireSourcesInSquare([small, big, off, elsewhere], { gx: 5, gy: 5 }, { gridSize: 100 }).map((s) => s.id)).toEqual(["s", "big"]);
    expect(fireSourcesInSquare([small], { gx: 9, gy: 9 }, { gridSize: 100 })).toEqual([]);
  });
});

// #1978: a source records the caster who made it, and a scene flag records who controls it.
/**
 * A scene whose flag writes behave like Foundry's: `setFlag` merges an object value into the stored one (an array
 * value replaces it) and `update` honours a `-=key` path that deletes one key. A fake that simply overwrote the
 * flag would hide the fact that a merge cannot delete a controller record.
 */
function liveScene(opts = {}) {
  const scene = sceneWith(opts);
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  scene.setFlag = vi.fn(async (m, k, v) => {
    const prev = scene.flags[m]?.[k];
    scene.flags[m] = { ...(scene.flags[m] ?? {}), [k]: isObj(v) && isObj(prev) ? { ...prev, ...v } : v };
  });
  scene.update = vi.fn(async (changes) => {
    for (const [path, value] of Object.entries(changes)) {
      const m = path.match(/^flags\.([^.]+)\.([^.]+)\.-=(.+)$/);
      if (m && value === null) {
        const rest = { ...(scene.flags[m[1]]?.[m[2]] ?? {}) };
        delete rest[m[3]];
        scene.flags[m[1]] = { ...scene.flags[m[1]], [m[2]]: rest };
      }
    }
  });
  return scene;
}

describe("sources record their caster (#1978)", () => {
  it("a tagged token or tile carries the tag's casterActorUuid, from the plain flags object", () => {
    const scene = sceneWith({
      tokens: [doc("t1", {}, { kind: "brazier", magical: true, spellRank: 3, casterDc: 25, casterActorUuid: "Actor.mage1" })],
      tiles: [doc("l1", {}, { kind: "campfire" })],
    });
    const [token, tile] = fireSourcesOnScene(scene);
    expect(token.casterActorUuid).toBe("Actor.mage1");
    expect("casterActorUuid" in tile).toBe(false);
  });
  it("a live document carrying only getFlag (no plain flags) reads the same value", () => {
    const d = doc("t2", {});
    d.flags = {};
    d.getFlag = (m, k) => (m === MODULE_ID && k === "fireSource" ? { kind: "torch", casterActorUuid: "Scene.s1.Token.k1.Actor.k1" } : undefined);
    const [source] = fireSourcesOnScene(sceneWith({ tokens: [d] }));
    expect(source.casterActorUuid).toBe("Scene.s1.Token.k1.Actor.k1");
  });
  it("ignores a casterActorUuid that is not a non-empty string", () => {
    const scene = sceneWith({ tokens: [doc("t1", {}, { kind: "torch", casterActorUuid: 5 }), doc("t2", {}, { kind: "torch", casterActorUuid: "" })] });
    for (const s of fireSourcesOnScene(scene)) expect("casterActorUuid" in s).toBe(false);
  });
  it("a registered spell fire round-trips the caster through the scene flag", async () => {
    const scene = liveScene();
    const source = await registerSpellFire(scene, { position: { x: 100, y: 100 }, magical: true, spellRank: 4, casterDc: 30, casterActorUuid: "Actor.mage1" });
    expect(source.casterActorUuid).toBe("Actor.mage1");
    expect(scene.getFlag(MODULE_ID, "spellFires")[0].casterActorUuid).toBe("Actor.mage1");
    expect(fireSourcesOnScene(scene)[0].casterActorUuid).toBe("Actor.mage1");
  });
  it("a registered spell fire with no caster has no field, and a stored record of the older shape still reads", async () => {
    const scene = liveScene({ flags: { spellFires: [{ id: "old", position: { x: 0, y: 0 }, magical: true, spellRank: 2, casterDc: 20 }] } });
    expect("casterActorUuid" in fireSourcesOnScene(scene)[0]).toBe(false);
    const source = await registerSpellFire(scene, { position: { x: 0, y: 0 } });
    expect("casterActorUuid" in source).toBe(false);
  });
});

describe("fire controllers (#1978)", () => {
  const record = { controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 3 };
  it("setFireController then fireControllerOf returns the record; another source is unaffected", async () => {
    const scene = liveScene();
    await setFireController(scene, "spell:a", record);
    expect(fireControllerOf(scene, "spell:a")).toEqual(record);
    expect(fireControllerOf(scene, "spell:b")).toBeNull();
    await setFireController(scene, "token:t1", { ...record, since: 4 });
    expect(fireControllerOf(scene, "spell:a")).toEqual(record);
    expect(fireControllerOf(scene, "token:t1").since).toBe(4);
  });
  it("reads null with no flag, a null scene or a malformed flag", () => {
    expect(fireControllerOf(liveScene(), "spell:a")).toBeNull();
    expect(fireControllerOf(null, "spell:a")).toBeNull();
    expect(fireControllerOf(liveScene({ flags: { fireControllers: "junk" } }), "spell:a")).toBeNull();
  });
  it("clearFireController removes only that source's record (a merging setFlag could not)", async () => {
    const scene = liveScene();
    await setFireController(scene, "spell:a", record);
    await setFireController(scene, "spell:b", record);
    await clearFireController(scene, "spell:a");
    expect(fireControllerOf(scene, "spell:a")).toBeNull();
    expect(fireControllerOf(scene, "spell:b")).toEqual(record);
  });
  it("clearFireController does nothing and does not throw when there is no record", async () => {
    const scene = liveScene();
    await expect(clearFireController(scene, "spell:zzz")).resolves.toBeUndefined();
    expect(scene.update).not.toHaveBeenCalled();
  });
  it("extinguishing a controlled source clears its record", async () => {
    const scene = liveScene({ flags: { spellFires: [{ id: "sf1", regionId: "r1", position: { x: 0, y: 0 }, magical: true }] } });
    const [source] = fireSourcesOnScene(scene);
    await setFireController(scene, source.id, record);
    expect((await extinguish(scene, source)).extinguished).toBe(true);
    expect(fireControllerOf(scene, source.id)).toBeNull();
  });
  it("extinguishing a tagged token clears its record; one that fails to extinguish keeps it", async () => {
    const scene = liveScene({ tokens: [doc("t1", {}, { kind: "brazier", magical: true })] });
    const [source] = fireSourcesOnScene(scene);
    await setFireController(scene, source.id, record);
    scene.tokens.get("t1").update.mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await extinguish(scene, source)).extinguished).toBe(false);
    expect(fireControllerOf(scene, source.id)).toEqual(record);
    expect((await extinguish(scene, source)).extinguished).toBe(true);
    expect(fireControllerOf(scene, source.id)).toBeNull();
  });
  it("a failing clear never makes extinguish throw or lose its success", async () => {
    const scene = liveScene({ flags: { spellFires: [{ id: "sf1", position: { x: 0, y: 0 }, magical: true }] } });
    const [source] = fireSourcesOnScene(scene);
    await setFireController(scene, source.id, record);
    scene.update.mockRejectedValueOnce(new Error("locked"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await extinguish(scene, source)).extinguished).toBe(true);
  });
});
