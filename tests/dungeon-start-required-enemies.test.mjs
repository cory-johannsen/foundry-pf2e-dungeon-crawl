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

describe("multi-level carry end to end: Start form values -> level 1 plan -> useStairs -> level 2 plan (#4147)", () => {
  it("level 1 places part of a big list; level 2 receives exactly the remainder through useStairs and plans it against its own rooms; nothing is lost or doubled", async () => {
    const { useStairs, _resetStairsBuilding } = await import("../scripts/dungeon-stairs.mjs");
    _resetStairsBuilding();
    const swarm = { ...ogre, id: "swarm", count: 20 };
    await startDungeonRun({ ...base, levelCount: 2, requiredCreatures: [swarm] });
    const l1 = saved.states.at(-1);
    const left1 = l1.requiredRemainder.reduce((n, p) => n + p.count, 0);
    expect(left1).toBeGreaterThan(0);
    expect(placedTotal(l1) + left1).toBe(20);
    expect(warn).not.toHaveBeenCalled(); // level 1 of 2: carried silently
    const states = { p: { ...JSON.parse(JSON.stringify(l1)), levels: { ...l1.levels, goalResolved: true } } };
    const deps = {
      getRunState: (id) => states[id] ?? null,
      getScene: (id) => (id === "p" || id === "new-scene" ? { id } : null),
      startDungeonRun: async (args) => { const s = await startDungeonRun(args); states.child = JSON.parse(JSON.stringify(saved.states.at(-1))); return { ...s, id: "child" }; },
      setChildScene: async () => {},
      placePartyNearCell: async () => {},
      activateScene: async () => {},
      partyMembers: () => [],
      notify: vi.fn(), info: vi.fn(), localize: (k) => k,
    };
    deps.getScene = (id) => (id === "p" || id === "child" ? { id } : null);
    const r = await useStairs("p", "down", { deps });
    expect(r.status).toBe("moved");
    const l2 = states.child;
    const left2 = l2.requiredRemainder.reduce((n, p) => n + p.count, 0);
    expect(placedTotal(l2) + left2).toBe(left1); // exactly what level 1 could not place, no more, no fewer
    expect(placedTotal(l1) + placedTotal(l2) + left2).toBe(20);
    if (left2) expect(warn).toHaveBeenCalledWith(expect.stringContaining("PF2EDC.Dungeon.RequiredEnemies.Leftover")); // the last level warns on a leftover
  });
  it("a level with no remainder is handed no requiredCreatures key (the call is exactly as before)", async () => {
    const { useStairs, _resetStairsBuilding } = await import("../scripts/dungeon-stairs.mjs");
    _resetStairsBuilding();
    const st = { seed: "s", traits: [], excludeTraits: [], difficulty: "moderate", environment: null, levels: { levelIndex: 0, levelCount: 2, originSceneId: "o", goalResolved: true, roomCount: 4, childSceneId: null }, layoutPositionByRoomId: {}, rooms: {} };
    const startFn = vi.fn(async () => ({ id: "child" }));
    const deps = { getRunState: (id) => (id === "p" ? st : { ...st, rooms: {}, layoutPositionByRoomId: {} }), getScene: () => ({ id: "x" }), startDungeonRun: startFn, setChildScene: async () => {}, placePartyNearCell: async () => {}, activateScene: async () => {}, partyMembers: () => [], notify: vi.fn(), info: vi.fn(), localize: (k) => k };
    await useStairs("p", "down", { deps });
    expect("requiredCreatures" in startFn.mock.calls[0][0]).toBe(false);
  });
});

describe("planRunRequiredCreatures uses the generator's own room cap (#4147)", () => {
  it("a room holds exactly as many copies as its cap allows, the cap being effectiveRoomBias -> xpCeilingTierForDepth -> xpBudget", async () => {
    const { planRunRequiredCreatures } = await import("../scripts/required-creatures-run.mjs");
    const { effectiveRoomBias } = await import("../scripts/dungeon-scene.mjs");
    const { xpBudget, xpCeilingTierForDepth, xpFor } = await import("../scripts/encounter-roster.mjs");
    for (const [rank, isGoal, difficulty] of [[1, false, "moderate"], [3, true, "moderate"], [2, false, "trivial"], [2, false, "extreme"]]) {
      const rooms = { r: { id: "r", kind: "combat", isGoal } };
      const out = planRunRequiredCreatures({
        requiredCreatures: [{ pack: "p", id: "x", name: "X", level: 3, count: 20 }],
        rooms, layoutPositionByRoomId: { r: { rank } }, maxRank: 3, difficulty, seed: "s", partyLevel: 3, partySize: 4,
      });
      const cap = xpBudget(xpCeilingTierForDepth(effectiveRoomBias({ rank, maxRank: 3, isGoal, difficulty })), 4);
      const per = xpFor(0);
      const placed = out.fields.requiredByRoom.r?.[0]?.count ?? 0;
      expect(placed, `${rank}/${isGoal}/${difficulty}`).toBe(Math.max(Math.floor(cap / per), cap < per ? 0 : 0));
      expect(placed + out.fields.requiredRemainder.reduce((n, p) => n + p.count, 0)).toBe(20);
    }
  });
  it("source pin: the plan is built at the LEVEL-ADJUSTED party level (a lower level reads levels.partyLevel + its index)", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(new URL("../scripts/ui/dungeon-app.mjs", import.meta.url), "utf8")).toMatch(/partyLevel: runPartyLevel\(levelsBlock \? \{ levels: levelsBlock \} : null, livePartyLevel\),/);
  });
});
