import { describe, it, expect, vi, beforeEach } from "vitest";

// #4147: startDungeonRun turns the Start form's `requiredCreatures` into the stored plan (requiredByRoom, requiredRemainder)
// after the layout is chosen, normalises it, warns on the two named cases, and a lower level gets the parent's remainder
// through useStairs. Harness follows dungeon-levels-start.test.mjs; creatures are made up (public repo).

const saved = vi.hoisted(() => ({ states: [] }));
const placePartyInRoom = vi.fn(async () => {});
const scene = { id: "new-scene", activate: vi.fn(async () => {}), walls: [], createEmbeddedDocuments: vi.fn(async () => {}) };
const COMBAT = { "room-entry": { id: "room-entry", kind: "safe_entry", isGoal: false }, c1: { id: "c1", kind: "combat", isGoal: false }, c2: { id: "c2", kind: "combat", isGoal: false }, g: { id: "g", kind: "combat", isGoal: true } };
const layout = vi.hoisted(() => ({ rooms: null }));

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
    seed: "final", seedOrigin: "x", reseedTries: 0, ms: 0,
    layout: {
      rooms: layout.rooms ?? COMBAT,
      edges: { "room-entry": [] }, stubEdges: null, walledEdges: [], layoutEdges: {},
      hiddenRooms: [], hiddenEdges: {}, hiddenIncomingByRoomId: {},
      layoutPositionByRoomId: { "room-entry": { rank: 0, col: 0 }, c1: { rank: 1, col: 0 }, c2: { rank: 2, col: 0 }, g: { rank: 3, col: 0 } },
      incomingFaceByRoomId: {}, maxRank: 3, maxCol: 0,
    },
  })),
}));
vi.mock("../scripts/data-loader.mjs", async (orig) => ({ ...(await orig()), loadDungeonSetpieces: vi.fn(async () => []) }));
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

import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";
registerGenerator(DefaultGenerator);

let startDungeonRun;
beforeEach(async () => {
  stubs();
  warn.mockClear();
  saved.states.length = 0;
  layout.rooms = null;
  ({ startDungeonRun } = await import("../scripts/ui/dungeon-app.mjs"));
});

const base = { roomCount: 4, traits: [], excludeTraits: [], previousSceneId: "origin", hostUserId: null, difficulty: "moderate", environment: null };
const ogre = { pack: "test.pack", id: "ogre", name: "Ogre", level: 2, count: 2 };
const stored = () => saved.states.at(-1);
const placedTotal = (st) => Object.values(st.requiredByRoom).flat().reduce((n, p) => n + p.count, 0);

describe("startDungeonRun requiredCreatures (#4147)", () => {
  it("stores the plan on the run state: every copy is placed in a combat room, none in a non-combat room", async () => {
    await startDungeonRun({ ...base, requiredCreatures: [ogre] });
    const st = stored();
    expect(placedTotal(st) + st.requiredRemainder.reduce((n, p) => n + p.count, 0)).toBe(2);
    expect(Object.keys(st.requiredByRoom).every((id) => COMBAT[id].kind === "combat")).toBe(true);
    expect(st.requiredRemainder).toEqual([]);
  });
  it("the stored plan survives the settings round trip (live shape: a plain JSON object under dungeonRuns)", async () => {
    await startDungeonRun({ ...base, requiredCreatures: [ogre] });
    const { getRunState, replaceRunState } = await vi.importActual("../scripts/dungeon-runner.mjs");
    const store = {};
    const settingsRef = { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } };
    await replaceRunState("new-scene", stored(), { settingsRef });
    const back = getRunState("new-scene", { settingsRef });
    expect(back.requiredByRoom).toEqual(stored().requiredByRoom);
    expect(back.requiredRemainder).toEqual([]);
  });
  it("a run with no required enemies keeps today's state shape (neither field present) and warns of nothing", async () => {
    await startDungeonRun({ ...base });
    await startDungeonRun({ ...base, requiredCreatures: [] });
    for (const st of saved.states) expect("requiredByRoom" in st || "requiredRemainder" in st).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
  it("a plan is deterministic for the same layout seed and list", async () => {
    await startDungeonRun({ ...base, requiredCreatures: [ogre, { ...ogre, id: "troll", level: 5, count: 1 }] });
    await startDungeonRun({ ...base, requiredCreatures: [ogre, { ...ogre, id: "troll", level: 5, count: 1 }] });
    expect(saved.states[0].requiredByRoom).toEqual(saved.states[1].requiredByRoom);
  });
  it("normalises the list: non-array, bad rows, negative/fractional/absurd counts and duplicates never throw", async () => {
    await startDungeonRun({ ...base, requiredCreatures: "ogre" });
    expect("requiredByRoom" in stored()).toBe(false); // non-array = none
    await startDungeonRun({ ...base, requiredCreatures: [null, 7, { id: "x" }, { ...ogre, id: "neg", count: -3 }, { ...ogre, id: "frac", count: 2.9 }, { ...ogre, id: "big", count: 9999 }, { ...ogre, id: "neg", count: 1 }] });
    const all = [...Object.values(stored().requiredByRoom).flat(), ...stored().requiredRemainder];
    const total = (id) => all.filter((p) => p.id === id).reduce((n, p) => n + p.count, 0);
    expect(total("neg")).toBe(2); // -3 becomes 1, the duplicate adds 1
    expect(total("frac")).toBe(2); // floored
    expect(total("big")).toBe(20); // clamped at the pin maximum
    expect(total("x")).toBe(0); // a row with no pack or level is dropped
  });
  it("no combat room: warns on the Start form and puts everything in the remainder", async () => {
    layout.rooms = { "room-entry": COMBAT["room-entry"], g: { id: "g", kind: "treasure", isGoal: true } };
    await startDungeonRun({ ...base, requiredCreatures: [ogre] });
    expect(warn).toHaveBeenCalledWith("PF2EDC.Dungeon.RequiredEnemies.NoCombatRoom");
    expect(stored().requiredByRoom).toEqual({});
    expect(stored().requiredRemainder).toEqual([ogre]);
  });
  it("a leftover after the LAST level warns; on a non-last level it is carried silently", async () => {
    const many = { ...ogre, id: "swarm", count: 20 };
    await startDungeonRun({ ...base, requiredCreatures: [many] });
    expect(stored().requiredRemainder.length).toBe(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("PF2EDC.Dungeon.RequiredEnemies.Leftover"));
    warn.mockClear();
    await startDungeonRun({ ...base, requiredCreatures: [many], levelCount: 2 });
    expect(stored().requiredRemainder.length).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });
  it("a lower level plans the remainder it was handed against its OWN rooms", async () => {
    await startDungeonRun({ ...base, levelCount: 2, level: { levelIndex: 1, parentSceneId: "p", originSceneId: "origin" }, requiredCreatures: [ogre] });
    expect(placedTotal(stored())).toBe(2);
  });
});
