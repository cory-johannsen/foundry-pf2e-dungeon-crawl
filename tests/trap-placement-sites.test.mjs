import { describe, it, expect, vi, beforeEach } from "vitest";

// #4138: a trap is placed by its tag. Live shapes: a door wall carries `c` (a 4-number, one-cell, 100 px segment), `ds` (0 closed, 2 locked: 20 of 21
// generated doors are locked) and the flag `dungeonDoorToRoomId`; room rects are { gx, gy, gw, gh } cells.
const calls = vi.hoisted(() => ({ spawns: [], selects: [], pick: null }));
vi.mock("../scripts/trap-library.mjs", () => ({
  selectTrap: vi.fn(async (args) => { calls.selects.push(args); return calls.pick; }),
}));
vi.mock("../scripts/foundry-api.mjs", () => ({
  makeFoundryApi: () => ({
    spawnCreatures: async (specs, { originArea }) => { calls.spawns.push({ specs, originArea }); return [{ actorId: "none", tokenId: "t" }]; },
  }),
}));

const { populateSlotTrap, buildPopulateAndUnlockGraphNode } = await import("../scripts/dungeon-scene.mjs");
const TP = await import("../scripts/trap-placement.mjs");
const { buildRoomSite, buildCorridorSite, trapCellFor, doorWallsOf, occupiedCellsOf } = TP;

const MODULE_ID = "pf2e-dungeon-crawl";
const RECT = { gx: 4, gy: 6, gw: 6, gh: 6 };
const wall = (c, ds = 0, to = "r2") => ({ c, ds, flags: { [MODULE_ID]: { dungeonDoorToRoomId: to } }, getFlag: (m, k) => ({ dungeonDoorToRoomId: to })[k] });
// the south border of RECT is y = 12 * 100; a door at x = 5 * 100
const SOUTH = wall([500, 1200, 600, 1200]);
const NORTH_LOCKED = wall([700, 600, 800, 600], 2);
const WEST = wall([400, 900, 400, 1000]);
const rng = (v) => () => v;

describe("buildRoomSite", () => {
  it("a door wall on the south border gives the room-side cell just north of it; a locked one is also in the locked list", () => {
    const site = buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([SOUTH, NORTH_LOCKED, WEST]) });
    expect(site.kind).toBe("room");
    expect(site.doorCells).toEqual([{ gx: 5, gy: 11 }, { gx: 7, gy: 6 }, { gx: 4, gy: 9 }]);
    expect(site.lockedDoorCells).toEqual([{ gx: 7, gy: 6 }]);
  });

  it("an east-border door gives the cell just west of it", () => {
    const site = buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([wall([1000, 800, 1000, 900])]) });
    expect(site.doorCells).toEqual([{ gx: 9, gy: 8 }]);
  });

  it("a wall not on the rect's border gives nothing; a door cell a token stands on is skipped", () => {
    expect(buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([wall([2000, 2000, 2100, 2000])]) }).doorCells).toEqual([]);
    expect(buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([SOUTH]), occupied: ["5,11"] }).doorCells).toEqual([]);
  });

  it("a duplicate wall on one cell counts once", () => {
    expect(buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([SOUTH, SOUTH]) }).doorCells).toHaveLength(1);
  });

  it("pit blocks are free 2x2 cells; an occupied cell removes the blocks that touch it", () => {
    const open = buildRoomSite({ rect: RECT });
    expect(open.pitBlocks).toHaveLength(25);
    const taken = buildRoomSite({ rect: RECT, occupied: ["5,7"] });
    expect(taken.pitBlocks).toHaveLength(21);
    expect(buildRoomSite({ rect: { gx: 0, gy: 0, gw: 1, gh: 5 } }).pitBlocks).toEqual([]);
  });

  it("wall cells are the free outer ring", () => {
    const site = buildRoomSite({ rect: RECT, occupied: ["4,6"] });
    expect(site.wallCells).toHaveLength(19);
    expect(site.wallCells).not.toContainEqual({ gx: 4, gy: 6 });
    expect(site.wallCells).not.toContainEqual({ gx: 5, gy: 7 });
  });

  it("buildCorridorSite carries only the cell count", () => {
    expect(buildCorridorSite(7)).toEqual({ kind: "corridor", corridorCells: 7 });
  });
});

describe("helpers", () => {
  it("doorWallsOf keeps flagged walls with a segment, from a Collection or an array", () => {
    const plain = { c: [0, 0, 100, 0], ds: 0, getFlag: () => undefined };
    expect(doorWallsOf({ contents: [SOUTH, plain] })).toEqual([{ c: [500, 1200, 600, 1200], ds: 0 }]);
    expect(doorWallsOf([SOUTH])).toHaveLength(1);
  });

  it("occupiedCellsOf spreads a 2x2 token over four cells and ignores a token with no position", () => {
    expect(occupiedCellsOf([{ x: 200, y: 300, width: 2, height: 2 }, { width: 1, height: 1 }])).toEqual(["2,3", "2,4", "3,3", "3,4"]);
  });

  it("trapCellFor: door, lockedDoor, pit (2x2), wallAdjacent; room/any/corridor leave the cell to the caller", () => {
    const site = { doorCells: [{ gx: 1, gy: 1 }, { gx: 2, gy: 2 }], lockedDoorCells: [{ gx: 3, gy: 3 }], pitBlocks: [{ gx: 5, gy: 5 }], wallCells: [{ gx: 9, gy: 9 }] };
    expect(trapCellFor({ tag: "door" }, site, rng(0))).toEqual({ gx: 1, gy: 1, gw: 1, gh: 1 });
    expect(trapCellFor({ tag: "door" }, site, rng(0.99))).toEqual({ gx: 2, gy: 2, gw: 1, gh: 1 });
    expect(trapCellFor({ tag: "lockedDoor" }, site, rng(0))).toEqual({ gx: 3, gy: 3, gw: 1, gh: 1 });
    expect(trapCellFor({ tag: "pit" }, site, rng(0))).toEqual({ gx: 5, gy: 5, gw: 2, gh: 2 });
    expect(trapCellFor({ tag: "wallAdjacent" }, site, rng(0))).toEqual({ gx: 9, gy: 9, gw: 1, gh: 1 });
    for (const tag of ["room", "any", "corridor", "never"]) expect(trapCellFor({ tag }, site, rng(0))).toBeNull();
    expect(trapCellFor({ tag: "door" }, { doorCells: [] }, rng(0))).toBeNull();
  });
});

describe("populateSlotTrap places by tag", () => {
  beforeEach(() => {
    calls.spawns.length = 0;
    calls.selects.length = 0;
    globalThis.game = { actors: { get: () => null }, i18n: { localize: (k) => k } };
    globalThis.ui = { notifications: { warn: () => {} } };
    globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => [] });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const run = (opts) => populateSlotTrap({ id: "s" }, "r1", { rect: RECT, partyLevel: 3, seed: "x", roomId: "r1", ...opts });
  const site = buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([SOUTH]) });

  it("a door trap spawns on the door's room-side cell, 1x1", async () => {
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "door" } };
    await run({ site });
    expect(calls.spawns[0].originArea).toEqual({ x: 500, y: 1100, width: 100, height: 100 });
    expect(calls.spawns[0].specs[0].tokenSize).toEqual({ width: 1, height: 1 });
  });

  it("a pit spawns 2x2 on a free block, overriding the seeded footprint", async () => {
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "pit" } };
    await run({ site });
    const { originArea, } = calls.spawns[0];
    expect(originArea.width).toBe(200);
    expect(originArea.height).toBe(200);
    expect(calls.spawns[0].specs[0].tokenSize).toEqual({ width: 2, height: 2 });
  });

  it("a wallAdjacent trap sits on the rect's outer ring", async () => {
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "wallAdjacent" } };
    await run({ site });
    const { x, y } = calls.spawns[0].originArea;
    const gx = x / 100, gy = y / 100;
    expect(gx === 4 || gx === 9 || gy === 6 || gy === 11).toBe(true);
    expect(calls.spawns[0].specs[0].tokenSize).toEqual({ width: 1, height: 1 });
  });

  it("a corridor trap keeps the caller's 1x1 cell and size", async () => {
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "corridor", minCells: 6 } };
    await run({ rect: { gx: 3, gy: 3, gw: 1, gh: 1 }, tokenSize: { width: 1, height: 1 }, site: buildCorridorSite(8) });
    expect(calls.spawns[0].originArea).toEqual({ x: 300, y: 300, width: 100, height: 100 });
    expect(calls.spawns[0].specs[0].tokenSize).toEqual({ width: 1, height: 1 });
  });

  it("no placement on the pick (no table loaded): exactly today's rect and seeded footprint", async () => {
    calls.pick = { pack: "p", id: "a", name: "A" };
    await run({ site });
    expect(calls.spawns[0].originArea).toEqual({ x: 400, y: 600, width: 600, height: 600 });
  });

  it("loads the placement table before selecting", async () => {
    const urls = [];
    globalThis.fetch = async (u) => { urls.push(String(u)); return { ok: false, status: 404, json: async () => [] }; };
    calls.pick = { pack: "p", id: "a", name: "A" };
    TP.setTrapPlacementTable(new Map());
    await run({ site });
    expect(urls.some((u) => u.endsWith("data/trap-placement.json"))).toBe(true);
  });

  it("a scratch run's forceTrap reaches selectTrap (#4177); a real run, and unreadable run state, pass none", async () => {
    calls.pick = { pack: "p", id: "a", name: "A" };
    globalThis.game.settings = { get: () => ({ s: { scratch: { runId: "r", forceTrap: { name: "Made-Up Door Snare" } } } }) };
    await run({ site });
    expect(calls.selects.at(-1).force).toEqual({ name: "Made-Up Door Snare" });
    globalThis.game.settings = { get: () => ({ s: { seed: "x" } }) };
    await run({ site });
    expect(calls.selects.at(-1).force).toBeNull();
    globalThis.game.settings = { get: () => { throw new Error("no settings"); } };
    await run({ site });
    expect(calls.selects.at(-1).force).toBeNull();
  });

  it("passes the site to selectTrap and the same seed gives the same cell", async () => {
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "wallAdjacent" } };
    await run({ site });
    await run({ site });
    expect(calls.selects[0].site).toBe(site);
    expect(calls.spawns[1].originArea).toEqual(calls.spawns[0].originArea);
  });
});
