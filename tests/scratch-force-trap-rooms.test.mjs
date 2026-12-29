import { describe, it, expect, vi, beforeEach } from "vitest";

// #4177 remainder: a scratch run's forceTrap must LAND, not fall through. Real selectTrap + populateSlotTrap + the room build; only the Foundry api and the dice are faked.
// Live shapes: a door wall carries `c` (one-cell, 100 px segment), `ds` (2 locked) and the flag dungeonDoorToRoomId; room rects are cells; a spawned token carries the module flags.
const roll = vi.hoisted(() => ({ succeeds: false, corridor: false }));
const spawns = vi.hoisted(() => []);
vi.mock("../scripts/dungeon-deck.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  trapRollSucceeds: vi.fn(() => roll.succeeds),
  corridorTrapRollSucceeds: vi.fn(() => roll.corridor),
}));
vi.mock("../scripts/encounter-generator.mjs", () => ({ generateEncounter: vi.fn(async () => {}) }));
const HAZARDS = [
  { pack: "pf2e.hazards", id: "door", name: "Made-Up Door Snare", level: 18, traits: ["trap"] },
  { pack: "pf2e.hazards", id: "floor", name: "Made-Up Floor Plate", level: 3, traits: ["trap"] },
];
vi.mock("../scripts/foundry-api.mjs", () => ({
  makeFoundryApi: (scene) => ({
    partyLevel: async () => 3,
    findHazards: async (o = {}) => HAZARDS.filter((h) => (o.minLevel == null || h.level >= o.minLevel) && (o.maxLevel == null || h.level <= o.maxLevel)),
    classifyHazard: async () => ({ automatable: true }),
    hazardTextHash: async () => "h",
    spawnCreatures: async (specs, { extraFlags, originArea }) => {
      spawns.push({ specs, originArea, flags: extraFlags["pf2e-dungeon-crawl"] });
      scene.addToken({ ...extraFlags["pf2e-dungeon-crawl"], name: specs[0].id });
      return [{ actorId: "no-such-actor", tokenId: "t" }];
    },
  }),
}));

import { buildPopulateAndUnlockGraphNode } from "../scripts/dungeon-scene.mjs";
import { setTrapPlacementTable } from "../scripts/trap-placement.mjs";
import { roomRect } from "../scripts/dungeon-layout.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const S = "room-s";
const state = {
  seed: "force-seed", maxRank: 3, difficulty: "standard", hiddenRooms: [],
  layoutPositionByRoomId: { [S]: { rank: 1, col: 2 } },
  incomingFaceByRoomId: { [S]: "north" },
  edges: {}, layoutEdges: {}, hiddenIncomingByRoomId: {}, hiddenEdges: {},
};
const mk = (kind, extra = {}) => ({ id: S, kind, isGoal: false, locationTag: null, artVariant: 0, setpieceId: null, ...extra });
const row = (tag) => ({ tag, textHash: "h", status: "on" });
let runState;

function makeScene(extraWalls = []) {
  let n = 0;
  const scene = {
    id: "scratch-scene", walls: [...extraWalls], tiles: [], tokens: [],
    addToken(flags) { scene.tokens.push({ id: `tok-${n += 1}`, name: flags.name, flags: { [MODULE_ID]: flags }, getFlag: (m, k) => flags[k] }); },
    async createEmbeddedDocuments(type, docs) {
      return docs.map((data) => {
        n += 1;
        const doc = { id: `${type}-${n}`, ...data, getFlag: (m, k) => data.flags?.[m]?.[k], update: async () => {} };
        if (type === "Wall") scene.walls.push(doc);
        if (type === "Tile") scene.tiles.push(doc);
        return doc;
      });
    },
    async deleteEmbeddedDocuments() {},
  };
  return scene;
}
// a door wall on the room's south border, the live shape, with the dungeonDoorToRoomId flag the site reader needs
const southDoor = () => {
  const r = roomRect(state.seed, S, 1, 2);
  const y = (r.gy + r.gh) * 100;
  const x = (r.gx + 1) * 100;
  return { id: "wall-door", c: [x, y, x + 100, y], ds: 2, flags: { [MODULE_ID]: { dungeonDoorToRoomId: "r2" } }, getFlag: (m, k) => ({ dungeonDoorToRoomId: "r2" })[k] };
};
const forced = (scene) => scene.tokens.filter((t) => t.getFlag(MODULE_ID, "trapHazard"));

beforeEach(() => {
  roll.succeeds = false;
  spawns.length = 0;
  setTrapPlacementTable(new Map([["Made-Up Door Snare", row("door")], ["Made-Up Floor Plate", row("any")]]));
  runState = { scratch: { runId: "r", forceTrap: { name: "Made-Up Door Snare" } } };
  globalThis.CONST = { WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 }, WALL_SENSE_TYPES: { NONE: 0, NORMAL: 20 }, WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 } };
  globalThis.game = { actors: { party: { members: [] }, get: () => null }, settings: { get: () => ({ "scratch-scene": runState }) }, i18n: { localize: (k) => k, format: (k) => k } };
  globalThis.ui = { notifications: { warn: () => {} } };
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => [] });
  globalThis.Actor = { createDocuments: async () => [{ getTokenDocument: async () => { throw new Error("no token docs"); }, delete: async () => {} }] };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const build = (scene, room = mk("narrative")) => buildPopulateAndUnlockGraphNode(scene, state, room, { rank: 1, col: 2, childIds: [], unlock: true });

describe("a scratch forceTrap lands on a room with a door site whatever the trap roll says (#4177)", () => {
  it("roll FAILS, the room has a door: the forced door trap is placed, linked to its door wall", async () => {
    const scene = makeScene([southDoor()]);
    await build(scene);
    const traps = forced(scene);
    expect(traps).toHaveLength(1);
    expect(spawns[0].specs[0].id).toBe("door");
    expect(spawns[0].flags.trapDoorWallId).toBe("wall-door");
  });
  it("a second eligible room in the same scene does NOT also get a trap (only one is guaranteed)", async () => {
    const scene = makeScene([southDoor()]);
    await build(scene);
    await buildPopulateAndUnlockGraphNode(scene, { ...state, layoutPositionByRoomId: { ...state.layoutPositionByRoomId, "room-t": { rank: 2, col: 5 } }, incomingFaceByRoomId: { ...state.incomingFaceByRoomId, "room-t": "north" } }, mk("narrative", { id: "room-t" }), { rank: 2, col: 5, childIds: [], unlock: true });
    expect(forced(scene)).toHaveLength(1);
  });
  it("a room with no door site is NOT forced: no trap, no roll bypass", async () => {
    const scene = makeScene();
    await build(scene);
    expect(forced(scene)).toHaveLength(0);
  });
  it("safe and goal rooms never take the forced trap", async () => {
    for (const room of [mk("safe_entry"), mk("safe_rest"), mk("combat", { isGoal: true })]) {
      const scene = makeScene([southDoor()]);
      await build(scene, room);
      expect(forced(scene)).toHaveLength(0);
    }
  });
  it("a real run (no scratch) is untouched: roll failure gives no trap", async () => {
    runState = { seed: "x" };
    const scene = makeScene([southDoor()]);
    await build(scene);
    expect(forced(scene)).toHaveLength(0);
  });
  it("a room that rolled its own trap but has no door does not use up the guarantee: the next door room still gets the forced trap", async () => {
    roll.succeeds = true;
    const noDoor = makeScene();
    await build(noDoor);
    expect(forced(noDoor)).toHaveLength(1);
    expect(spawns.at(-1).specs[0].id).toBe("floor"); // the normal pick for a site the door trap cannot fit
    expect(noDoor.tokens.some((t) => t.getFlag(MODULE_ID, "scratchForced"))).toBe(false);
    roll.succeeds = false;
    const withDoor = makeScene([southDoor()]);
    await build(withDoor);
    expect(spawns.at(-1).specs[0].id).toBe("door");
  });
  it("the placed forced trap is stamped landed, so the build reports it", async () => {
    const scene = makeScene([southDoor()]);
    await build(scene);
    expect(forced(scene)[0].getFlag(MODULE_ID, "scratchForced")).toBe("landed");
  });
  it("a drifted text hash: the pick comes out as another trap, stamped missed, and no second room is forced", async () => {
    setTrapPlacementTable(new Map([["Made-Up Door Snare", { tag: "door", textHash: "OLD", status: "on" }], ["Made-Up Floor Plate", row("any")]]));
    const scene = makeScene([southDoor()]);
    await build(scene);
    expect(forced(scene)).toHaveLength(1);
    expect(forced(scene)[0].getFlag(MODULE_ID, "scratchForced")).toBe("missed");
  });
});
