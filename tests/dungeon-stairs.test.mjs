import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../scripts/ui/dungeon-app.mjs", () => ({ startDungeonRun: vi.fn() }));
vi.mock("../scripts/dungeon-scene.mjs", () => ({ placePartyNearCell: vi.fn() }));

const {
  pickStairsCell, stairsTileData, doorCellsFromWalls, stairsRoomId, findStairsCell,
  addLevelStairs, useStairs, _resetStairsBuilding,
} = await import("../scripts/dungeon-stairs.mjs");
const { isAuthorizedRequest, WIDENED_ACTIONS, canRelayRoomFeature } =
  await import("../scripts/dungeon-permissions.mjs");
const { makeLevelsBlock } = await import("../scripts/dungeon-levels.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";

const mkState = (levelIndex, levelCount, extra = {}) => ({
  seed: "seed",
  hostUserId: null,
  traits: ["undead"], excludeTraits: [], difficulty: "moderate", environment: "cave",
  rooms: { "room-entry": { id: "room-entry" }, g: { id: "g", isGoal: true } },
  layoutPositionByRoomId: { "room-entry": { rank: 0, col: 0 }, g: { rank: 3, col: 0 } },
  levels: {
    ...makeLevelsBlock({ levelIndex, levelCount, originSceneId: "origin", partyLevel: 3, roomCount: 5 }),
    ...extra,
  },
});

function makeDeps(states, scenes = {}) {
  const deps = {
    getRunState: vi.fn((id) => states[id] ?? null),
    getScene: vi.fn((id) => scenes[id] ?? null),
    startDungeonRun: vi.fn(async () => {
      await Promise.resolve();
      scenes.child = { id: "child" };
      states.child = mkState(1, 3, { parentSceneId: "p" });
      return scenes.child;
    }),
    setChildScene: vi.fn(async (id, child) => { states[id].levels.childSceneId = child; }),
    placePartyNearCell: vi.fn(async () => {}),
    activateScene: vi.fn(async () => {}),
    partyMembers: () => [{ id: "a1" }],
    notify: vi.fn(),
    info: vi.fn(),
    localize: (k) => k,
  };
  return deps;
}

beforeEach(() => _resetStairsBuilding());

describe("pickStairsCell", () => {
  const rect = { gx: 10, gy: 10, gw: 5, gh: 5 };
  it("is deterministic for a seed and stays inside the rect", () => {
    const a = pickStairsCell(rect, [], "s");
    expect(pickStairsCell(rect, [], "s")).toEqual(a);
    expect(a.gx).toBeGreaterThanOrEqual(10);
    expect(a.gx).toBeLessThan(15);
  });
  it("never lands on or beside a door cell", () => {
    const doors = [{ gx: 12, gy: 10 }, { gx: 10, gy: 12 }, { gx: 14, gy: 12 }];
    for (let i = 0; i < 40; i += 1) {
      const c = pickStairsCell(rect, doors, `seed-${i}`);
      for (const d of doors)
        expect(Math.max(Math.abs(c.gx - d.gx), Math.abs(c.gy - d.gy))).toBeGreaterThan(1);
    }
  });
  it("falls back to the first non-door cell when every cell is near a door", () => {
    const small = { gx: 0, gy: 0, gw: 2, gh: 2 };
    const c = pickStairsCell(small, [{ gx: 0, gy: 0 }], "s");
    expect(c).toEqual({ gx: 1, gy: 0 });
  });
  it("handles a room with no free cell at all", () => {
    const one = { gx: 3, gy: 4, gw: 1, gh: 1 };
    expect(pickStairsCell(one, [{ gx: 3, gy: 4 }], "s")).toEqual({ gx: 3, gy: 4 });
  });
});

describe("tile data and helpers", () => {
  it("stairsTileData carries the dungeonStairs flag", () => {
    const t = stairsTileData("down", { gx: 2, gy: 3 });
    expect(t.flags[MODULE_ID].dungeonStairs).toEqual({ direction: "down" });
    expect(t.x).toBe(200);
    expect(t.y).toBe(300);
  });
  it("doorCellsFromWalls reads both sides of a door wall", () => {
    expect(doorCellsFromWalls([{ door: 1, c: [500, 300, 600, 300] }, { door: 0, c: [0, 0, 1, 1] }]))
      .toEqual([{ gx: 5, gy: 2 }, { gx: 5, gy: 3 }]);
    expect(doorCellsFromWalls([{ door: 1, c: [500, 300, 500, 400] }]))
      .toEqual([{ gx: 4, gy: 3 }, { gx: 5, gy: 3 }]);
  });
  it("stairsRoomId follows stairsFor", () => {
    expect(stairsRoomId(mkState(0, 3), "down")).toBe("g");
    expect(stairsRoomId(mkState(0, 3), "up")).toBeNull();
    expect(stairsRoomId(mkState(1, 3), "up")).toBe("room-entry");
    expect(stairsRoomId(mkState(2, 3), "down")).toBeNull();
    expect(stairsRoomId({ rooms: {} }, "down")).toBeNull();
  });
  it("findStairsCell reads the tile position", () => {
    const scene = { tiles: [{ x: 300, y: 500, flags: { [MODULE_ID]: { dungeonStairs: { direction: "up" } } } }] };
    expect(findStairsCell(scene, "up")).toEqual({ gx: 3, gy: 5 });
    expect(findStairsCell(scene, "down")).toBeNull();
  });
});

describe("addLevelStairs", () => {
  it("adds only the stairs this level needs", async () => {
    const mk = () => ({ walls: [], createEmbeddedDocuments: vi.fn(async () => {}) });
    const dirs = async (state) => {
      const scene = mk();
      const tiles = await addLevelStairs(scene, state);
      return tiles.map((t) => t.flags[MODULE_ID].dungeonStairs.direction).sort();
    };
    expect(await dirs(mkState(0, 3))).toEqual(["down"]);
    expect(await dirs(mkState(1, 3))).toEqual(["down", "up"]);
    expect(await dirs(mkState(2, 3))).toEqual(["up"]);
    expect(await dirs({ ...mkState(0, 1), levels: undefined })).toEqual([]);
  });
});

describe("useStairs", () => {
  it("refuses down-stairs before the goal is resolved", async () => {
    const states = { p: mkState(0, 3) };
    const deps = makeDeps(states);
    expect((await useStairs("p", "down", { deps })).status).toBe("locked");
    expect(deps.startDungeonRun).not.toHaveBeenCalled();
  });

  it("first descent builds exactly one child, stores it, places and activates; second reuses it", async () => {
    const states = { p: mkState(0, 3, { goalResolved: true }) };
    const scenes = { p: { id: "p" } };
    const deps = makeDeps(states, scenes);
    const r1 = await useStairs("p", "down", { deps });
    expect(r1).toEqual({ status: "moved", sceneId: "child" });
    expect(deps.startDungeonRun).toHaveBeenCalledTimes(1);
    const arg = deps.startDungeonRun.mock.calls[0][0];
    expect(arg).toMatchObject({
      roomCount: 5, traits: ["undead"], difficulty: "moderate", environment: "cave",
      levelCount: 3, previousSceneId: "origin",
      level: { levelIndex: 1, parentSceneId: "p", originSceneId: "origin" },
    });
    expect(deps.setChildScene).toHaveBeenCalledWith("p", "child");
    expect(deps.placePartyNearCell).toHaveBeenCalledTimes(1);
    expect(deps.activateScene).toHaveBeenCalledWith(scenes.child);

    const r2 = await useStairs("p", "down", { deps });
    expect(r2.status).toBe("moved");
    expect(deps.startDungeonRun).toHaveBeenCalledTimes(1);
  });

  it("two concurrent first descents build once; the loser is busy", async () => {
    const states = { p: mkState(0, 3, { goalResolved: true }) };
    const deps = makeDeps(states, { p: { id: "p" } });
    const [a, b] = await Promise.all([
      useStairs("p", "down", { deps }),
      useStairs("p", "down", { deps }),
    ]);
    expect([a.status, b.status].sort()).toEqual(["busy", "moved"]);
    expect(deps.startDungeonRun).toHaveBeenCalledTimes(1);
  });

  it("a failed build releases the guard so a retry can build", async () => {
    const states = { p: mkState(0, 3, { goalResolved: true }) };
    const deps = makeDeps(states, { p: { id: "p" } });
    deps.startDungeonRun.mockRejectedValueOnce(new Error("boom"));
    await expect(useStairs("p", "down", { deps })).rejects.toThrow("boom");
    expect((await useStairs("p", "down", { deps })).status).toBe("moved");
  });

  it("ascending never builds and arrives beside the parent's down-stairs", async () => {
    const states = {
      c: mkState(1, 3, { parentSceneId: "p" }),
      p: mkState(0, 3, { childSceneId: "c", goalResolved: true }),
    };
    const scenes = {
      p: { id: "p", tiles: [{ x: 700, y: 800, flags: { [MODULE_ID]: { dungeonStairs: { direction: "down" } } } }] },
      c: { id: "c" },
    };
    const deps = makeDeps(states, scenes);
    const r = await useStairs("c", "up", { deps });
    expect(r).toEqual({ status: "moved", sceneId: "p" });
    expect(deps.startDungeonRun).not.toHaveBeenCalled();
    expect(deps.placePartyNearCell.mock.calls[0][2]).toEqual({ gx: 7, gy: 8 });
    expect(deps.activateScene).toHaveBeenCalledWith(scenes.p);
  });

  it("a stored child id whose scene is gone warns the GM and builds nothing", async () => {
    const states = { p: mkState(0, 3, { goalResolved: true, childSceneId: "gone" }) };
    const deps = makeDeps(states, { p: { id: "p" } });
    const r = await useStairs("p", "down", { deps });
    expect(r.status).toBe("missing");
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(deps.startDungeonRun).not.toHaveBeenCalled();
    expect(deps.activateScene).not.toHaveBeenCalled();
  });

  it("a deleted parent scene on ascent warns and does nothing", async () => {
    const states = { c: mkState(1, 3, { parentSceneId: "p" }) };
    const deps = makeDeps(states, { c: { id: "c" } });
    expect((await useStairs("c", "up", { deps })).status).toBe("missing");
    expect(deps.notify).toHaveBeenCalled();
  });

  it("goal resolved as a failure still unlocks the stairs", async () => {
    const states = { p: mkState(0, 3, { goalResolved: true }) };
    states.p.history = [{ roomId: "g", outcome: "failed", effectKey: "goal_failed" }];
    const deps = makeDeps(states, { p: { id: "p" } });
    expect((await useStairs("p", "down", { deps })).status).toBe("moved");
  });
});

describe("relay authorization for useStairs", () => {
  const run = { hostUserId: null, completed: false };
  const members = [{ type: "character", ownership: { player1: 3 } }];
  it("is a widened action", () => {
    expect(WIDENED_ACTIONS.has("useStairs")).toBe(true);
  });
  it("accepts a party-owning player and refuses a non-party user", () => {
    const owns = canRelayRoomFeature({ id: "player1", active: true, isGM: false }, members);
    const stranger = canRelayRoomFeature({ id: "player2", active: true, isGM: false }, members);
    expect(isAuthorizedRequest("useStairs", "player1", run, { ownsPartyCharacter: owns })).toBe(true);
    expect(isAuthorizedRequest("useStairs", "player2", run, { ownsPartyCharacter: stranger })).toBe(false);
  });
});
