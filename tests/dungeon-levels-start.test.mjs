import { describe, it, expect, vi, beforeEach } from "vitest";

// #95: startDungeonRun builds level 1 at Start (levels block only when
// levelCount > 1) and any lower level lazily (level param, party not placed).

const createRun = vi.fn(async (args) => ({ ...args, seed: "s", rooms: [] }));
const placePartyInRoom = vi.fn(async () => {});
const scene = { id: "new-scene", activate: vi.fn(async () => {}), walls: [], createEmbeddedDocuments: vi.fn(async () => {}) };

vi.mock("../scripts/dungeon-runner.mjs", async (orig) => ({
  ...(await orig()),
  createRun: (...a) => createRun(...a),
  replaceRunState: vi.fn(async () => {}),
  roomsToEagerlyBuild: vi.fn(() => []),
}));
vi.mock("../scripts/dungeon-scene.mjs", async (orig) => ({
  ...(await orig()),
  createDungeonScene: vi.fn(async () => scene),
  resizeSceneForLayout: vi.fn(async () => {}),
  buildPopulateAndUnlockGraphNode: vi.fn(async () => {}),
  isSlotBuilt: vi.fn(() => true),
  unlockDoorsFromRoom: vi.fn(async () => {}),
  placePartyInRoom: (...a) => placePartyInRoom(...a),
  focusCameraOnRoom: vi.fn(),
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
vi.mock("../scripts/data-loader.mjs", async (orig) => ({
  ...(await orig()),
  loadDungeonSetpieces: vi.fn(async () => []),
}));
vi.mock("../scripts/dungeon-customization-fulfillment.mjs", () => ({
  fulfillPendingCustomizations: vi.fn(),
}));
vi.mock("../scripts/foundry-api.mjs", async (orig) => ({
  ...(await orig()),
  makeFoundryApi: vi.fn(() => ({ partyLevel: vi.fn(async () => 6) })),
}));

function stubs() {
  globalThis.foundry = {
    applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (B) => B } },
    utils: { escapeHTML: (s) => String(s) },
  };
  globalThis.game = {
    user: { isGM: true },
    actors: { party: { members: [] } },
    i18n: { localize: (k) => k, format: (k) => k },
    settings: { get: () => ({}) },
  };
  globalThis.ui = { notifications: { error: vi.fn(), warn: vi.fn() } };
}

import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";
registerGenerator(DefaultGenerator);

let startDungeonRun;
beforeEach(async () => {
  stubs();
  createRun.mockClear();
  placePartyInRoom.mockClear();
  scene.activate.mockClear();
  scene.createEmbeddedDocuments.mockClear();
  ({ startDungeonRun } = await import("../scripts/ui/dungeon-app.mjs"));
});

const base = { roomCount: 4, traits: [], excludeTraits: [], previousSceneId: "origin", hostUserId: null, difficulty: "moderate", environment: null };

const MODULE_ID = "pf2e-dungeon-crawl";

describe("startDungeonRun levels (#95)", () => {
  it("levelCount 3 stores a level-1 levels block with the captured party level", async () => {
    const out = await startDungeonRun({ ...base, levelCount: 3 });
    expect(createRun.mock.calls[0][0].levels).toEqual({
      levelIndex: 0, levelCount: 3, parentSceneId: null, childSceneId: null,
      originSceneId: "origin", goalResolved: false, partyLevel: 6, roomCount: 4,
    });
    expect(out).toBe(scene);
    // level 1 of 3 gets down-stairs only
    const stairs = scene.createEmbeddedDocuments.mock.calls.at(-1)[1];
    expect(stairs.map((t) => t.flags[MODULE_ID].dungeonStairs.direction)).toEqual(["down"]);
    expect(placePartyInRoom).toHaveBeenCalledTimes(1);
    expect(scene.activate).toHaveBeenCalledTimes(1);
  });

  it("levelCount 1 (and the default) stores no levels block", async () => {
    await startDungeonRun({ ...base, levelCount: 1 });
    await startDungeonRun({ ...base });
    expect(createRun.mock.calls[0][0].levels).toBeNull();
    expect(createRun.mock.calls[1][0].levels).toBeNull();
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a lower level carries its index and links, and does not place or activate", async () => {
    await startDungeonRun({
      ...base, levelCount: 3,
      level: { levelIndex: 1, parentSceneId: "parent", originSceneId: "origin" },
    });
    const levels = createRun.mock.calls[0][0].levels;
    expect(levels).toMatchObject({ levelIndex: 1, levelCount: 3, parentSceneId: "parent", originSceneId: "origin", partyLevel: 6 });
    expect(placePartyInRoom).not.toHaveBeenCalled();
    expect(scene.activate).not.toHaveBeenCalled();
  });
});
