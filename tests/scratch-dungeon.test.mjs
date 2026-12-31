// #4177: module.api.testing: build, descend and delete a scratch dungeon. The safety rules matter most: a delete touches only what the scratch hook made.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  createScratchDungeonApi, isScratchScene, SCRATCH_PREFIX, MAX_SCRATCH_LEVELS, MAX_SCRATCH_ROOMS, MAX_SCRATCH_DUNGEONS,
} from "../scripts/scratch-dungeon.mjs";
import { useStairs } from "../scripts/dungeon-stairs.mjs";
import { levelChain, chainWithOrphans, withGoalResolved } from "../scripts/dungeon-levels.mjs";
import { explainRequestRefusal, isAuthorizedRequest, canRelayRoomFeature, WIDENED_ACTIONS } from "../scripts/dungeon-permissions.mjs";

vi.mock("../scripts/ui/dungeon-app.mjs", () => ({ startDungeonRun: vi.fn() }));
vi.mock("../scripts/dungeon-scene.mjs", () => ({ placePartyNearCell: vi.fn() }));

const MODULE_ID = "pf2e-dungeon-crawl";

// LIVE shape: a Collection has .contents, .size, .get and iterates; a document has flags AND getFlag/setFlag.
function coll(items = []) {
  const c = {
    contents: items,
    get size() { return c.contents.length; },
    get: (id) => c.contents.find((i) => i.id === id),
    [Symbol.iterator]: () => c.contents[Symbol.iterator](),
  };
  return c;
}
const flagsOf = (flags = {}) => ({
  flags,
  getFlag: (m, k) => flags?.[m]?.[k],
  setFlag: vi.fn(async function (m, k, v) { (flags[m] ??= {})[k] = v; return this; }),
});

let W; // the world
function mkActor(id, type = "npc", over = {}) {
  const a = { id, name: id, type, delete: vi.fn(async () => { W.actors.contents = W.actors.contents.filter((x) => x !== a); }), ...over };
  return a;
}
function mkToken(id, actorId, flags = {}) {
  return { id, actorId, ...flagsOf({ [MODULE_ID]: flags }) };
}
function mkScene(id, name, { scratch = null, tokens = [], extra = {} } = {}) {
  const flags = { [MODULE_ID]: { ...(scratch ? { scratch } : {}), ...extra } };
  const s = { id, name, tokens: coll(tokens), ...flagsOf(flags), activate: vi.fn(), delete: vi.fn(async () => { W.scenes.contents = W.scenes.contents.filter((x) => x !== s); }) };
  return s;
}
function mkCombat(id, sceneId) {
  const c = { id, scene: { id: sceneId }, delete: vi.fn(async () => { W.combats.contents = W.combats.contents.filter((x) => x !== c); }) };
  return c;
}

function freshWorld() {
  W = { scenes: coll([]), actors: coll([]), combats: coll([]), runs: {}, isGM: true };
  globalThis.game = {
    user: { get isGM() { return W.isGM; } },
    get scenes() { return W.scenes; }, get actors() { return W.actors; }, get combats() { return W.combats; },
    settings: { set: vi.fn(async () => { throw new Error("a caller must never write settings"); }) },
  };
  globalThis.foundry = { utils: { randomID: () => `id${++W.n}` } };
  W.n = 0;
}

// The scratch builder: what startDungeonRun does for a scratch run: a flagged scene, a run entry, tokens and the actors behind them.
function makeDeps(over = {}) {
  const abandon = vi.fn(async ({ sceneId }) => { delete W.runs[sceneId]; });
  const build = vi.fn(async (args) => {
    const runId = args.scratch.runId;
    const sceneId = `S${++W.n}`;
    const npc = mkActor(`npc-${sceneId}`);
    const hazard = mkActor(`haz-${sceneId}`, "hazard", { name: "Made-Up Door Snare" });
    W.actors.contents.push(npc, hazard);
    const scene = mkScene(sceneId, `zz-scratch ${runId}`, {
      scratch: { runId, createdAt: 1, actorIds: [] },
      tokens: [mkToken(`t-${sceneId}-1`, npc.id), mkToken(`t-${sceneId}-2`, hazard.id, { trapHazard: true, dungeonSlot: "room-1", trapDoorWallId: "w1" }), mkToken(`t-${sceneId}-3`, "pc1")],
    });
    W.scenes.contents.push(scene);
    W.runs[sceneId] = {
      seed: args.seed ?? "final-seed", scratch: { ...args.scratch },
      levels: args.levelCount > 1 || args.level ? { levelIndex: args.level?.levelIndex ?? 0, levelCount: args.levelCount, parentSceneId: args.level?.parentSceneId ?? null, childSceneId: null, originSceneId: null, goalResolved: false, roomCount: args.roomCount } : null,
      requiredRemainder: args.requiredCreatures?.length ? [...args.requiredCreatures] : [],
    };
    return scene;
  });
  const stairsDeps = () => ({
    getRunState: (id) => W.runs[id] ?? null,
    getScene: (id) => W.scenes.get(id) ?? null,
    startDungeonRun: build,
    setChildScene: async (id, child) => { W.runs[id].levels.childSceneId = child; },
    placePartyNearCell: vi.fn(async () => {}),
    activateScene: vi.fn(async () => {}),
    partyMembers: () => [],
    notify: vi.fn(), info: vi.fn(), localize: (k) => k,
  });
  const deps = {
    startDungeonRun: build,
    useStairs,
    defaultStairsDeps: stairsDeps,
    getRunState: (id) => W.runs[id] ?? null,
    replaceRunState: vi.fn(async (id, st) => { W.runs[id] = st; }),
    getAllRunStates: () => W.runs,
    abandonRun: abandon,
    withGoalResolved, levelChain, chainWithOrphans,
    loadTrapPlacementTable: vi.fn(async () => {}),
    placementFor: vi.fn(({ name }) => (name === "Made-Up Door Snare" ? { tag: "door" } : null)),
    triggerOf: vi.fn(() => "open"),
    forcedReportOf: vi.fn(() => ({ forced: false, forcedReason: "no room had a door site" })),
    randomID: () => `r${++W.n}`,
    ...over,
  };
  deps._build = build;
  return deps;
}

// A world that holds real things the hook must never touch.
function addRealWorld() {
  const pc = mkActor("pc1", "character");
  const realNpc = mkActor("real-npc");
  const real = mkScene("REAL", "Dungeon Crawl", { extra: { role: "dungeon-run" }, tokens: [mkToken("rt1", realNpc.id), mkToken("rt2", pc.id)] });
  const enc = mkScene("ENC", "Encounter Hall", { extra: { encounterScene: true } });
  W.actors.contents.push(pc, realNpc);
  W.scenes.contents.push(real, enc);
  W.runs.REAL = { seed: "real", levels: null };
  const realCombats = [1, 2, 3, 4, 5].map((i) => mkCombat(`rc${i}`, i % 2 ? "REAL" : "ENC"));
  W.combats.contents.push(...realCombats);
  return { pc, realNpc, real, enc, realCombats };
}

beforeEach(freshWorld);

describe("isScratchScene (#4177)", () => {
  it("is true only for the flag AND the prefix, in the live document shape and the plain object shape", () => {
    const scratch = { runId: "r1", actorIds: [] };
    expect(isScratchScene(mkScene("a", "zz-scratch r1", { scratch }))).toBe(true);
    expect(isScratchScene({ name: "zz-scratch r1", flags: { [MODULE_ID]: { scratch } } })).toBe(true);
    expect(isScratchScene(mkScene("b", "zz-scratch r1"))).toBe(false); // prefix only
    expect(isScratchScene(mkScene("c", "Dungeon Crawl", { scratch }))).toBe(false); // flag only
    expect(isScratchScene({ name: "zz-scratch r1", flags: { [MODULE_ID]: { scratch: true } } })).toBe(false); // a flag with no runId
    expect(isScratchScene({ name: "Dungeon Crawl", flags: {} })).toBe(false);
    expect(isScratchScene(null)).toBe(false);
    expect(SCRATCH_PREFIX).toBe("zz-scratch");
    expect([MAX_SCRATCH_LEVELS, MAX_SCRATCH_ROOMS, MAX_SCRATCH_DUNGEONS]).toEqual([3, 12, 2]);
  });
});

describe("gates and caps (#4177)", () => {
  it("every function throws for a non-GM and touches nothing", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    W.isGM = false;
    await expect(api.startDungeon({})).rejects.toThrow(/GM/);
    await expect(api.descendDungeon("x")).rejects.toThrow(/GM/);
    await expect(api.deleteScratchDungeon("x")).rejects.toThrow(/GM/);
    expect(deps._build).not.toHaveBeenCalled();
  });
  it("levelCount 4, roomCount 13, roomCount 1 and non-integers throw before startDungeonRun", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    for (const bad of [{ levelCount: 4 }, { roomCount: 13 }, { roomCount: 1 }, { levelCount: 0 }, { levelCount: 1.5 }, { roomCount: "x" }]) {
      await expect(api.startDungeon(bad), JSON.stringify(bad)).rejects.toThrow();
    }
    expect(deps._build).not.toHaveBeenCalled();
    expect(W.scenes.size).toBe(0);
  });
  it("a third scratch dungeon (distinct runIds, any number of levels) throws before startDungeonRun", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    await api.startDungeon({ levelCount: 2 });
    await api.startDungeon({});
    deps._build.mockClear();
    await expect(api.startDungeon({})).rejects.toThrow(/at most 2/);
    expect(deps._build).not.toHaveBeenCalled();
  });
  it("two racing calls with one dungeon present do not exceed 2", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    await api.startDungeon({});
    const results = await Promise.allSettled([api.startDungeon({}), api.startDungeon({})]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const runIds = new Set(W.scenes.contents.map((s) => s.flags[MODULE_ID].scratch.runId));
    expect(runIds.size).toBe(2);
  });
  it("a failed build frees its slot", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    deps._build.mockRejectedValueOnce(new Error("boom"));
    await expect(api.startDungeon({})).rejects.toThrow("boom");
    await api.startDungeon({});
    await api.startDungeon({});
    expect(W.scenes.size).toBe(2);
  });
  it("a forceTrap with no `on` row throws before any scene exists; one with a row is passed through; the table is loaded first", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    await expect(api.startDungeon({ forceTrap: { name: "No Such Trap" } })).rejects.toThrow(/on.*row|no row/i);
    await expect(api.startDungeon({ forceTrap: {} })).rejects.toThrow();
    expect(deps._build).not.toHaveBeenCalled();
    expect(W.scenes.size).toBe(0);
    await api.startDungeon({ forceTrap: { name: "Made-Up Door Snare" } });
    expect(deps.loadTrapPlacementTable).toHaveBeenCalled();
    expect(deps._build.mock.calls[0][0].scratch.forceTrap).toEqual({ name: "Made-Up Door Snare" });
  });
});

describe("startDungeon (#4177)", () => {
  it("builds through startDungeonRun with a scratch option; no activation, no combat; returns the traps read back and the combat counts", async () => {
    const { realCombats } = addRealWorld();
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const out = await api.startDungeon({ seed: "abc", levelCount: 2, roomCount: 4, requiredEnemies: ["Made-Up Ogre"], difficulty: "moderate", environment: "cave", forceTrap: { name: "Made-Up Door Snare" } });
    const arg = deps._build.mock.calls[0][0];
    expect(arg).toMatchObject({ roomCount: 4, levelCount: 2, seed: "abc", difficulty: "moderate", environment: "cave", requiredCreatures: ["Made-Up Ogre"], hostUserId: null });
    expect(arg.scratch.runId).toMatch(/^r\d+$/);
    expect(out).toMatchObject({ runId: arg.scratch.runId, levels: 2, seed: "abc", combatsBefore: 5, combatsAfter: 5 });
    expect(out.sceneId).toBe(W.scenes.contents.at(-1).id);
    expect(out.traps).toEqual([{ slot: "room-1", name: "Made-Up Door Snare", placement: "door", trigger: "open", trapDoorWallId: "w1" }]);
    expect(W.scenes.contents.every((s) => s.activate.mock.calls.length === 0)).toBe(true);
    expect(W.combats.contents).toEqual(realCombats);
    expect(game.settings.set).not.toHaveBeenCalled();
  });
  it("fulfillCustomizations is false unless literally true; a truthy string does not opt in", async () => {
    const deps = makeDeps();
    await createScratchDungeonApi(deps).startDungeon({ fulfillCustomizations: "yes" });
    expect(deps._build.mock.calls[0][0].scratch.fulfillCustomizations).toBe(false);
  });
  it("fulfillCustomizations defaults to false and is passed through only when true; a child inherits it", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    await api.startDungeon({ levelCount: 2 });
    expect(deps._build.mock.calls[0][0].scratch.fulfillCustomizations).toBe(false);
    const on = await api.startDungeon({ levelCount: 2, fulfillCustomizations: true });
    expect(deps._build.mock.calls[1][0].scratch.fulfillCustomizations).toBe(true);
    await api.descendDungeon(on.sceneId);
    expect(deps._build.mock.calls[2][0].scratch.fulfillCustomizations).toBe(true);
  });
  it("records the new non-party actors with a token in the scene; the pre-existing actors and a party character with a token there are not recorded", async () => {
    addRealWorld();
    const api = createScratchDungeonApi(makeDeps());
    const out = await api.startDungeon({});
    const scene = W.scenes.get(out.sceneId);
    const recorded = scene.flags[MODULE_ID].scratch.actorIds;
    expect(recorded.sort()).toEqual([`haz-${out.sceneId}`, `npc-${out.sceneId}`].sort());
    expect(recorded).not.toContain("pc1");
    expect(recorded).not.toContain("real-npc");
  });
  it("a character or party actor created during the build with a token there is never recorded", async () => {
    const deps = makeDeps();
    const inner = deps.startDungeonRun;
    deps.startDungeonRun = async (args) => {
      const scene = await inner(args);
      const pc = mkActor("new-pc", "character");
      const party = mkActor("new-party", "party");
      W.actors.contents.push(pc, party);
      scene.tokens.contents.push(mkToken("tp1", pc.id), mkToken("tp2", party.id));
      return scene;
    };
    const out = await createScratchDungeonApi(deps).startDungeon({});
    const recorded = W.scenes.get(out.sceneId).flags[MODULE_ID].scratch.actorIds;
    expect(recorded).not.toContain("new-pc");
    expect(recorded).not.toContain("new-party");
    expect(recorded).toHaveLength(2);
  });
  it("works over plain arrays as well as Collections", async () => {
    const api = createScratchDungeonApi(makeDeps());
    const out = await api.startDungeon({});
    // the same world seen as plain arrays (some test stubs and older paths)
    Object.defineProperty(globalThis.game, "scenes", { get: () => ({ get: (id) => W.scenes.contents.find((x) => x.id === id), ...Object.fromEntries([]), [Symbol.iterator]: () => W.scenes.contents[Symbol.iterator]() }), configurable: true });
    Object.defineProperty(globalThis.game, "combats", { get: () => W.combats.contents, configurable: true });
    const again = await api.startDungeon({});
    expect(again.sceneId).not.toBe(out.sceneId);
  });
});

describe("descendDungeon (#4177)", () => {
  it("refuses a non-scratch scene, a missing scene and a scene with no run, building nothing", async () => {
    addRealWorld();
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    await expect(api.descendDungeon("REAL")).rejects.toThrow(/scratch/i);
    await expect(api.descendDungeon("ENC")).rejects.toThrow(/scratch/i);
    await expect(api.descendDungeon("nope")).rejects.toThrow();
    const lone = mkScene("L", "zz-scratch rx", { scratch: { runId: "rx", actorIds: [] } });
    W.scenes.contents.push(lone);
    await expect(api.descendDungeon("L")).rejects.toThrow(/run/i);
    expect(deps._build).not.toHaveBeenCalled();
  });
  it("marks goalResolved, builds the child with the parent's scratch (runId, forceTrap) and the carried remainder, activates and places nothing, records the child's actors on its own flag", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const top = await api.startDungeon({ levelCount: 2, forceTrap: { name: "Made-Up Door Snare" }, requiredEnemies: ["Made-Up Ogre"] });
    const stairs = deps.defaultStairsDeps();
    deps.defaultStairsDeps = () => stairs;
    const res = await api.descendDungeon(top.sceneId);
    expect(W.runs[top.sceneId].levels.goalResolved).toBe(true);
    const childArgs = deps._build.mock.calls.at(-1)[0];
    expect(childArgs.scratch).toEqual({ runId: top.runId, forceTrap: { name: "Made-Up Door Snare" }, fulfillCustomizations: false });
    expect(childArgs.requiredCreatures).toEqual(["Made-Up Ogre"]);
    expect(childArgs.level).toMatchObject({ levelIndex: 1, parentSceneId: top.sceneId });
    expect(stairs.placePartyNearCell).not.toHaveBeenCalled();
    expect(stairs.activateScene).not.toHaveBeenCalled();
    expect(res).toMatchObject({ status: "built", requiredRemainder: ["Made-Up Ogre"] });
    const child = W.scenes.get(res.sceneId);
    expect(child.flags[MODULE_ID].scratch.actorIds.sort()).toEqual([`haz-${child.id}`, `npc-${child.id}`].sort());
    expect(W.scenes.get(top.sceneId).flags[MODULE_ID].scratch.actorIds).not.toContain(`npc-${child.id}`);
  });
  it("descending twice returns the existing child and builds no second one", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const top = await api.startDungeon({ levelCount: 2 });
    const first = await api.descendDungeon(top.sceneId);
    const built = deps._build.mock.calls.length;
    const second = await api.descendDungeon(top.sceneId);
    expect(deps._build.mock.calls.length).toBe(built);
    expect(second.sceneId).toBe(first.sceneId);
    expect(second.status).toBe("exists");
  });
  it("a single-level dungeon has no stairs down: a locked status, nothing built", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const top = await api.startDungeon({});
    const before = deps._build.mock.calls.length;
    expect((await api.descendDungeon(top.sceneId)).status).toBe("locked");
    expect(deps._build.mock.calls.length).toBe(before);
  });
});

describe("setRunCompleted (#4424)", () => {
  const members = [{ id: "c1", type: "character", ownership: { p: 3 } }];
  const player = { id: "p", isGM: false };
  /** A scratch scene with a run (no `completed` key, as a hosted run starts), plus other runs: one completed, one without the key. */
  function setup() {
    const deps = makeDeps();
    const scene = mkScene("S1", "zz-scratch r1", { scratch: { runId: "r1", createdAt: 1, actorIds: [] } });
    W.scenes.contents.push(scene);
    W.runs.S1 = { hostUserId: "h", rooms: {}, levels: null };
    W.runs.OTHER1 = { hostUserId: "o", completed: true, rooms: { a: 1 } };
    W.runs.OTHER2 = { hostUserId: "o2", rooms: { b: 2 } };
    return { deps, api: createScratchDungeonApi(deps) };
  }
  it.each([
    ["not the GM", (w) => { W.isGM = false; }, "S1", true, /GM/],
    ["an unknown scene id", () => {}, "nope", true, /scratch/],
    ["a real scene (no scratch flag)", () => { W.scenes.contents.push(mkScene("REAL", "Dungeon Crawl")); W.runs.REAL = { hostUserId: "x" }; }, "REAL", true, /scratch/],
    ["the flag without the zz-scratch prefix", () => { W.scenes.contents.push(mkScene("F", "Dungeon Crawl", { scratch: { runId: "rf", actorIds: [] } })); W.runs.F = { hostUserId: "x" }; }, "F", true, /scratch/],
    ["the prefix without the flag", () => { W.scenes.contents.push(mkScene("P", "zz-scratch lookalike")); W.runs.P = { hostUserId: "x" }; }, "P", true, /scratch/],
    ["a scratch scene with no run", () => { W.scenes.contents.push(mkScene("L", "zz-scratch rl", { scratch: { runId: "rl", actorIds: [] } })); }, "L", true, /no run/],
    ["completed of \"true\"", () => {}, "S1", "true", /boolean/],
    ["completed of 1", () => {}, "S1", 1, /boolean/],
    ["completed undefined", () => {}, "S1", undefined, /boolean/],
    ["completed null", () => {}, "S1", null, /boolean/],
  ])("refuses %s and writes nothing", async (_n, arrange, sceneId, completed, re) => {
    const { deps, api } = setup();
    arrange();
    await expect(api.setRunCompleted(sceneId, completed)).rejects.toThrow(re);
    expect(deps.replaceRunState).not.toHaveBeenCalled();
    expect(W.runs.S1.completed).toBeUndefined();
  });
  it("true on a run with no completed key writes once and reports was:false; false keeps the key; a second false is a no-op in effect", async () => {
    const { deps, api } = setup();
    const t = await api.setRunCompleted("S1", true);
    expect(t).toEqual({ ok: true, sceneId: "S1", completed: true, was: false, otherRunsUntouched: true });
    expect(deps.replaceRunState).toHaveBeenCalledTimes(1);
    expect(deps.replaceRunState).toHaveBeenCalledWith("S1", { hostUserId: "h", rooms: {}, levels: null, completed: true });
    const f = await api.setRunCompleted("S1", false);
    expect(f).toMatchObject({ completed: false, was: true });
    expect("completed" in W.runs.S1).toBe(true);
    expect(W.runs.S1.completed).toBe(false);
    const again = await api.setRunCompleted("S1", false);
    expect(again).toMatchObject({ was: false });
    expect(W.runs.S1).toEqual({ hostUserId: "h", rooms: {}, levels: null, completed: false });
  });
  it("clears a run that the real goal path completed (completed: true)", async () => {
    const { api } = setup();
    W.runs.S1.completed = true;
    expect(await api.setRunCompleted("S1", false)).toMatchObject({ was: true, completed: false });
    expect(W.runs.S1.completed).toBe(false);
  });
  it("leaves every other run byte-identical, including a real run and a run with no completed key, and reports it", async () => {
    const { api } = setup();
    addRealWorld();
    const before = JSON.stringify({ REAL: W.runs.REAL, OTHER1: W.runs.OTHER1, OTHER2: W.runs.OTHER2 });
    const r = await api.setRunCompleted("S1", true);
    expect(JSON.stringify({ REAL: W.runs.REAL, OTHER1: W.runs.OTHER1, OTHER2: W.runs.OTHER2 })).toBe(before);
    expect(r.otherRunsUntouched).toBe(true);
  });
  it("reports otherRunsUntouched: false when the write clobbers another run's entry", async () => {
    const { deps, api } = setup();
    deps.replaceRunState.mockImplementation(async (id, st) => { W.runs[id] = st; W.runs.OTHER2 = { clobbered: true }; });
    expect((await api.setRunCompleted("S1", true)).otherRunsUntouched).toBe(false);
  });
  it("after true a widened action is refused with runComplete and after false it is allowed again", async () => {
    const { api } = setup();
    const allowed = (run) => isAuthorizedRequest("roomFeatureInteract", "p", run, { ownsPartyCharacter: canRelayRoomFeature({ ...player, active: true }, members) });
    expect(WIDENED_ACTIONS.has("roomFeatureInteract")).toBe(true);
    expect(allowed(W.runs.S1)).toBe(true);
    await api.setRunCompleted("S1", true);
    expect(allowed(W.runs.S1)).toBe(false);
    expect(explainRequestRefusal("roomFeatureInteract", player, W.runs.S1, members)).toBe("runComplete");
    await api.setRunCompleted("S1", false);
    expect(allowed(W.runs.S1)).toBe(true);
    expect(explainRequestRefusal("roomFeatureInteract", player, W.runs.S1, members)).toBeNull();
  });
  it("runs inside track(): a second call made while the first awaits replaceRunState starts after it", async () => {
    const { deps, api } = setup();
    const order = [];
    let release;
    deps.replaceRunState.mockImplementationOnce(async (id, st) => { order.push("w1 start"); await new Promise((r) => { release = r; }); W.runs[id] = st; order.push("w1 end"); });
    const first = api.setRunCompleted("S1", true);
    await new Promise((r) => setTimeout(r, 0));
    const second = api.setRunCompleted("S1", false);
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(["w1 start"]);
    release();
    await first;
    await second;
    expect(order).toEqual(["w1 start", "w1 end"]);
    expect(W.runs.S1.completed).toBe(false);
  });
  it("a delete of the same run waits for a write in flight (it runs under track)", async () => {
    const { deps, api } = setup();
    const top = await api.startDungeon({});
    let release;
    deps.replaceRunState.mockImplementationOnce(async (id, st) => { await new Promise((r) => { release = r; }); W.runs[id] = st; });
    const write = api.setRunCompleted(top.sceneId, true);
    await new Promise((r) => setTimeout(r, 0));
    const del = api.deleteScratchDungeon(top.sceneId);
    await new Promise((r) => setTimeout(r, 10));
    expect(W.runs[top.sceneId]).toBeDefined(); // the delete has not abandoned the run while the write is pending
    release();
    await write;
    await del;
    expect(W.runs[top.sceneId]).toBeUndefined();
  });
  it("a delete that has begun refuses it (the run is being deleted)", async () => {
    const { api } = setup();
    const top = await api.startDungeon({});
    const del = api.deleteScratchDungeon(top.sceneId);
    await expect(api.setRunCompleted(top.sceneId, true)).rejects.toThrow(/deleted|not a scratch|no run/);
    await del;
  });
  it("deleting a completed scratch dungeon takes its run entry with it (nothing left marked completed)", async () => {
    const { api } = setup();
    const top = await api.startDungeon({});
    await api.setRunCompleted(top.sceneId, true);
    expect(W.runs[top.sceneId].completed).toBe(true);
    await api.deleteScratchDungeon(top.sceneId);
    expect(W.runs[top.sceneId]).toBeUndefined();
  });
});

describe("deleteScratchDungeon (#4177)", () => {
  const noDeletes = (...things) => {
    for (const t of things.flat()) expect(t.delete, t.id).not.toHaveBeenCalled();
  };
  it("throws for a flag-only scene, a prefix-only scene, a real dungeon scene and an encounter scene, deleting nothing", async () => {
    const real = addRealWorld();
    const flagOnly = mkScene("F", "Dungeon Crawl", { scratch: { runId: "rf", actorIds: ["real-npc"] } });
    const prefixOnly = mkScene("P", "zz-scratch rp");
    W.scenes.contents.push(flagOnly, prefixOnly);
    const api = createScratchDungeonApi(makeDeps());
    for (const id of ["F", "P", "REAL", "ENC", "missing"]) await expect(api.deleteScratchDungeon(id), id).rejects.toThrow();
    noDeletes(W.scenes.contents, W.actors.contents, W.combats.contents, real.realCombats);
    expect(W.runs.REAL).toBeTruthy();
  });
  it("a two-level chain: abandons both run entries first, deletes only recorded actors (a missing id skipped, an actor with a token outside the chain and a party character kept), only the chain's combats, scenes deepest first", async () => {
    const real = addRealWorld();
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const top = await api.startDungeon({ levelCount: 2 });
    const res = await api.descendDungeon(top.sceneId);
    const child = W.scenes.get(res.sceneId);
    const topScene = W.scenes.get(top.sceneId);
    // a recorded actor that ALSO has a token on a real scene is kept; a recorded id that no longer exists is skipped; a party character recorded by mistake is kept
    const shared = mkActor("shared-npc");
    W.actors.contents.push(shared);
    real.real.tokens.contents.push(mkToken("rt-shared", shared.id));
    topScene.flags[MODULE_ID].scratch.actorIds.push(shared.id, "gone-actor", "pc1");
    const chainCombats = [mkCombat("sc1", top.sceneId), mkCombat("sc2", child.id)];
    W.combats.contents.push(...chainCombats);
    const order = [];
    const abandon = deps.abandonRun;
    deps.abandonRun = vi.fn(async (a) => { order.push(`abandon ${a.sceneId}`); return abandon(a); });
    for (const s of [topScene, child]) { const d = s.delete; s.delete = vi.fn(async () => { order.push(`scene ${s.id}`); return d(); }); }
    const res2 = await api.deleteScratchDungeon(top.sceneId);
    expect(order.indexOf(`abandon ${top.sceneId}`)).toBeLessThan(order.indexOf(`scene ${child.id}`));
    expect(order.indexOf(`abandon ${child.id}`)).toBeLessThan(order.indexOf(`scene ${child.id}`));
    expect(order.filter((o) => o.startsWith("scene "))).toEqual([`scene ${child.id}`, `scene ${top.sceneId}`]); // deepest first
    expect(W.scenes.contents.map((s) => s.id).sort()).toEqual(["ENC", "REAL"]);
    expect(W.actors.contents.map((a) => a.id).sort()).toEqual(["pc1", "real-npc", "shared-npc"]);
    expect(res2.deletedActors.sort()).toEqual([`haz-${top.sceneId}`, `haz-${child.id}`, `npc-${top.sceneId}`, `npc-${child.id}`].sort());
    expect(W.combats.contents).toEqual(real.realCombats);
    noDeletes(real.realCombats, real.real, real.enc, real.pc, real.realNpc, shared);
    expect(res2).toMatchObject({ combatsBefore: 5 + 2, combatsAfter: 5 });
    expect(W.runs.REAL).toBeTruthy();
    expect(Object.keys(W.runs)).toEqual(["REAL"]);
  });
  it("an actor nobody recorded survives even when it has no token anywhere; a recorded character with no token elsewhere survives too", async () => {
    addRealWorld();
    const loose = mkActor("loose-real-actor");
    const recordedPc = mkActor("recorded-pc", "character");
    W.actors.contents.push(loose, recordedPc);
    const api = createScratchDungeonApi(makeDeps());
    const top = await api.startDungeon({});
    W.scenes.get(top.sceneId).flags[MODULE_ID].scratch.actorIds.push("recorded-pc");
    const res = await api.deleteScratchDungeon(top.sceneId);
    expect(loose.delete).not.toHaveBeenCalled();
    expect(recordedPc.delete).not.toHaveBeenCalled();
    expect(res.keptActors).toContain("recorded-pc");
  });
  it("the #4145 case: a delete with 5 combats on other scenes leaves all 5", async () => {
    const real = addRealWorld();
    const api = createScratchDungeonApi(makeDeps());
    const top = await api.startDungeon({});
    await api.deleteScratchDungeon(top.sceneId);
    expect(W.combats.size).toBe(5);
    noDeletes(real.realCombats);
  });
  it("combats held with a sceneId (not scene.id) are matched too; an array world works", async () => {
    const api = createScratchDungeonApi(makeDeps());
    const top = await api.startDungeon({});
    const c = { id: "byid", sceneId: top.sceneId, delete: vi.fn(async () => { W.combats.contents = W.combats.contents.filter((x) => x !== c); }) };
    W.combats.contents.push(c);
    await api.deleteScratchDungeon(top.sceneId);
    expect(c.delete).toHaveBeenCalledTimes(1);
  });
  it("never reaches teardown or the loose-actor sweep: the leaf accepts no such collaborator and writes no setting", async () => {
    const api = createScratchDungeonApi(makeDeps());
    const top = await api.startDungeon({});
    await api.deleteScratchDungeon(top.sceneId);
    expect(game.settings.set).not.toHaveBeenCalled();
    const src = readFileSync(new URL("../scripts/scratch-dungeon.mjs", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const banned of ["teardownDungeonRun", "teardownDungeonChain", "sweepLooseNpcActors", "settings.set", "scene.activate", ".activate("]) expect(src, banned).not.toContain(banned);
    expect(src).not.toMatch(/^\s*import /m);
  });
  it("a run entry of a scratch scene deleted by hand does not stop the rest being deleted", async () => {
    const api = createScratchDungeonApi(makeDeps());
    const top = await api.startDungeon({ levelCount: 2 });
    const res = await api.descendDungeon(top.sceneId);
    delete W.runs[top.sceneId];
    await api.deleteScratchDungeon(res.sceneId);
    expect(W.scenes.size).toBe(0);
  });
});

describe("forced trap report (#4177 remainder): never silent", () => {
  it("startDungeon returns forced and forcedReason from the report when a trap is forced; none when nothing is forced", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const out = await api.startDungeon({ forceTrap: { name: "Made-Up Door Snare" } });
    expect(out.forced).toBe(false);
    expect(out.forcedReason).toBe("no room had a door site");
    expect(deps.forcedReportOf).toHaveBeenCalledTimes(1);
    expect(deps.forcedReportOf.mock.calls[0][1]).toEqual({ name: "Made-Up Door Snare" });
    expect(deps.forcedReportOf.mock.calls[0][2]).toEqual({ tag: "door" });
    const plain = await createScratchDungeonApi(makeDeps()).startDungeon({});
    expect("forced" in plain).toBe(false);
    expect("forcedReason" in plain).toBe(false);
  });
  it("a landed trap reports forced true", async () => {
    const api = createScratchDungeonApi(makeDeps({ forcedReportOf: vi.fn(() => ({ forced: true, forcedReason: null })) }));
    expect(await api.startDungeon({ forceTrap: { name: "Made-Up Door Snare" } })).toMatchObject({ forced: true, forcedReason: null });
  });
  it("descendDungeon reports the child level's outcome too", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const top = await api.startDungeon({ levelCount: 2, forceTrap: { name: "Made-Up Door Snare" } });
    const down = await api.descendDungeon(top.sceneId);
    expect(down.forced).toBe(false);
    expect(down.forcedReason).toBe("no room had a door site");
  });
});

describe("wiring (#4177)", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("module.mjs builds module.api.testing from createScratchDungeonApi inside the ready handler, with a test-only comment", () => {
    expect(src).toMatch(/import \{ createScratchDungeonApi \} from "\.\/scratch-dungeon\.mjs"/);
    const i = src.indexOf("testing: createScratchDungeonApi(");
    expect(i).toBeGreaterThan(src.indexOf('Hooks.once("ready"'));
    expect(src.slice(i - 500, i)).toMatch(/#4177: TEST\/VERIFICATION/);
    expect(src.match(/createScratchDungeonApi\(/g)).toHaveLength(1);
    for (const dep of ["startDungeonRun", "useStairs", "defaultStairsDeps", "getRunState", "replaceRunState", "getAllRunStates", "abandonRun", "withGoalResolved", "levelChain", "chainWithOrphans", "loadTrapPlacementTable", "placementFor", "triggerOf", "forcedReportOf"]) {
      expect(src.slice(i, i + 1500), dep).toContain(dep);
    }
  });
});
