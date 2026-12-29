// #4237: deleteScratchDungeon when the GM client views no scene: a combat delete that throws after the combat is already gone is a warning, not an error.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createScratchDungeonApi } from "../scripts/scratch-dungeon.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
// LIVE shape: Collections (.contents/.size/.get/.has/iterable); documents carry flags AND getFlag/setFlag.
function coll(items = []) {
  const c = { contents: items, get size() { return c.contents.length; }, get: (id) => c.contents.find((i) => i.id === id), has: (id) => c.contents.some((i) => i.id === id), [Symbol.iterator]: () => c.contents[Symbol.iterator]() };
  return c;
}
const flagsOf = (flags = {}) => ({ flags, getFlag: (m, k) => flags?.[m]?.[k], setFlag: vi.fn(async function (m, k, v) { (flags[m] ??= {})[k] = v; return this; }) });
let W;
const GONE_MESSAGE = "can't access property \"id\", canvas.scene is null";
function mkScene(id, name, scratch) {
  const s = { id, name, tokens: coll([]), ...flagsOf({ [MODULE_ID]: { scratch } }), delete: vi.fn(async () => { W.scenes.contents = W.scenes.contents.filter((x) => x !== s); }) };
  return s;
}
/** `mode`: "clean" deletes fine; "throwsGone" removes the combat and then throws (the live behaviour); "throwsPresent" throws with the combat still there. */
function mkCombat(id, sceneId, mode = "clean") {
  const c = {
    id, scene: { id: sceneId },
    delete: vi.fn(async () => {
      if (mode === "throwsPresent") throw new Error("combat delete refused");
      W.combats.contents = W.combats.contents.filter((x) => x !== c);
      if (mode === "throwsGone") throw new TypeError(GONE_MESSAGE);
    }),
  };
  return c;
}
function freshWorld() {
  W = { scenes: coll([]), actors: coll([]), combats: coll([]), runs: {}, party: { members: [] } };
  globalThis.game = { user: { isGM: true }, get scenes() { return W.scenes; }, get actors() { const a = W.actors; a.party = W.party; return a; }, get combats() { return W.combats; }, users: coll([]), settings: { set: vi.fn(async () => { throw new Error("never write settings"); }) } };
  globalThis.foundry = { utils: { randomID: () => "id" } };
  globalThis.canvas = { scene: null, draw: vi.fn() };
}
const deps = () => ({
  startDungeonRun: vi.fn(), useStairs: vi.fn(), defaultStairsDeps: () => ({}), getRunState: (id) => W.runs[id] ?? null, replaceRunState: vi.fn(), getAllRunStates: () => W.runs, abandonRun: vi.fn(),
  withGoalResolved: (s) => s, levelChain: () => [], chainWithOrphans: (l) => l, loadTrapPlacementTable: vi.fn(async () => {}), placementFor: vi.fn(() => null), triggerOf: vi.fn(() => "walk"),
  forcedReportOf: vi.fn(() => ({})), buildRoom: vi.fn(), startCombat: vi.fn(),
});
function setup({ modes = ["clean"] } = {}) {
  const actor = { id: "m1", name: "m1", type: "npc", delete: vi.fn(async () => { W.actors.contents = W.actors.contents.filter((x) => x.id !== "m1"); }) };
  W.actors.contents.push(actor);
  const scene = mkScene("S1", "zz-scratch run1", { runId: "run1", createdAt: 1, actorIds: ["m1"] });
  W.scenes.contents.push(scene);
  W.runs.S1 = { seed: "s", currentRoomId: "r1", rooms: { r1: { kind: "safe_entry" } } };
  const combats = modes.map((m, i) => mkCombat(`c${i + 1}`, "S1", m));
  W.combats.contents.push(...combats);
  return { scene, actor, combats };
}
beforeEach(freshWorld);

describe("deleteScratchDungeon with the combat already gone", () => {
  it("a combat delete that throws after removing the combat: no error, the id is deleted, one warning, and the scene and recorded actor still go", async () => {
    const { scene, actor } = setup({ modes: ["throwsGone"] });
    const out = await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(out.errors).toEqual([]);
    expect(out.deletedCombats).toEqual(["c1"]);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toBe(`combat c1: ${GONE_MESSAGE}`);
    expect(out.deletedScenes).toEqual(["S1"]);
    expect(out.deletedActors).toEqual(["m1"]);
    expect(scene.delete).toHaveBeenCalledTimes(1);
    expect(actor.delete).toHaveBeenCalledTimes(1);
    expect(out.combatsAfter).toBe(0);
  });
  it("records the first stack frame of the caught error, never the whole stack, as an error source", async () => {
    setup({ modes: ["throwsGone"] });
    const out = await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(out.errorSources).toHaveLength(1);
    expect(out.errorSources[0]).not.toContain("\n");
    expect(out.errorSources[0].length).toBeGreaterThan(0);
  });
  it.each([
    ["V8", "TypeError: boom\n    at foo (modules/x/a.mjs:1:2)\n    at bar (b.mjs:3:4)", "at foo (modules/x/a.mjs:1:2)"],
    ["Firefox", "foo@modules/x/a.mjs:1:2\nbar@b.mjs:3:4", "foo@modules/x/a.mjs:1:2"],
    ["no frames", "TypeError: just a header", ""],
  ])("the first frame of a %s stack is the recorded source", async (_n, stack, frame) => {
    const { combats } = setup({ modes: ["throwsGone"] });
    combats[0].delete = vi.fn(async () => { W.combats.contents = []; throw Object.assign(new Error("m"), { stack }); });
    const out = await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(out.errorSources).toEqual([frame]);
  });
  it("an error with no stack records an empty source (never throws)", async () => {
    const { combats } = setup({ modes: ["throwsGone"] });
    combats[0].delete = vi.fn(async () => { W.combats.contents = []; throw Object.assign(new Error("no frames"), { stack: undefined }); });
    const out = await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(out.errorSources).toEqual([""]);
    expect(out.warnings).toEqual(["combat c1: no frames"]);
  });
  it("a throw with the combat still present stays an error: not deleted, no warning", async () => {
    setup({ modes: ["throwsPresent"] });
    const out = await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(out.errors).toEqual(["combat c1: combat delete refused"]);
    expect(out.deletedCombats).toEqual([]);
    expect(out.warnings).toEqual([]);
    expect(out.errorSources).toHaveLength(1);
  });
  it("one gone-after-throw combat and one clean combat: both deleted, one warning", async () => {
    setup({ modes: ["throwsGone", "clean"] });
    const out = await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(out.deletedCombats).toEqual(["c1", "c2"]);
    expect(out.warnings).toHaveLength(1);
    expect(out.errors).toEqual([]);
  });
  it("a clean delete has warnings and errorSources as empty arrays", async () => {
    setup({ modes: ["clean"] });
    const out = await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(out.warnings).toEqual([]);
    expect(out.errorSources).toEqual([]);
    expect(out.errors).toEqual([]);
  });
  it("only the combat step has the already-gone rule: a scene delete or an actor delete that throws is an error even when the document is gone", async () => {
    const { scene, actor } = setup({ modes: ["clean"] });
    scene.delete = vi.fn(async () => { W.scenes.contents = []; throw new Error("scene boom"); });
    actor.delete = vi.fn(async () => { W.actors.contents = []; throw new Error("actor boom"); });
    const out = await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(out.errors).toEqual(expect.arrayContaining(["scene S1: scene boom", "actor m1: actor boom"]));
    expect(out.deletedScenes).toEqual([]);
    expect(out.deletedActors).toEqual([]);
    expect(out.warnings).toEqual([]);
  });
  it("never activates, views or draws a scene", async () => {
    const { scene } = setup({ modes: ["throwsGone"] });
    scene.activate = vi.fn();
    scene.view = vi.fn();
    await createScratchDungeonApi(deps()).deleteScratchDungeon("S1");
    expect(scene.activate).not.toHaveBeenCalled();
    expect(scene.view).not.toHaveBeenCalled();
    expect(globalThis.canvas.draw).not.toHaveBeenCalled();
  });
});
