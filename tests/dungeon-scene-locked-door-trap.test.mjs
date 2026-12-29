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
const S2 = "room-s2";
const mk = (id, kind = "narrative") => ({ id, kind, isGoal: false, locationTag: null, artVariant: 0, setpieceId: null });
const stateOf = (extra = {}) => {
  const edges = { [F]: [S], ...extra.edges };
  return {
    seed: "locked-gate-seed", maxRank: 3, difficulty: "standard", hiddenRooms: [],
    layoutPositionByRoomId: { [F]: { rank: 0, col: 2 }, [S]: { rank: 1, col: 2 }, ...extra.pos },
    incomingFaceByRoomId: { [F]: "north", [S]: "north", ...extra.faces },
    edges, layoutEdges: edges, hiddenIncomingByRoomId: {}, hiddenEdges: {},
    rooms: { [F]: mk(F), [S]: mk(S), [S2]: mk(S2) },
  };
};
const buildRoom = (scene, st, id) => {
  const pos = st.layoutPositionByRoomId[id];
  return buildPopulateAndUnlockGraphNode(scene, st, mk(id), { rank: pos.rank, col: pos.col, childIds: st.edges[id] ?? [], unlock: false });
};
const trapsOf = (scene, id) => scene.tokens.filter((t) => t.getFlag(MODULE_ID, "trapHazard") && t.getFlag(MODULE_ID, "dungeonSlot") === id);

beforeEach(() => {
  roll.succeeds = true; roll.corridor = false;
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

// #4193: a room's trap is placed once its exit gates exist (a gate is built with the CHILD), so a lockedDoor trap has a locked door. REAL builder chain, parent then child.
describe("a parent's trap waits for its children's gates", () => {
  it("the parent's trap is placed only after its last child is built; the leaf's at its own build", async () => {
    const scene = makeScene(); const st = stateOf();
    await buildRoom(scene, st, F);
    expect(trapsOf(scene, F)).toHaveLength(0);
    await buildRoom(scene, st, S);
    expect(trapsOf(scene, F)).toHaveLength(1);
    expect(trapsOf(scene, S)).toHaveLength(1);
  });
  it("the parent's site now has the locked gate, and a lockedDoor trap is linked to the real gate wall", async () => {
    calls.placement = { tag: "lockedDoor" };
    const scene = makeScene(); const st = stateOf();
    await buildRoom(scene, st, F);
    await buildRoom(scene, st, S);
    const gate = scene.walls.find((w) => w.flags?.[MODULE_ID]?.dungeonDoorToRoomId === S);
    expect(gate).toBeTruthy();
    expect(gate.ds).toBe(2);
    const trap = trapsOf(scene, F)[0];
    expect(trap.getFlag(MODULE_ID, "trapDoorWallId")).toBe(gate.id);
    const fSite = calls.selects.find((s) => s.site?.lockedDoorCells?.length);
    expect(fSite.site.lockedDoorCells.map((c) => c.wallId)).toContain(gate.id);
  });
  it("re-running the builds places no second trap (reseed, retry)", async () => {
    const scene = makeScene(); const st = stateOf();
    for (let i = 0; i < 2; i += 1) { await buildRoom(scene, st, F); await buildRoom(scene, st, S); }
    expect(trapsOf(scene, F)).toHaveLength(1);
    expect(trapsOf(scene, S)).toHaveLength(1);
  });
  it("a fork: the parent is placed after its LAST child only", async () => {
    const scene = makeScene();
    const st = stateOf({ edges: { [F]: [S, S2] }, pos: { [S2]: { rank: 1, col: 4 } }, faces: { [S2]: "north" } });
    await buildRoom(scene, st, F);
    await buildRoom(scene, st, S);
    expect(trapsOf(scene, F)).toHaveLength(0);
    await buildRoom(scene, st, S2);
    expect(trapsOf(scene, F)).toHaveLength(1);
  });
  it("a failing placement is caught: the room build still resolves", async () => {
    const lib = await import("../scripts/trap-library.mjs");
    vi.mocked(lib.selectTrap).mockImplementationOnce(async () => { throw new Error("boom"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const scene = makeScene(); const st = stateOf();
    await expect(buildRoom(scene, st, S)).resolves.not.toThrow(); // S is a leaf: its own placement runs at its build
    expect(err.mock.calls.some((c) => String(c[0]).includes("#4193"))).toBe(true);
    err.mockRestore();
  });
  it("placeRoomTrap is exported", async () => {
    const m = await import("../scripts/dungeon-scene.mjs");
    expect(typeof m.placeRoomTrap).toBe("function");
  });
});
