// #1267: first-time presentation wiring -- narrative door entry and the
// roomFeatureInteract relay. Harness mirrors dungeon-scene-retreat.test.mjs.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const presented = [];
let throwOnPresent = false;
vi.mock('../scripts/room-description.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, presentRoomDescription: async (a) => { if (throwOnPresent) throw new Error('x'); presented.push(a); return true; } };
});
vi.mock('../scripts/dungeon-combat.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, startCombatForRoom: async () => {} };
});

globalThis.canvas = {};
globalThis.foundry = {
  applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => Base } },
  utils: { escapeHTML: (s) => String(s) },
};
const { handleDungeonDoorOpened } = await import('../scripts/dungeon-scene.mjs');
const { replaceRunState } = await import('../scripts/dungeon-runner.mjs');
const { DUNGEON_ACTIONS } = await import('../scripts/dungeon-remote.mjs');
const { registerGenerator } = await import('../scripts/generator-registry.mjs');
const { DefaultGenerator } = await import('../scripts/default-generator.mjs');

const MODULE_ID = 'pf2e-dungeon-crawl';
const SID = 's';
const wall = (id, flags) => ({ id, getFlag: (m, k) => (m === MODULE_ID ? flags[k] : undefined) });

function makeScene(walls) {
  const wallList = Object.assign([...walls], { get: (id) => walls.find((w) => w.id === id) });
  return {
    id: SID, walls: wallList, tokens: [],
    async moveTokens() {}, async updateEmbeddedDocuments() {},
  };
}
function v3State(over = {}) {
  const rooms = Object.fromEntries(['room-entry', 'f', 'a', 'b', 'g'].map((id) => [id, { id, isGoal: id === 'g', kind: 'combat', name: `Room ${id}`, outcomeSlotId: null }]));
  return {
    seed: 'seed', rooms,
    edges: { 'room-entry': ['f'], f: ['a', 'b'], a: [], b: ['g'], g: [] },
    hiddenEdges: {}, stubEdges: {}, layoutVersion: 3, retreatVersion: 1,
    layoutPositionByRoomId: { 'room-entry': { rank: 0, col: 0 }, f: { rank: 1, col: 0 }, a: { rank: 2, col: 0 }, b: { rank: 2, col: 1 }, g: { rank: 3, col: 1 } },
    history: [{ roomId: 'f' }], currentRoomId: 'f', retreatPath: ['room-entry', 'f'],
    stubsOpened: {}, retreats: [], completed: false, lastAutoEntry: null,
    aiControlledActorIds: [], marchingOrder: [], ...over,
  };
}

let store, scenes;
function installGlobals() {
  store = { dungeonRuns: {} };
  scenes = new Map();
  globalThis.game = {
    user: { isGM: true, id: 'gm' },
    settings: {
      get: (m, k) => (k in store ? store[k] : k === 'autoRetreat' ? false : undefined),
      set: async (m, k, v) => { store = { ...store, [k]: v }; },
    },
    i18n: { localize: (k) => k, format: (k) => k },
    scenes: { get: (id) => scenes.get(id) },
    combats: [],
    actors: { party: { members: [] } },
  };
  globalThis.CONST = { WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.ChatMessage = { create: async () => {} };
  globalThis.ui = { notifications: { warn: () => {}, error: () => {} } };
}
beforeEach(() => { throwOnPresent = false; presented.length = 0; installGlobals(); registerGenerator(DefaultGenerator); });

async function setup(kindB, extra = {}) {
  scenes.set(SID, makeScene([wall('w-b', { dungeonRevealDoorForSlot: 'b' })]));
  const state = v3State(extra);
  state.rooms.b = { ...state.rooms.b, kind: kindB };
  await replaceRunState(SID, state);
}

describe('#1267 narrative first-entry presentation', () => {
  it('presents once on first entry of a narrative room', async () => {
    await setup('narrative');
    await handleDungeonDoorOpened(SID, 'w-b');
    expect(presented).toEqual([{ sceneId: SID, roomId: 'b', kind: 'narrative', interactorUserId: null }]);
  });
  it('does not present for other room kinds', async () => {
    for (const kind of ['combat', 'puzzle', 'skill_challenge', 'treasure', 'safe_rest']) {
      presented.length = 0;
      installGlobals();
      await setup(kind);
      await handleDungeonDoorOpened(SID, 'w-b');
      expect(presented, kind).toEqual([]);
    }
  });
  it('does not present on the revisit branch', async () => {
    await setup('narrative', { history: [{ roomId: 'f' }, { roomId: 'b' }] });
    await handleDungeonDoorOpened(SID, 'w-b');
    expect(presented).toEqual([]);
  });
  it('a throwing presenter never breaks the door-open', async () => {
    await setup('narrative');
    throwOnPresent = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(handleDungeonDoorOpened(SID, 'w-b')).resolves.toBeDefined();
    warn.mockRestore();
    throwOnPresent = false;
  });
});

describe('#1267 roomFeatureInteract relay', () => {
  it('forwards the requesting user as the interactor', async () => {
    const state = v3State({ currentRoomId: 'b' });
    state.rooms.b = { id: 'b', kind: 'puzzle', puzzle: { stages: [], playerDescription: 'd' } };
    await replaceRunState(SID, state);
    const r = await DUNGEON_ACTIONS.roomFeatureInteract({ sceneId: SID, roomId: 'b', kind: 'puzzle', requestingUserId: 'u7' });
    expect(r).toEqual({ ok: true });
    expect(presented).toEqual([{ sceneId: SID, roomId: 'b', kind: 'puzzle', interactorUserId: 'u7' }]);
  });
});
