// #4140: populateSlotTrap links a door trap's token to its door wall (`trapDoorWallId`), so the door triggers can find it. The wall id rides on the room site's door cell
// (buildRoomSite <- doorWallsOf), through trapCellFor, to the spawn's extraFlags. A trap that is not on a door (a pit, a wall cell) carries no link, and a door wall with no id leaves it off.
import { describe, it, expect, vi, beforeEach } from "vitest";

const calls = vi.hoisted(() => ({ spawns: [], pick: null }));
vi.mock("../scripts/trap-library.mjs", () => ({ selectTrap: vi.fn(async () => calls.pick) }));
vi.mock("../scripts/foundry-api.mjs", () => ({
  makeFoundryApi: () => ({
    spawnCreatures: async (specs, opts) => { calls.spawns.push({ specs, opts }); return [{ actorId: "none", tokenId: "t" }]; },
  }),
}));

const { populateSlotTrap } = await import("../scripts/dungeon-scene.mjs");
const { buildRoomSite, trapCellFor, doorWallsOf } = await import("../scripts/trap-placement.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";
const RECT = { gx: 4, gy: 6, gw: 6, gh: 6 };
// live shape: a door Wall document has an id, `c`, `ds` and the module flag; the south border of RECT is y = 1200
const wall = (id, c, ds = 0) => ({ id, c, ds, flags: {}, getFlag: (_m, k) => (k === "dungeonDoorToRoomId" ? "r2" : undefined) });
const SOUTH = wall("wallSouth", [500, 1200, 600, 1200], 2);

beforeEach(() => {
  calls.spawns.length = 0;
  globalThis.game = { actors: { get: () => null }, i18n: { localize: (k) => k } };
  globalThis.ui = { notifications: { warn: () => {} } };
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => [] });
});
const run = (site) => populateSlotTrap({ id: "s" }, "r1", { rect: RECT, partyLevel: 3, seed: "x", roomId: "r1", site });
const flagsOf = () => calls.spawns[0].opts.extraFlags[MODULE_ID];

describe("trapDoorWallId", () => {
  it("a door trap's token is stamped with its door wall's id", async () => {
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "door" } };
    await run(buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([SOUTH]) }));
    expect(flagsOf()).toMatchObject({ trapHazard: true, trapDoorWallId: "wallSouth" });
  });
  it("a locked-door trap takes a locked wall's id", async () => {
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "lockedDoor" } };
    await run(buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([wall("open1", [700, 1200, 800, 1200], 0), SOUTH]) }));
    expect(flagsOf().trapDoorWallId).toBe("wallSouth");
  });
  it("a pit, a wall cell, or a door wall without an id carries no link", async () => {
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "pit" } };
    await run(buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([SOUTH]) }));
    expect(flagsOf()).not.toHaveProperty("trapDoorWallId");
    calls.spawns.length = 0;
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "door" } };
    const noId = { ...SOUTH, id: undefined };
    await run(buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([noId]) }));
    expect(flagsOf()).not.toHaveProperty("trapDoorWallId");
  });
  it("trapCellFor keeps the wall id on a door cell and the site's cell is still the room-side cell", () => {
    const site = buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([SOUTH]) });
    expect(trapCellFor({ tag: "door" }, site, () => 0)).toEqual({ gx: 5, gy: 11, gw: 1, gh: 1, wallId: "wallSouth" });
  });
});

// End to end: a trap PLACED by populateSlotTrap (its spawn flags and cell) fires when its own door opens, and not when a party token steps on its cell.
describe("from a placed door trap to the trigger", () => {
  it("the spawned token's flags and cell drive handleDoorTrapUpdate and the walk-over decision", async () => {
    const { handleDoorTrapUpdate } = await import("../scripts/door-trap-triggers.mjs");
    const { handleTrapTokenMove } = await import("../scripts/trap-combat.mjs");
    const TP = await import("../scripts/trap-placement.mjs");
    calls.pick = { pack: "p", id: "a", name: "A", placement: { tag: "door" } };
    await run(buildRoomSite({ rect: RECT, doorWalls: doorWallsOf([SOUTH]) }));
    const { opts } = calls.spawns[0];
    const flags = { ...opts.extraFlags[MODULE_ID] };
    const actor = { id: "haz1", name: "Electric Latch Rune", items: [], system: { details: { description: "the trap" } }, flags: {}, getFlag: (_m, k) => actor.flags[k], setFlag: vi.fn(async (_m, k, v) => { actor.flags[k] = v; }) };
    TP.setTrapPlacementTable({ "Electric Latch Rune": { tag: "door", trigger: "open", textHash: TP.trapTextHash(actor), reviewer: "reviewed by the test author" } });
    const hazard = { id: "ht1", x: opts.originArea.x, y: opts.originArea.y, width: 1, height: 1, hidden: true, actor, flags, getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }), update: vi.fn(async () => {}) };
    const pc = { id: "pt1", name: "Hero", x: 500, y: 1300, width: 1, height: 1, actor: { id: "pc1", name: "Hero", testUserPermission: () => true }, getFlag: () => undefined, object: {} };
    const scene = { id: "s1", grid: { size: 100, distance: 5 }, tokens: [hazard, pc] };
    hazard.parent = scene; pc.parent = scene;
    const wall = { id: "wallSouth", ds: 1, c: [500, 1200, 600, 1200], parent: scene };
    globalThis.game = { users: { get: () => ({ id: "u", isGM: false }), activeGM: { isSelf: true } }, actors: { party: { members: [{ id: "pc1" }] } }, i18n: { format: (k) => k } };
    globalThis.CONST = { WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
    const svc = { isGM: () => true, isPartyActor: () => true, announce: vi.fn(async () => {}), triggerTrap: vi.fn(async () => {}), playTrapSound: vi.fn(), whisperGM: vi.fn(), joinHazard: vi.fn(), rollTrapDetection: vi.fn(async () => ({ detected: false })), isCombatActive: () => false };
    pc.x = hazard.x; pc.y = hazard.y; // the party token steps onto the mouth cell: nothing fires
    await handleTrapTokenMove(pc, { x: pc.x, y: pc.y }, svc);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    pc.x = 500; pc.y = 1300;
    await handleDoorTrapUpdate(wall, { ds: 1 }, 0, "u", svc);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
  });
});
