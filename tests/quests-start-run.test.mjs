import { describe, it, expect, vi, beforeEach } from "vitest";

// #4270: startDungeonRun stores the quest plan (state.quests) once the FINAL layout is chosen (createRun's own rooms are discarded, so the plan is built from the
// final seed and rooms). Harness copied from dungeon-start-required-enemies.test.mjs (#4147), which turns the Start form's `requiredCreatures` into the stored plan (requiredByRoom, requiredRemainder)
// after the layout is chosen, normalises it, warns on the two named cases, and a lower level gets the parent's remainder
// through useStairs. Harness follows dungeon-levels-start.test.mjs; creatures are made up (public repo).

const saved = vi.hoisted(() => ({ states: [] }));
const placePartyInRoom = vi.fn(async () => {});
const scene = { id: "new-scene", activate: vi.fn(async () => {}), walls: [], createEmbeddedDocuments: vi.fn(async () => {}) };
const ROOMS = Object.fromEntries([
  { id: "room-entry", kind: "safe_entry", isGoal: false },
  ...Array.from({ length: 7 }, (_, i) => ({ id: `room-${i}`, kind: ["narrative", "combat", "puzzle", "combat", "treasure", "narrative", "combat"][i], isGoal: false, setpieceId: i % 3 === 0 ? "sp-ally" : null })),
  { id: "room-7", kind: "combat", isGoal: true },
].map((r) => [r.id, r]));
const COMBAT = ROOMS;
const layout = vi.hoisted(() => ({ rooms: null, hidden: null, seed: "final", reverse: false }));

vi.mock("../scripts/dungeon-runner.mjs", async (orig) => ({
  ...(await orig()),
  createRun: vi.fn(async (args) => ({ ...args, seed: "s", rooms: [] })),
  replaceRunState: vi.fn(async (_id, st) => { saved.states.push(JSON.parse(JSON.stringify(st))); }),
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
    seed: layout.seed, seedOrigin: "x", reseedTries: 0, ms: 0,
    layout: {
      rooms: layout.rooms ?? COMBAT,
      edges: { "room-entry": [] }, stubEdges: null, walledEdges: [], layoutEdges: {},
      hiddenRooms: layout.hidden ?? [], hiddenEdges: {}, hiddenIncomingByRoomId: {},
      layoutPositionByRoomId: Object.fromEntries(Object.keys(layout.rooms ?? COMBAT).map((id, i, all) => [id, { rank: layout.reverse ? all.length - i : i, col: 0 }])),
      incomingFaceByRoomId: {}, maxRank: 3, maxCol: 0,
    },
  })),
}));
vi.mock("../scripts/data-loader.mjs", async (orig) => ({ ...(await orig()), loadDungeonSetpieces: vi.fn(async () => [{ id: "sp-ally", kind: "narrative", archetype: "ally" }, { id: "sp-lore", kind: "narrative", archetype: "lore" }]) }));
vi.mock("../scripts/dungeon-customization-fulfillment.mjs", () => ({ fulfillPendingCustomizations: vi.fn() }));
vi.mock("../scripts/foundry-api.mjs", async (orig) => ({ ...(await orig()), makeFoundryApi: vi.fn(() => ({ partyLevel: vi.fn(async () => 3) })) }));

const warn = vi.fn();
function stubs() {
  globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (B) => B } }, utils: { escapeHTML: (s) => String(s) } };
  globalThis.game = {
    user: { isGM: true },
    actors: { party: { members: Array.from({ length: 4 }, (_, i) => ({ id: `a${i}`, type: "character" })) } },
    i18n: { localize: (k) => k, format: (k, d) => `${k}:${JSON.stringify(d ?? {})}` },
    settings: { get: () => ({}) },
  };
  globalThis.ui = { notifications: { error: vi.fn(), warn } };
}

import { buildQuestPlan } from "../scripts/quests.mjs";
import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";
registerGenerator(DefaultGenerator);

let startDungeonRun;
beforeEach(async () => {
  stubs();
  warn.mockClear();
  saved.states.length = 0;
  layout.rooms = null;
  layout.hidden = null;
  layout.seed = "final";
  layout.reverse = false;
  ({ startDungeonRun } = await import("../scripts/ui/dungeon-app.mjs"));
});

const base = { roomCount: 8, traits: [], excludeTraits: [], previousSceneId: "origin", hostUserId: null, difficulty: "moderate", environment: null };
const stored = () => saved.states.at(-1);

describe("startDungeonRun stores the quest plan (#4270)", () => {
  it("a real run gets state.quests built from the FINAL seed and rooms: beats on its narrative/puzzle rooms, side quests on real rooms", async () => {
    await startDungeonRun({ ...base });
    const q = stored().quests;
    expect(q.version).toBe(1);
    expect(q.main.beats.length).toBeGreaterThanOrEqual(1);
    for (const b of q.main.beats) expect(["narrative", "puzzle"]).toContain(ROOMS[b.roomId].kind);
    for (const s of q.side) { expect(ROOMS[s.roomId].isGoal).toBe(false); expect(ROOMS[s.roomId].kind).not.toBe("safe_entry"); }
    expect(stored().seed).toBe("final");
    // exactly the leaf's plan for the FINAL seed ("final", not createRun's own "s"), the final rooms, the sp archetypes and the layout ranks
    const archetypes = { "sp-ally": "ally", "sp-lore": "lore" };
    const pos = Object.fromEntries(Object.keys(ROOMS).map((id, i) => [id, { rank: i, col: 0 }]));
    expect(q).toEqual(buildQuestPlan({ seed: "final", rooms: ROOMS, hiddenRooms: [], layoutPositionByRoomId: pos, setpieceArchetypes: archetypes, templates: {} }));
    expect(q).not.toEqual(buildQuestPlan({ seed: "s", rooms: ROOMS, hiddenRooms: [], layoutPositionByRoomId: pos, setpieceArchetypes: archetypes, templates: {} }));
  });
  it("the plan is the same for the same final seed (and survives the settings round trip unchanged)", async () => {
    await startDungeonRun({ ...base });
    await startDungeonRun({ ...base });
    expect(saved.states[0].quests).toBeDefined();
    expect(saved.states[0].quests).toEqual(saved.states[1].quests);
    const { getRunState, replaceRunState } = await vi.importActual("../scripts/dungeon-runner.mjs");
    const store = {};
    const settingsRef = { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } };
    await replaceRunState("new-scene", stored(), { settingsRef });
    expect(getRunState("new-scene", { settingsRef }).quests).toEqual(stored().quests);
  });
  it("a scratch run stores no quests", async () => {
    await startDungeonRun({ ...base, scratch: { runId: "t1" } });
    expect("quests" in stored()).toBe(false);
  });
  it("hidden rooms are left out of the plan", async () => {
    layout.hidden = ["room-0", "room-2", "room-5"];
    await startDungeonRun({ ...base });
    const q = stored().quests;
    expect(q.main).toBeNull();
    for (const s of q.side) expect(layout.hidden).not.toContain(s.roomId);
  });
  it("the beats follow the layout's rank order, not the listing order", async () => {
    layout.reverse = true;
    await startDungeonRun({ ...base });
    const ids = Object.keys(ROOMS);
    const pos = Object.fromEntries(ids.map((id, i) => [id, { rank: ids.length - i, col: 0 }]));
    const archetypes = { "sp-ally": "ally", "sp-lore": "lore" };
    expect(stored().quests).toEqual(buildQuestPlan({ seed: "final", rooms: ROOMS, hiddenRooms: [], layoutPositionByRoomId: pos, setpieceArchetypes: archetypes, templates: {} }));
    const ranks = stored().quests.main.beats.map((b) => pos[b.roomId].rank);
    expect(ranks).toEqual(ranks.slice().sort((a, b) => a - b));
    expect(ranks.length).toBeGreaterThan(1);
  });
  it("an ally goal occurs, and only on a narrative room whose setpiece has the ally archetype (the archetype map is read from the loaded setpieces)", async () => {
    let allies = 0;
    for (let k = 0; k < 60; k += 1) {
      layout.seed = `seed-${k}`;
      await startDungeonRun({ ...base });
      for (const s of stored().quests.side) if (s.type === "ally") { allies += 1; expect(ROOMS[s.roomId].setpieceId).toBe("sp-ally"); }
    }
    expect(allies).toBeGreaterThan(0);
  });
});
