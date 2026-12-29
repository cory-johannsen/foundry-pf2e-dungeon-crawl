// #4184: module.api.testing.startDungeon({ hostUserId }) starts a HOSTED (GM-less) scratch run exactly as the real Start flow does: hostUserId = a player user's id into startDungeonRun.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createScratchDungeonApi } from "../scripts/scratch-dungeon.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
// LIVE shape: Collections (.contents/.size/.get/iterable); users carry id, name, isGM; documents carry flags AND getFlag/setFlag.
function coll(items = []) {
  const c = { contents: items, get size() { return c.contents.length; }, get: (id) => c.contents.find((i) => i.id === id), [Symbol.iterator]: () => c.contents[Symbol.iterator]() };
  return c;
}
const flagsOf = (flags = {}) => ({ flags, getFlag: (m, k) => flags?.[m]?.[k], setFlag: vi.fn(async function (m, k, v) { (flags[m] ??= {})[k] = v; return this; }) });
let W;
function freshWorld(users) {
  W = { scenes: coll([]), actors: coll([]), combats: coll([]), runs: {}, users: coll(users), n: 0 };
  globalThis.game = { user: { isGM: true }, get scenes() { return W.scenes; }, get actors() { return W.actors; }, get combats() { return W.combats; }, get users() { return W.users; }, settings: { set: vi.fn(async () => { throw new Error("never write settings"); }) } };
  globalThis.foundry = { utils: { randomID: () => `id${++W.n}` } };
}
const USERS = [
  { id: "gm1", name: "Game Master", isGM: true },
  { id: "pl1", name: "Made-Up Player", isGM: false },
  { id: "pl2", name: "Other Player", isGM: false },
  { id: "pl3", name: "Twin", isGM: false },
  { id: "pl4", name: "Twin", isGM: false },
];
function makeDeps(over = {}) {
  const build = vi.fn(async (args) => {
    const sceneId = `S${++W.n}`;
    const scene = { id: sceneId, name: `zz-scratch ${args.scratch.runId}`, tokens: coll([]), ...flagsOf({ [MODULE_ID]: { scratch: { runId: args.scratch.runId, createdAt: 1, actorIds: [] } } }), delete: vi.fn(), activate: vi.fn() };
    W.scenes.contents.push(scene);
    W.runs[sceneId] = { seed: "s", rooms: {}, hostUserId: args.hostUserId ?? null, scratch: args.scratch };
    return scene;
  });
  return {
    startDungeonRun: build, useStairs: vi.fn(), defaultStairsDeps: () => ({}), getRunState: (id) => W.runs[id] ?? null, replaceRunState: vi.fn(), getAllRunStates: () => W.runs,
    abandonRun: vi.fn(), withGoalResolved: (s) => s, levelChain: () => [], chainWithOrphans: (l) => l, loadTrapPlacementTable: vi.fn(async () => {}), placementFor: vi.fn(() => null), triggerOf: vi.fn(() => "walk"),
    forcedReportOf: vi.fn(() => ({})), buildRoom: vi.fn(), randomID: () => `r${++W.n}`, startCombat: vi.fn(), ...over, _build: build,
  };
}
beforeEach(() => freshWorld(USERS));

describe("hostUserId: a hosted (GM-less) scratch run", () => {
  it("by user id: startDungeonRun gets that id as hostUserId, the result says so", async () => {
    const deps = makeDeps();
    const out = await createScratchDungeonApi(deps).startDungeon({ hostUserId: "pl1" });
    expect(deps._build.mock.calls[0][0].hostUserId).toBe("pl1");
    expect(out).toMatchObject({ hostUserId: "pl1", hostUserName: "Made-Up Player", gmLess: true });
  });
  it("the result lists the combat room ids (the roomId startScratchCombat takes)", async () => {
    const deps = makeDeps();
    deps._build.mockImplementationOnce(async (args) => {
      const scene = { id: "SX", name: `zz-scratch ${args.scratch.runId}`, tokens: coll([]), ...flagsOf({ [MODULE_ID]: { scratch: { runId: args.scratch.runId, actorIds: [] } } }) };
      W.scenes.contents.push(scene);
      W.runs.SX = { rooms: { r1: { kind: "safe_entry" }, r2: { kind: "combat" }, r3: { kind: "treasure" }, r4: { kind: "combat" } }, scratch: args.scratch };
      return scene;
    });
    const out = await createScratchDungeonApi(deps).startDungeon({});
    expect(out.combatRoomIds).toEqual(["r2", "r4"]);
    expect(out.combatRooms).toBe(2);
  });
  it("by exact user name", async () => {
    const deps = makeDeps();
    const out = await createScratchDungeonApi(deps).startDungeon({ hostUserId: "Other Player" });
    expect(deps._build.mock.calls[0][0].hostUserId).toBe("pl2");
    expect(out.hostUserName).toBe("Other Player");
  });
  it("no hostUserId: a GM-run scratch dungeon exactly as before (null host, no gmLess field)", async () => {
    const deps = makeDeps();
    const out = await createScratchDungeonApi(deps).startDungeon({});
    expect(deps._build.mock.calls[0][0].hostUserId).toBeNull();
    expect("gmLess" in out).toBe(false);
    expect("hostUserId" in out).toBe(false);
  });
  it("throws BEFORE anything is built for an unknown user, a GM, an ambiguous name, a non-string or an empty value", async () => {
    for (const bad of ["nobody", "gm1", "Game Master", "Twin", 7, "", "  ", {}]) {
      const deps = makeDeps();
      await expect(createScratchDungeonApi(deps).startDungeon({ hostUserId: bad }), String(bad)).rejects.toThrow(/hostUserId/);
      expect(deps._build).not.toHaveBeenCalled();
      expect(W.scenes.size).toBe(0);
    }
  });
  it("refuses when ANY uncompleted hosted run exists, real or scratch; a completed hosted run does not block", async () => {
    W.runs.REAL = { hostUserId: "pl2", completed: false };
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    await expect(api.startDungeon({ hostUserId: "pl1" })).rejects.toThrow(/already hosted|hosted run/i);
    expect(deps._build).not.toHaveBeenCalled();
    W.runs.REAL = { hostUserId: "pl2", completed: true };
    await api.startDungeon({ hostUserId: "pl1" });
    await expect(api.startDungeon({ hostUserId: "pl1" })).rejects.toThrow(/hosted run/i);
    await expect(api.startDungeon({}), "a GM-run scratch dungeon is still allowed").resolves.toBeTruthy();
  });
  it("two racing hosted calls: the second throws, only one is built", async () => {
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const [a, b] = await Promise.allSettled([api.startDungeon({ hostUserId: "pl1" }), api.startDungeon({ hostUserId: "pl2" })]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(deps._build).toHaveBeenCalledTimes(1);
  });
  it("a failed hosted build frees the slot for the next hosted call", async () => {
    const deps = makeDeps();
    deps._build.mockRejectedValueOnce(new Error("boom"));
    const api = createScratchDungeonApi(deps);
    await expect(api.startDungeon({ hostUserId: "pl1" })).rejects.toThrow(/boom/);
    await expect(api.startDungeon({ hostUserId: "pl1" })).resolves.toBeTruthy();
  });
  it("a build with a user that is not a GM but is the only seat: the hook still passes the id unchanged (never the name)", async () => {
    const deps = makeDeps();
    await createScratchDungeonApi(deps).startDungeon({ hostUserId: "Made-Up Player" });
    expect(deps._build.mock.calls[0][0].hostUserId).toBe("pl1");
  });
  it("the hook is GM-only", async () => {
    globalThis.game.user.isGM = false;
    const deps = makeDeps();
    await expect(createScratchDungeonApi(deps).startDungeon({ hostUserId: "pl1" })).rejects.toThrow(/GM/);
  });
  it("a descend passes the host to the child through the stairs (dungeon-stairs.mjs hands state.hostUserId to startDungeonRun)", () => {
    expect(readFileSync(new URL("../scripts/dungeon-stairs.mjs", import.meta.url), "utf8")).toContain("hostUserId: state.hostUserId ?? null");
  });
});
