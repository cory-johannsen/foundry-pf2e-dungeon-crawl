import { describe, it, expect, vi, beforeEach } from "vitest";

// #754: build-time trap placement is independent of room kind.
const roll = vi.hoisted(() => ({ succeeds: true, corridor: false }));
const overshoot = vi.hoisted(() => ({ on: false }));
const calls = vi.hoisted(() => ({ order: [], spawns: [], selects: [], origFootprint: null, placement: null }));

vi.mock("../scripts/dungeon-deck.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  trapRollSucceeds: vi.fn(() => roll.succeeds),
  corridorTrapRollSucceeds: vi.fn(() => roll.corridor),
}));
// #779: lets a test lengthen the last corridor segment by half a cell, reproducing the fractional-length
// overshoot of corridorTilesForSegments (one extra cell past the corridor, inside the destination room).
vi.mock("../scripts/dungeon-layout.mjs", async (importOriginal) => {
  const orig = await importOriginal();
  return {
    ...orig,
    buildEdgeCorridor: (...a) => {
      const r = orig.buildEdgeCorridor(...a);
      if (!overshoot.on || !r?.corridorSegments?.length) return r;
      const segs = r.corridorSegments.map((x) => ({ ...x }));
      const last = segs[segs.length - 1];
      if (last.gh >= last.gw) last.gh += 0.5; else last.gw += 0.5;
      return { ...r, corridorSegments: segs };
    },
  };
});
vi.mock("../scripts/encounter-generator.mjs", () => ({
  generateEncounter: vi.fn(async ({ scene, extraFlags }) => {
    calls.order.push("encounter");
    scene.addToken({ dungeonSlot: extraFlags["pf2e-dungeon-crawl"].dungeonSlot });
  }),
}));
vi.mock("../scripts/trap-library.mjs", () => ({
  selectTrap: vi.fn(async (args) => { calls.selects.push(args); return { pack: "pf2e.hazards", id: "trap1", ...(calls.placement ? { placement: calls.placement } : {}) }; }),
}));
vi.mock("../scripts/trap-mechanics.mjs", async (importOriginal) => {
  const orig = await importOriginal();
  calls.origFootprint = orig.trapFootprintSize;
  return { ...orig, trapFootprintSize: vi.fn((...a) => orig.trapFootprintSize(...a)) };
});
vi.mock("../scripts/foundry-api.mjs", () => ({
  makeFoundryApi: (scene) => ({
    partyLevel: async () => 3,
    spawnCreatures: async (specs, { extraFlags, originArea }) => {
      calls.order.push("trap");
      calls.spawns.push({ specs, originArea });
      scene?.addToken({ ...extraFlags["pf2e-dungeon-crawl"] });
      return [{ actorId: "no-such-actor", tokenId: "t" }];
    },
  }),
}));

import { buildPopulateAndUnlockGraphNode } from "../scripts/dungeon-scene.mjs";
import { trapRollSucceeds, corridorTrapRollSucceeds, depthBiasFor, applyDifficultyShift } from "../scripts/dungeon-deck.mjs";
import { trapFootprintSize } from "../scripts/trap-mechanics.mjs";
import { splitmix32, seedFromString } from "../scripts/prng.mjs";
import { corridorTilesForSegments, corridorTrapCandidateCells, populateSlotTrap, effectiveRoomBias } from "../scripts/dungeon-scene.mjs";
import { buildEdgeCorridor, roomRect, doorSlotsForFace } from "../scripts/dungeon-layout.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function makeScene() {
  let n = 0;
  const scene = {
    id: "test-scene", walls: [], tiles: [], tokens: [],
    addToken(flags) {
      scene.tokens.push({ id: `tok-${n += 1}`, flags: { [MODULE_ID]: flags }, getFlag: (m, k) => flags[k] });
    },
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

const F = "room-f";
const S = "room-s";
const stateOf = () => {
  const edges = { [F]: [S] };
  return {
    seed: "door-site-seed", maxRank: 3, difficulty: "standard", hiddenRooms: [],
    layoutPositionByRoomId: { [F]: { rank: 0, col: 2 }, [S]: { rank: 1, col: 2 } },
    incomingFaceByRoomId: { [F]: "north", [S]: "north" },
    edges, layoutEdges: edges, hiddenIncomingByRoomId: {}, hiddenEdges: {},
  };
};
const mk = (id, kind = "narrative") => ({ id, kind, isGoal: false, locationTag: null, artVariant: 0, setpieceId: null });
const buildRoom = (scene, st, id, rank) => buildPopulateAndUnlockGraphNode(scene, st, mk(id), { rank, col: 2, childIds: id === F ? [S] : [], unlock: false });
const doorSite = (id) => calls.selects.filter((s) => s.site?.kind === "room").at(-1)?.site;

beforeEach(() => {
  roll.succeeds = true;
  roll.corridor = false;
  calls.order.length = 0; calls.spawns.length = 0; calls.selects.length = 0; calls.placement = null;
  globalThis.CONST = {
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
    WALL_SENSE_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
  };
  globalThis.game = { actors: { party: { members: [] }, get: () => null }, settings: { get: () => ({}) }, i18n: { localize: (k) => k, format: (k) => k } };
  globalThis.ui = { notifications: { warn: () => {} } };
  globalThis.fetch = async () => ({ json: async () => [] });
  globalThis.Actor = { createDocuments: async () => [{ getTokenDocument: async () => { throw new Error("no token docs"); }, delete: async () => {} }] };
});

// #4138 remainder: the REAL builder chain (parent built first, then the child) hands populateSlotTrap a site whose door cells come from the walls the build made.
describe("a built room's trap site has its door", () => {
  it("the child room's own entrance door (the reveal door, on its border) is a door cell", async () => {
    const scene = makeScene();
    const st = stateOf();
    await buildRoom(scene, st, F, 0);
    await buildRoom(scene, st, S, 1);
    const site = doorSite(S);
    const rect = roomRect(st.seed, S, 1, 2);
    expect(site.doorCells.length).toBeGreaterThan(0);
    for (const c of site.doorCells) {
      expect(c.gx >= rect.gx && c.gx < rect.gx + rect.gw && c.gy >= rect.gy && c.gy < rect.gy + rect.gh).toBe(true);
      expect(scene.walls.find((w) => w.id === c.wallId)).toBeTruthy();
    }
  });
});

const trapOf = (scene, id) => scene.tokens.find((t) => t.getFlag(MODULE_ID, "trapHazard") && t.getFlag(MODULE_ID, "dungeonSlot") === id);

describe("a normal generation places a door trap on the entrance door", () => {
  it("a `door` pick lands on the child's door cell and is linked to the reveal door's real wall id", async () => {
    calls.placement = { tag: "door" };
    const scene = makeScene();
    const st = stateOf();
    await buildRoom(scene, st, F, 0);
    await buildRoom(scene, st, S, 1);
    const reveal = scene.walls.find((w) => w.flags?.[MODULE_ID]?.dungeonRevealDoorForSlot === S);
    expect(reveal).toBeTruthy();
    const trap = trapOf(scene, S);
    expect(trap).toBeTruthy();
    expect(trap.getFlag(MODULE_ID, "trapDoorWallId")).toBe(reveal.id);
    const spawn = calls.spawns.at(-1);
    expect(spawn.specs[0].tokenSize).toEqual({ width: 1, height: 1 });
    // the trap's cell is the room-side cell of the reveal door
    const rect = roomRect(st.seed, S, 1, 2);
    expect(spawn.originArea.x / 100).toBeGreaterThanOrEqual(rect.gx);
    expect(Math.floor(reveal.c[0] / 100)).toBe(spawn.originArea.x / 100);
  });

  it("a hidden connection's sealed doors are not door cells", async () => {
    const scene = makeScene();
    const st = stateOf();
    st.hiddenRooms = [S];
    await buildRoom(scene, st, F, 0);
    await buildRoom(scene, st, S, 1);
    expect(doorSite(S).doorCells).toEqual([]);
  });

  it("the parent's gate door (on the parent's own exit border) is not the child's door cell", async () => {
    const scene = makeScene();
    const st = stateOf();
    await buildRoom(scene, st, F, 0);
    await buildRoom(scene, st, S, 1);
    const gate = scene.walls.find((w) => w.flags?.[MODULE_ID]?.dungeonDoorToRoomId === S);
    expect(gate).toBeTruthy();
    expect(doorSite(S).doorCells.map((c) => c.wallId)).not.toContain(gate.id);
  });

  it("named limit: no locked door lies on a room's border when it is populated (gate doors are built with the children), so a lockedDoor trap has no site", async () => {
    const scene = makeScene();
    const st = stateOf();
    await buildRoom(scene, st, F, 0);
    await buildRoom(scene, st, S, 1);
    expect(doorSite(S).lockedDoorCells).toEqual([]);
  });

  it("pit, wall-cell and corridor sites are unchanged by the door read", async () => {
    const scene = makeScene();
    const st = stateOf();
    await buildRoom(scene, st, F, 0);
    await buildRoom(scene, st, S, 1);
    const site = doorSite(S);
    const rect = roomRect(st.seed, S, 1, 2);
    expect(site.pitBlocks.length).toBe((rect.gw - 1) * (rect.gh - 1) - 0);
    expect(site.wallCells.length).toBe(2 * rect.gw + 2 * rect.gh - 4);
  });
});
