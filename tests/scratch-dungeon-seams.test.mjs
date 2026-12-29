// #4177: the production seams the scratch hook relies on: createDungeonScene(name, flags), startDungeonRun({ scratch }), the stairs deps.
import { describe, it, expect, vi, beforeEach } from "vitest";

const createRun = vi.fn(async (args) => ({ ...args, seed: "s", rooms: [] }));
const replaceRunState = vi.fn(async () => {});
const placePartyInRoom = vi.fn(async () => {});
const focusCameraOnRoom = vi.fn();
const unpauseIfGmLessRun = vi.fn();
const fulfill = vi.fn();
const createDungeonSceneMock = vi.fn();
const scene = { id: "new-scene", activate: vi.fn(async () => {}), walls: [], createEmbeddedDocuments: vi.fn(async () => {}) };

vi.mock("../scripts/dungeon-runner.mjs", async (orig) => ({
  ...(await orig()),
  createRun: (...a) => createRun(...a),
  replaceRunState: (...a) => replaceRunState(...a),
  roomsToEagerlyBuild: vi.fn(() => []),
}));
vi.mock("../scripts/dungeon-combat.mjs", async (orig) => ({ ...(await orig()), unpauseIfGmLessRun: (...a) => unpauseIfGmLessRun(...a) }));
vi.mock("../scripts/dungeon-scene.mjs", async (orig) => ({
  ...(await orig()),
  createDungeonScene: (...a) => createDungeonSceneMock(...a),
  resizeSceneForLayout: vi.fn(async () => {}),
  buildPopulateAndUnlockGraphNode: vi.fn(async () => {}),
  isSlotBuilt: vi.fn(() => true),
  unlockDoorsFromRoom: vi.fn(async () => {}),
  placePartyInRoom: (...a) => placePartyInRoom(...a),
  focusCameraOnRoom: (...a) => focusCameraOnRoom(...a),
}));
vi.mock("../scripts/dungeon-reseed.mjs", async (orig) => ({
  ...(await orig()),
  chooseRunLayout: vi.fn(async () => ({
    seed: "final", seedOrigin: "x", reseedTries: 0, ms: 0,
    layout: {
      rooms: { "room-entry": { id: "room-entry" }, g: { id: "g", isGoal: true } },
      edges: { "room-entry": [] }, stubEdges: null, walledEdges: [], layoutEdges: {},
      hiddenRooms: [], hiddenEdges: {}, hiddenIncomingByRoomId: {},
      layoutPositionByRoomId: { "room-entry": { rank: 0, col: 0 }, g: { rank: 2, col: 0 } },
      incomingFaceByRoomId: {}, maxRank: 0, maxCol: 0,
    },
  })),
}));
vi.mock("../scripts/data-loader.mjs", async (orig) => ({ ...(await orig()), loadDungeonSetpieces: vi.fn(async () => []) }));
vi.mock("../scripts/dungeon-customization-fulfillment.mjs", () => ({ fulfillPendingCustomizations: (...a) => fulfill(...a) }));
vi.mock("../scripts/foundry-api.mjs", async (orig) => ({ ...(await orig()), makeFoundryApi: vi.fn(() => ({ partyLevel: vi.fn(async () => 6) })) }));

import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";
registerGenerator(DefaultGenerator);

const MODULE_ID = "pf2e-dungeon-crawl";
const base = { roomCount: 4, traits: [], excludeTraits: [], previousSceneId: "origin", hostUserId: null, difficulty: "moderate", environment: null };

let startDungeonRun;
beforeEach(async () => {
  globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (B) => B } }, utils: { escapeHTML: (s) => String(s) } };
  globalThis.game = { user: { isGM: true }, actors: { party: { members: [] } }, i18n: { localize: (k) => k, format: (k) => k }, settings: { get: () => ({}) } };
  globalThis.ui = { notifications: { error: vi.fn(), warn: vi.fn() } };
  for (const m of [createRun, replaceRunState, placePartyInRoom, focusCameraOnRoom, unpauseIfGmLessRun, fulfill, createDungeonSceneMock, scene.activate, scene.createEmbeddedDocuments]) m.mockClear();
  createDungeonSceneMock.mockImplementation(async () => scene);
  ({ startDungeonRun } = await import("../scripts/ui/dungeon-app.mjs"));
});

describe("createDungeonScene name and flags (#4177)", () => {
  it("defaults are unchanged; a name and extra flags sit beside the role", async () => {
    const real = await vi.importActual("../scripts/dungeon-scene.mjs");
    globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "s" })) };
    await real.createDungeonScene();
    expect(Scene.create.mock.calls[0][0].name).toBe("Dungeon Crawl");
    expect(Scene.create.mock.calls[0][0].flags).toEqual({ [MODULE_ID]: { role: "dungeon-run" } });
    await real.createDungeonScene({ name: "zz-scratch r1", flags: { scratch: { runId: "r1" } } });
    expect(Scene.create.mock.calls[1][0].name).toBe("zz-scratch r1");
    expect(Scene.create.mock.calls[1][0].flags).toEqual({ [MODULE_ID]: { role: "dungeon-run", scratch: { runId: "r1" } } });
  });
});

describe("startDungeonRun scratch option (#4177)", () => {
  it("without scratch all four party-facing steps run as before and the scene is the default", async () => {
    await startDungeonRun({ ...base });
    expect(createDungeonSceneMock).toHaveBeenCalledWith();
    expect(placePartyInRoom).toHaveBeenCalledTimes(1);
    expect(scene.activate).toHaveBeenCalledTimes(1);
    expect(unpauseIfGmLessRun).toHaveBeenCalledTimes(1);
    expect(focusCameraOnRoom).toHaveBeenCalledTimes(1);
    expect(replaceRunState.mock.calls[0][1].scratch).toBeUndefined();
  });
  it("with scratch: a zz-scratch scene with the scene flag, run state carries scratch, the four steps are skipped, the rest runs", async () => {
    await startDungeonRun({ ...base, levelCount: 2, scratch: { runId: "r1", forceTrap: { name: "Made-Up Door Snare" } } });
    const arg = createDungeonSceneMock.mock.calls[0][0];
    expect(arg.name).toBe("zz-scratch r1");
    expect(arg.flags.scratch).toMatchObject({ runId: "r1", actorIds: [] });
    expect(typeof arg.flags.scratch.createdAt).toBe("number");
    expect(replaceRunState.mock.calls[0][1].scratch).toEqual({ runId: "r1", forceTrap: { name: "Made-Up Door Snare" }, fulfillCustomizations: false });
    expect(placePartyInRoom).not.toHaveBeenCalled();
    expect(scene.activate).not.toHaveBeenCalled();
    expect(unpauseIfGmLessRun).not.toHaveBeenCalled();
    expect(focusCameraOnRoom).not.toHaveBeenCalled();
    expect(scene.createEmbeddedDocuments).toHaveBeenCalled(); // addLevelStairs still runs
    expect(fulfill).not.toHaveBeenCalled(); // no external agent-service call from a test hook
  });
  it("a scratch run opts in to the agent-service customizations with fulfillCustomizations: true", async () => {
    await startDungeonRun({ ...base, scratch: { runId: "r2", fulfillCustomizations: true } });
    expect(fulfill).toHaveBeenCalledTimes(1);
    expect(replaceRunState.mock.calls[0][1].scratch).toMatchObject({ runId: "r2" });
  });
  it("a real run still fulfils customizations", async () => {
    await startDungeonRun({ ...base });
    expect(fulfill).toHaveBeenCalledTimes(1);
  });
});

describe("startDungeonRun seed (#4177)", () => {
  it("a given seed reaches createRun; none leaves createRun's own random seed", async () => {
    await startDungeonRun({ ...base, scratch: { runId: "r1" }, seed: "fixed-seed" });
    expect(createRun.mock.calls[0][0].seed).toBe("fixed-seed");
    await startDungeonRun({ ...base });
    expect("seed" in createRun.mock.calls[1][0]).toBe(false);
  });
});

describe("dungeon-stairs defaultStairsDeps (#4177)", () => {
  it("exports the deps useStairs reads", async () => {
    const { defaultStairsDeps } = await import("../scripts/dungeon-stairs.mjs");
    expect(Object.keys(defaultStairsDeps()).sort()).toEqual(["activateScene", "getRunState", "getScene", "info", "localize", "notify", "partyMembers", "placePartyNearCell", "setChildScene", "startDungeonRun"]);
  });
});
