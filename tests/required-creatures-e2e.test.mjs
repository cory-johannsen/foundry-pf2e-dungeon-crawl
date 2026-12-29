import { describe, it, expect, vi, beforeEach } from "vitest";

// #4147 end to end (the #4130 lesson: a test that stops before the executor misses the gate that drops the pick).
// Start form values -> real startDungeonRun (real planner, stored state) -> the real room builder
// (buildPopulateAndUnlockGraphNode) -> the real populateSlotEncounter -> the real generateEncounter -> spawnCreatures.
// Mocked: Foundry I/O (scene creation, the api that spawns tokens, the compendium), the layout, and the roster generator
// (the filler it is handed is asserted). Creatures are made up (public repo).
const spawned = vi.hoisted(() => ({ calls: [], rosterArgs: [] }));
const saved = vi.hoisted(() => ({ states: [] }));
const layout = vi.hoisted(() => ({ rooms: {}, pos: {} }));

vi.mock("../scripts/dungeon-deck.mjs", async (orig) => ({ ...(await orig()), trapRollSucceeds: vi.fn(() => false), corridorTrapRollSucceeds: vi.fn(() => false) }));
vi.mock("../scripts/foundry-api.mjs", () => ({
  makeFoundryApi: () => ({
    partyLevel: async () => 3,
    postChatCard: async () => {},
    spawnCoverItems: async () => {},
    listCreatureTraits: async () => [],
    spawnCreatures: async (specs, opts) => {
      spawned.calls.push({ specs, flags: opts?.extraFlags?.["pf2e-dungeon-crawl"] ?? {} });
      scenePart.scene?.addToken({ ...(opts?.extraFlags?.["pf2e-dungeon-crawl"] ?? {}) }); // the placed token carries the room's dungeonSlot flag, which is what isSlotPopulated reads
      return specs.map((_, i) => ({ actorId: `a${spawned.calls.length}-${i}`, tokenId: `t${spawned.calls.length}-${i}` }));
    },
  }),
}));
vi.mock("../scripts/encounter-deck.mjs", () => ({ buildEncounterDeck: vi.fn(() => []), dealEncounter: vi.fn(() => ({ resolved: [] })) }));
vi.mock("../scripts/generator-registry.mjs", async (orig) => ({
  ...(await orig()),
  getGenerator: vi.fn(() => ({
    generateEncounterRoster: async (args) => { spawned.rosterArgs.push(args); return { foes: [{ pack: "test.pack", id: "filler", name: "Filler", level: 1, count: 1 }], friend: null, twins: null, lurker: null }; },
    buildRoomSequence: () => [],
  })),
}));
vi.mock("../scripts/data-loader.mjs", async (orig) => ({ ...(await orig()), loadCreatureArt: vi.fn(async () => []), loadCreatureEnvironments: vi.fn(async () => ({ creatures: {} })), loadDungeonSetpieces: vi.fn(async () => []), loadEncounterMaps: vi.fn(async () => []) }));
vi.mock("../scripts/creature-art.mjs", () => ({ findCreatureArt: vi.fn(() => null), creatureArtPath: vi.fn((f) => f) }));
vi.mock("../scripts/dungeon-combat.mjs", async (orig) => ({ ...(await orig()), startCombatForEncounterId: vi.fn(async () => {}), stageCombatForEncounterId: vi.fn(async () => {}) }));
vi.mock("../scripts/cover-items.mjs", () => ({ chooseCoverItemTypes: vi.fn(() => []) }));
vi.mock("../scripts/dungeon-customization-fulfillment.mjs", () => ({ fulfillPendingCustomizations: vi.fn() }));
vi.mock("../scripts/dungeon-runner.mjs", async (orig) => ({
  ...(await orig()),
  createRun: vi.fn(async (args) => ({ ...args, seed: "s", rooms: [] })),
  replaceRunState: vi.fn(async (_id, st) => { saved.states.push(JSON.parse(JSON.stringify(st))); }),
  roomsToEagerlyBuild: vi.fn(() => []),
}));
vi.mock("../scripts/dungeon-reseed.mjs", async (orig) => ({
  ...(await orig()),
  chooseRunLayout: vi.fn(async () => ({
    seed: "final", seedOrigin: "x", reseedTries: 0, ms: 0,
    layout: { rooms: layout.rooms, edges: {}, stubEdges: null, walledEdges: [], layoutEdges: {}, hiddenRooms: [], hiddenEdges: {}, hiddenIncomingByRoomId: {}, layoutPositionByRoomId: layout.pos, incomingFaceByRoomId: { c1: "north", c2: "north", g: "north" }, maxRank: 3, maxCol: 2 },
  })),
}));
const scenePart = vi.hoisted(() => ({ scene: null }));
vi.mock("../scripts/dungeon-scene.mjs", async (orig) => ({
  ...(await orig()),
  createDungeonScene: vi.fn(async () => scenePart.scene),
  resizeSceneForLayout: vi.fn(async () => {}),
  buildPopulateAndUnlockGraphNode: vi.fn(async () => {}), // startDungeonRun's own eager builds are skipped; the test drives the REAL builder below
  placePartyInRoom: vi.fn(async () => {}),
  focusCameraOnRoom: vi.fn(),
  unlockDoorsFromRoom: vi.fn(async () => {}),
  isSlotBuilt: vi.fn(() => true),
}));

import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";
registerGenerator(DefaultGenerator);
import { xpBudget, xpCeilingTierForDepth, xpFor } from "../scripts/encounter-roster.mjs";
import { applyDifficultyShift, depthBiasFor } from "../scripts/dungeon-deck.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
function makeScene() {
  let n = 0;
  const scene = {
    id: "scene-e2e", walls: [], tiles: [], tokens: [], activate: vi.fn(async () => {}),
    addToken(flags) { scene.tokens.push({ id: `tok-${n += 1}`, flags: { [MODULE_ID]: flags }, getFlag: (m, k) => flags[k] }); },
    async createEmbeddedDocuments(type, docs) {
      return docs.map((d) => { n += 1; const doc = { id: `${type}-${n}`, ...d, getFlag: (m, k) => d.flags?.[m]?.[k], update: async () => {} }; (type === "Wall" ? scene.walls : type === "Tile" ? scene.tiles : []).push(doc); return doc; });
    },
    async deleteEmbeddedDocuments() {},
  };
  return scene;
}

const ogre = { pack: "test.pack", id: "ogre", name: "Ogre", level: 4, count: 2 };
beforeEach(() => {
  spawned.calls.length = 0; spawned.rosterArgs.length = 0; saved.states.length = 0;
  scenePart.scene = makeScene();
  layout.rooms = {
    "room-entry": { id: "room-entry", kind: "safe_entry", isGoal: false },
    c1: { id: "c1", kind: "combat", isGoal: false, locationTag: null, artVariant: 0, setpieceId: null },
    g: { id: "g", kind: "combat", isGoal: true, locationTag: null, artVariant: 0, setpieceId: null },
  };
  layout.pos = { "room-entry": { rank: 0, col: 1 }, c1: { rank: 1, col: 1 }, g: { rank: 3, col: 1 } };
  globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (B) => B, DialogV2: { wait: vi.fn() } } }, utils: { escapeHTML: (s) => String(s), mergeObject: (a, b) => ({ ...a, ...b }) } };
  globalThis.CONST = { WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 }, WALL_SENSE_TYPES: { NONE: 0, NORMAL: 20 }, WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 } };
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.game = {
    user: { isGM: true },
    actors: { party: { members: Array.from({ length: 4 }, (_, i) => ({ id: `a${i}`, type: "character" })), get: () => null }, get: () => null },
    i18n: { localize: (k) => k, format: (k, d) => `${k}:${d?.name ?? ""}` },
    settings: { get: () => ({}) },
    packs: { get: () => ({ getDocument: async () => ({ id: "ok" }) }) },
  };
  globalThis.ui = { notifications: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } };
  globalThis.canvas = { scene: scenePart.scene, tokens: { placeables: [] } };
  globalThis.fetch = async () => ({ json: async () => [] });
  globalThis.Actor = { createDocuments: async () => [{ getTokenDocument: async () => { throw new Error("no token docs in fake"); }, delete: async () => {} }] };
});

async function startAndBuild(requiredCreatures) {
  const { startDungeonRun } = await import("../scripts/ui/dungeon-app.mjs");
  await startDungeonRun({ roomCount: 4, traits: [], excludeTraits: [], previousSceneId: "o", hostUserId: null, difficulty: "moderate", environment: null, requiredCreatures });
  const state = saved.states.at(-1);
  const { buildPopulateAndUnlockGraphNode } = await vi.importActual("../scripts/dungeon-scene.mjs");
  const build = (roomId, scene = scenePart.scene) => buildPopulateAndUnlockGraphNode(scene, state, state.rooms[roomId], { rank: state.layoutPositionByRoomId[roomId].rank, col: state.layoutPositionByRoomId[roomId].col, childIds: [], unlock: false });
  return { state, build };
}
const creatureSpawns = (id) => spawned.calls.flatMap((c) => c.specs.map((s) => ({ s, flags: c.flags }))).filter((x) => x.s.id === id);

describe("required enemies, Start form values to the placed roster (#4147)", () => {
  it("the pinned creature is spawned in the combat room its plan names, tagged with that room, and the generator gets only the filler", async () => {
    const { state, build } = await startAndBuild([ogre]);
    const planned = Object.entries(state.requiredByRoom);
    expect(planned.length).toBeGreaterThan(0);
    const [roomId, pins] = planned[0];
    await build(roomId);
    const placed = creatureSpawns("ogre");
    expect(placed.length).toBe(pins.find((p) => p.id === "ogre").count);
    expect(placed.every((x) => x.flags.dungeonSlot === roomId)).toBe(true);
    const room = state.rooms[roomId];
    const bias = applyDifficultyShift(depthBiasFor({ rank: state.layoutPositionByRoomId[roomId].rank, maxRank: state.maxRank, isGoal: room.isGoal }), state.difficulty);
    const cap = xpBudget(xpCeilingTierForDepth(bias), 4);
    const used = pins.reduce((n, p) => n + p.count * xpFor(p.level - 3), 0);
    if (cap - used > 0) expect(spawned.rosterArgs.at(-1).xpCapOverride).toBe(cap - used);
  });
  it("a room the plan gave nothing builds exactly as before: no override, no pinned creature", async () => {
    const { state, build } = await startAndBuild([ogre]);
    const empty = ["c1", "g"].find((id) => !state.requiredByRoom[id]);
    if (!empty) return; // both rooms got a copy: the other test covers it
    await build(empty);
    expect("xpCapOverride" in spawned.rosterArgs.at(-1)).toBe(false);
    expect(creatureSpawns("ogre")).toHaveLength(0);
  });
  it("every copy the plan placed spawns exactly once across the whole dungeon (no copy missing, none doubled)", async () => {
    const { state, build } = await startAndBuild([ogre]);
    for (const id of ["c1", "g"]) await build(id);
    const planned = Object.values(state.requiredByRoom).flat().reduce((n, p) => n + p.count, 0);
    expect(creatureSpawns("ogre")).toHaveLength(planned);
    expect(planned + state.requiredRemainder.reduce((n, p) => n + p.count, 0)).toBe(2);
  });
  it("a build RETRY (the room's encounter failed once) places the same creatures from the stored plan, never a second set", async () => {
    const { state, build } = await startAndBuild([ogre]);
    const roomId = Object.keys(state.requiredByRoom)[0];
    const failing = vi.spyOn(globalThis.ui.notifications, "warn");
    const scene = scenePart.scene;
    await build(roomId, scene);
    const afterFirst = creatureSpawns("ogre").length;
    await build(roomId, scene); // the room is populated: the builder skips it, so no second set
    expect(creatureSpawns("ogre")).toHaveLength(afterFirst);
    // Simulate the failed population: no token carries the room's slot, then the retry runs from the same stored state.
    scene.tokens.length = 0;
    spawned.calls.length = 0;
    await build(roomId, scene);
    expect(creatureSpawns("ogre")).toHaveLength(afterFirst); // the same copies again, from the stored plan
    failing.mockRestore();
  });
  // #4182 (added late, after the implementation): the scratch hook's `combatRooms: 0`, through the REAL startDungeonRun and planner.
  it("a scratch run with noCombatRooms stores no combat room, shows the NoCombatRoom notice and plans nothing; without it the same layout does plan", async () => {
    const { startDungeonRun } = await import("../scripts/ui/dungeon-app.mjs");
    const base = { roomCount: 4, traits: [], excludeTraits: [], previousSceneId: null, hostUserId: null, difficulty: "moderate", environment: null, requiredCreatures: [ogre] };
    await startDungeonRun({ ...base, scratch: { runId: "r1", noCombatRooms: true } });
    const state = saved.states.at(-1);
    expect(Object.values(state.rooms).filter((r) => r.kind === "combat")).toHaveLength(0);
    expect(state.scratch.noCombatRooms).toBe(true);
    expect(state.requiredByRoom ?? {}).toEqual({});
    expect(globalThis.ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Dungeon.RequiredEnemies.NoCombatRoom");
    globalThis.ui.notifications.warn.mockClear();
    await startDungeonRun({ ...base, scratch: { runId: "r2" } });
    const plain = saved.states.at(-1);
    expect(Object.values(plain.rooms).filter((r) => r.kind === "combat").length).toBeGreaterThan(0);
    expect("noCombatRooms" in plain.scratch).toBe(false);
    expect(globalThis.ui.notifications.warn).not.toHaveBeenCalledWith("PF2EDC.Dungeon.RequiredEnemies.NoCombatRoom");
  });
});
