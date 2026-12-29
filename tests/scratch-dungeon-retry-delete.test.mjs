// #4182: the #4177 test hook, remainder: (a) a run with ZERO combat rooms, (b) retryBuild (the #4147 "no duplicate pins" check), (c) delete vs an IN-FLIGHT build.
// Fake collaborators in the LIVE shapes (Collection with .contents/.size/.get, documents with flags AND getFlag/setFlag). Creatures are made up (public repo).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createScratchDungeonApi } from "../scripts/scratch-dungeon.mjs";
import { withoutCombatRooms, planRunRequiredCreatures } from "../scripts/required-creatures-run.mjs";
import { levelChain, chainWithOrphans, withGoalResolved } from "../scripts/dungeon-levels.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
function coll(items = []) {
  const c = { contents: items, get size() { return c.contents.length; }, get: (id) => c.contents.find((i) => i.id === id), [Symbol.iterator]: () => c.contents[Symbol.iterator]() };
  return c;
}
const flagsOf = (flags = {}) => ({ flags, getFlag: (m, k) => flags?.[m]?.[k], setFlag: vi.fn(async function (m, k, v) { (flags[m] ??= {})[k] = v; return this; }) });

let W;
const mkActor = (id, over = {}) => { const a = { id, name: id, type: "npc", delete: vi.fn(async () => { W.actors.contents = W.actors.contents.filter((x) => x !== a); }), ...over }; return a; };
const mkToken = (id, actorId, flags = {}) => ({ id, actorId, ...flagsOf({ [MODULE_ID]: flags }) });
function mkScene(id, name, { scratch = null, tokens = [] } = {}) {
  const s = { id, name, tokens: coll(tokens), ...flagsOf({ [MODULE_ID]: scratch ? { scratch } : {} }), delete: vi.fn(async () => { W.scenes.contents = W.scenes.contents.filter((x) => x !== s); }) };
  s.deleteEmbeddedDocuments = vi.fn(async (type, ids) => { if (type === "Token") s.tokens.contents = s.tokens.contents.filter((t) => !ids.includes(t.id)); });
  return s;
}
const gate = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  W = { scenes: coll([]), actors: coll([]), combats: coll([]), runs: {}, n: 0 };
  globalThis.game = { user: { isGM: true }, get scenes() { return W.scenes; }, get actors() { return W.actors; }, get combats() { return W.combats; }, settings: { set: vi.fn(async () => { throw new Error("never write settings"); }) } };
  globalThis.foundry = { utils: { randomID: () => `id${++W.n}` } };
});

function makeDeps(over = {}) {
  return {
    startDungeonRun: vi.fn(), useStairs: vi.fn(), defaultStairsDeps: vi.fn(() => ({})), getRunState: (id) => W.runs[id] ?? null, replaceRunState: vi.fn(async (id, st) => { W.runs[id] = st; }),
    getAllRunStates: () => W.runs, abandonRun: vi.fn(async ({ sceneId }) => { delete W.runs[sceneId]; }), withGoalResolved, levelChain, chainWithOrphans,
    loadTrapPlacementTable: vi.fn(async () => {}), placementFor: vi.fn(() => null), triggerOf: vi.fn(() => "walk"), buildRoom: vi.fn(async () => {}), randomID: () => `r${++W.n}`, ...over,
  };
}

describe("(a) a run with zero combat rooms (#4182)", () => {
  const fakeRun = (rooms) => vi.fn(async (args) => {
    const sceneId = `S${++W.n}`;
    const scene = mkScene(sceneId, `zz-scratch ${args.scratch.runId}`, { scratch: { runId: args.scratch.runId, createdAt: 1, actorIds: [] } });
    W.scenes.contents.push(scene);
    W.runs[sceneId] = { seed: "s", scratch: { ...args.scratch }, rooms, levels: null };
    return scene;
  });
  const rooms = { "room-entry": { id: "room-entry", kind: "safe_entry" }, a: { id: "a", kind: "combat" }, g: { id: "g", kind: "narrative", isGoal: true } };
  it("combatRooms: 0 reaches startDungeonRun as scratch.noCombatRooms, and the result counts the combat rooms the run really has", async () => {
    const deps = makeDeps({ startDungeonRun: fakeRun({ "room-entry": rooms["room-entry"], g: rooms.g }) });
    const out = await createScratchDungeonApi(deps).startDungeon({ combatRooms: 0 });
    expect(deps.startDungeonRun.mock.calls[0][0].scratch.noCombatRooms).toBe(true);
    expect(out.combatRooms).toBe(0);
  });
  it("without the option nothing changes: no flag, and the count is what the run holds", async () => {
    const deps = makeDeps({ startDungeonRun: fakeRun(rooms) });
    const out = await createScratchDungeonApi(deps).startDungeon({});
    expect("noCombatRooms" in deps.startDungeonRun.mock.calls[0][0].scratch).toBe(false);
    expect(out.combatRooms).toBe(1);
  });
  it.each([1, "0", -1, true])("combatRooms: %j is refused before anything is built", async (v) => {
    const deps = makeDeps({ startDungeonRun: fakeRun(rooms) });
    await expect(createScratchDungeonApi(deps).startDungeon({ combatRooms: v })).rejects.toThrow(/combatRooms/);
    expect(deps.startDungeonRun).not.toHaveBeenCalled();
  });
  it("withoutCombatRooms turns every combat room (the goal too) into a narrative one, copies, and the plan then warns noCombatRoom", () => {
    const input = { "room-entry": { id: "room-entry", kind: "safe_entry" }, a: { id: "a", kind: "combat", isGoal: false }, g: { id: "g", kind: "combat", isGoal: true } };
    const frozen = JSON.stringify(input);
    const out = withoutCombatRooms(input);
    expect(JSON.stringify(input)).toBe(frozen);
    expect(Object.values(out).map((r) => r.kind)).toEqual(["safe_entry", "narrative", "narrative"]);
    expect(out.g.isGoal).toBe(true);
    const pos = { "room-entry": { rank: 0, col: 1 }, a: { rank: 1, col: 1 }, g: { rank: 2, col: 1 } };
    const args = { requiredCreatures: [{ pack: "fake.pack", id: "x", name: "Made-Up Ogre", level: 4, count: 1 }], layoutPositionByRoomId: pos, maxRank: 2, difficulty: "moderate", seed: "s", partyLevel: 3, partySize: 4 };
    expect(planRunRequiredCreatures({ ...args, rooms: out }).notices).toEqual([{ kind: "noCombatRoom" }, ...planRunRequiredCreatures({ ...args, rooms: out }).notices.slice(1)]);
    expect(planRunRequiredCreatures({ ...args, rooms: input }).notices.some((n) => n.kind === "noCombatRoom")).toBe(false);
  });
});

describe("(b) retryBuild (#4182)", () => {
  const ogre = { pack: "fake.pack", id: "ogre", name: "Made-Up Ogre", level: 4, count: 2 };
  function world() {
    const own = [mkActor("o1", { name: "Made-Up Ogre" }), mkActor("o2", { name: "Made-Up Ogre" }), mkActor("snare", { name: "Made-Up Snare", type: "hazard" }), mkActor("other", { name: "Made-Up Other" })];
    W.actors.contents.push(...own, mkActor("pc", { type: "character" }));
    const scene = mkScene("S1", "zz-scratch r1", {
      scratch: { runId: "r1", createdAt: 1, actorIds: ["o1", "o2", "snare", "other"] },
      tokens: [mkToken("t1", "o1", { dungeonSlot: "c1" }), mkToken("t2", "o2", { dungeonSlot: "c1" }), mkToken("t3", "snare", { dungeonSlot: "c1", trapHazard: true }), mkToken("t4", "other", { dungeonSlot: "c2" }), mkToken("t5", "pc", {})],
    });
    W.scenes.contents.push(scene);
    W.runs.S1 = {
      seed: "s", maxRank: 2, rooms: { "room-entry": { id: "room-entry", kind: "safe_entry" }, c1: { id: "c1", kind: "combat" }, c2: { id: "c2", kind: "combat" }, n1: { id: "n1", kind: "narrative" } },
      requiredByRoom: { c1: [ogre] }, layoutPositionByRoomId: { c1: { rank: 1, col: 2 }, c2: { rank: 2, col: 1 }, n1: { rank: 1, col: 1 }, "room-entry": { rank: 0, col: 1 } },
      edges: { c1: ["c2"] }, hiddenEdges: { c1: ["c2"] }, levels: null,
    };
    return scene;
  }
  const rebuildAs = (scene, names) => vi.fn(async () => {
    expect(scene.tokens.contents.filter((t) => t.flags[MODULE_ID].dungeonSlot === "c1" && !t.flags[MODULE_ID].trapHazard)).toHaveLength(0); // the rebuild runs on the emptied room, so it takes the "no tokens" branch
    for (const [i, name] of names.entries()) {
      const a = mkActor(`new${i}`, { name });
      W.actors.contents.push(a);
      scene.tokens.contents.push(mkToken(`nt${i}`, a.id, { dungeonSlot: "c1" }));
    }
  });
  it("deletes ONLY that room's non-trap scratch tokens, rebuilds it from the stored plan and reports the pin counts before and after", async () => {
    const scene = world();
    const buildRoom = rebuildAs(scene, ["Made-Up Ogre", "Made-Up Ogre"]);
    const api = createScratchDungeonApi(makeDeps({ buildRoom }));
    const planBefore = JSON.stringify(W.runs.S1.requiredByRoom);
    const out = await api.retryBuild("S1", { roomId: "c1" });
    expect(scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Token", ["t1", "t2"]);
    expect(scene.tokens.contents.map((t) => t.id).sort()).toEqual(["nt0", "nt1", "t3", "t4", "t5"]);
    expect(buildRoom).toHaveBeenCalledTimes(1);
    const [sc, state, room, opts] = buildRoom.mock.calls[0];
    expect([sc, room.id, state.requiredByRoom.c1]).toEqual([scene, "c1", [ogre]]);
    expect(opts).toEqual({ rank: 1, col: 2, childIds: ["c2"], hiddenChildId: "c2", unlock: false });
    expect(out).toMatchObject({ roomId: "c1", planned: [ogre], deletedTokens: ["t1", "t2"], before: { pins: { "Made-Up Ogre": 2 } }, after: { pins: { "Made-Up Ogre": 2 } }, planUnchanged: true });
    expect(JSON.stringify(W.runs.S1.requiredByRoom)).toBe(planBefore);
  });
  it("a retry that DOUBLES the pins is reported as such (the check can fail)", async () => {
    const scene = world();
    const api = createScratchDungeonApi(makeDeps({ buildRoom: rebuildAs(scene, ["Made-Up Ogre", "Made-Up Ogre", "Made-Up Ogre", "Made-Up Ogre"]) }));
    const out = await api.retryBuild("S1", { roomId: "c1" });
    expect(out.before.pins["Made-Up Ogre"]).toBe(2);
    expect(out.after.pins["Made-Up Ogre"]).toBe(4);
  });
  it("planUnchanged is false when the rebuild changed the stored plan (added late, after the implementation)", async () => {
    const scene = world();
    const rebuild = rebuildAs(scene, ["Made-Up Ogre", "Made-Up Ogre"]);
    const buildRoom = vi.fn(async (...a) => { await rebuild(...a); W.runs.S1 = { ...W.runs.S1, requiredByRoom: { c1: [{ ...ogre, count: 3 }] } }; });
    const out = await createScratchDungeonApi(makeDeps({ buildRoom })).retryBuild("S1", { roomId: "c1" });
    expect(out.planUnchanged).toBe(false);
  });
  it("records the actors the rebuild created, so the delete removes them", async () => {
    const scene = world();
    const api = createScratchDungeonApi(makeDeps({ buildRoom: rebuildAs(scene, ["Made-Up Ogre", "Made-Up Ogre"]) }));
    await api.retryBuild("S1", { roomId: "c1" });
    expect(scene.flags[MODULE_ID].scratch.actorIds).toEqual(expect.arrayContaining(["o1", "o2", "new0", "new1"]));
    await api.deleteScratchDungeon("S1");
    expect(W.actors.contents.map((a) => a.id)).toEqual(["pc"]);
  });
  it("with no roomId it picks the first combat room that holds a required pin", async () => {
    const scene = world();
    const buildRoom = rebuildAs(scene, ["Made-Up Ogre", "Made-Up Ogre"]);
    const out = await createScratchDungeonApi(makeDeps({ buildRoom })).retryBuild("S1");
    expect(out.roomId).toBe("c1");
  });
  it("a build that throws still records the actors it made, and the error reaches the caller", async () => {
    const scene = world();
    const buildRoom = vi.fn(async () => { const a = mkActor("late", { name: "Made-Up Ogre" }); W.actors.contents.push(a); scene.tokens.contents.push(mkToken("lt", "late", { dungeonSlot: "c1" })); throw new Error("encounter failed"); });
    await expect(createScratchDungeonApi(makeDeps({ buildRoom })).retryBuild("S1", { roomId: "c1" })).rejects.toThrow("encounter failed");
    expect(scene.flags[MODULE_ID].scratch.actorIds).toContain("late");
  });
  it.each([
    ["a non-GM", (a) => { W.isGM = false; globalThis.game.user.isGM = false; return a.retryBuild("S1", { roomId: "c1" }); }, /GM only/],
    ["a scene that is not a scratch scene", (a) => a.retryBuild("REAL", { roomId: "c1" }), /not a scratch dungeon scene/],
    ["a room that is not in the run", (a) => a.retryBuild("S1", { roomId: "nope" }), /room/],
    ["a room that is not a combat room", (a) => a.retryBuild("S1", { roomId: "n1" }), /combat room/],
  ])("refuses %s and deletes nothing", async (_n, call, msg) => {
    const scene = world();
    W.scenes.contents.push(mkScene("REAL", "Dungeon Crawl"));
    const buildRoom = vi.fn();
    await expect(call(createScratchDungeonApi(makeDeps({ buildRoom })))).rejects.toThrow(msg);
    expect(scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(buildRoom).not.toHaveBeenCalled();
  });
  it("reads game.combats.size before and after and starts no combat", async () => {
    const scene = world();
    const out = await createScratchDungeonApi(makeDeps({ buildRoom: rebuildAs(scene, ["Made-Up Ogre", "Made-Up Ogre"]) })).retryBuild("S1", { roomId: "c1" });
    expect([out.combatsBefore, out.combatsAfter]).toEqual([0, 0]);
  });
});

describe("(c) delete during an in-flight build (#4182)", () => {
  // A build that creates the scene at once, then its actors only after the gate opens (the live shape of the orphans).
  function slowBuild(g, { fail = false } = {}) {
    return vi.fn(async (args) => {
      const runId = args.scratch.runId;
      const scene = mkScene(`S${++W.n}`, `zz-scratch ${runId}`, { scratch: { runId, createdAt: 1, actorIds: [] } });
      W.scenes.contents.push(scene);
      W.runs[scene.id] = { seed: "s", scratch: { ...args.scratch }, rooms: {}, levels: null };
      await g.p;
      for (let i = 0; i < 3; i += 1) {
        const a = mkActor(`late${i}`);
        W.actors.contents.push(a);
        scene.tokens.contents.push(mkToken(`lt${i}`, a.id, { dungeonSlot: "c1" }));
      }
      if (fail) throw new Error("build blew up");
      return scene;
    });
  }
  const sceneNow = () => W.scenes.contents[0];
  it("the delete WAITS for the build, then removes every actor the build made (none orphaned)", async () => {
    const g = gate();
    const api = createScratchDungeonApi(makeDeps({ startDungeonRun: slowBuild(g) }));
    const start = api.startDungeon({});
    await tick();
    const id = sceneNow().id;
    let done = false;
    const del = api.deleteScratchDungeon(id).then((r) => { done = true; return r; });
    await tick(); await tick();
    expect(done).toBe(false); // waiting
    expect(W.scenes.contents).toHaveLength(1); // nothing was deleted while the build was running
    g.go();
    await start;
    const result = await del;
    expect(result.deletedActors.sort()).toEqual(["late0", "late1", "late2"]);
    expect(W.actors.contents).toHaveLength(0);
    expect(W.scenes.contents).toHaveLength(0);
  });
  it("a build that FAILS after creating actors still records them, so a delete made meanwhile removes them", async () => {
    const g = gate();
    const api = createScratchDungeonApi(makeDeps({ startDungeonRun: slowBuild(g, { fail: true }) }));
    const start = api.startDungeon({}).catch((e) => e);
    await tick();
    const del = api.deleteScratchDungeon(sceneNow().id);
    g.go();
    expect((await start).message).toBe("build blew up");
    const result = await del;
    expect(result.deletedActors).toHaveLength(3);
    expect(W.actors.contents).toHaveLength(0);
  });
  it("a build that fails with no delete leaves the actors RECORDED, so a later delete removes them", async () => {
    const g = gate(); g.go();
    const api = createScratchDungeonApi(makeDeps({ startDungeonRun: slowBuild(g, { fail: true }) }));
    await expect(api.startDungeon({})).rejects.toThrow("build blew up");
    expect(sceneNow().flags[MODULE_ID].scratch.actorIds).toHaveLength(3);
    const result = await api.deleteScratchDungeon(sceneNow().id);
    expect(result.deletedActors).toHaveLength(3);
  });
  it("a retryBuild started during a delete is refused, and a delete waits for an in-flight retry", async () => {
    const g = gate();
    const scene = mkScene("S1", "zz-scratch r1", { scratch: { runId: "r1", createdAt: 1, actorIds: [] }, tokens: [mkToken("t1", "x", { dungeonSlot: "c1" })] });
    W.scenes.contents.push(scene);
    W.runs.S1 = { seed: "s", rooms: { c1: { id: "c1", kind: "combat" } }, layoutPositionByRoomId: { c1: { rank: 1, col: 1 } }, edges: {}, hiddenEdges: {}, requiredByRoom: {}, levels: null };
    const buildRoom = vi.fn(async () => { await g.p; const a = mkActor("fresh"); W.actors.contents.push(a); scene.tokens.contents.push(mkToken("ft", a.id, { dungeonSlot: "c1" })); });
    const api = createScratchDungeonApi(makeDeps({ buildRoom }));
    const retry = api.retryBuild("S1", { roomId: "c1" });
    await tick();
    const del = api.deleteScratchDungeon("S1");
    await tick();
    expect(W.scenes.contents).toHaveLength(1);
    await expect(api.retryBuild("S1", { roomId: "c1" })).rejects.toThrow(/being deleted|in progress/);
    g.go();
    await retry;
    const result = await del;
    expect(result.deletedActors).toContain("fresh");
    expect(W.actors.contents.map((a) => a.id)).not.toContain("fresh");
  });
  it("a delete of a run with NO build in flight is not delayed", async () => {
    const g = gate(); g.go();
    const api = createScratchDungeonApi(makeDeps({ startDungeonRun: slowBuild(g) }));
    await api.startDungeon({});
    const result = await api.deleteScratchDungeon(sceneNow().id);
    expect(result.deletedActors).toHaveLength(3);
  });
});

// Added late (after the implementation): module.mjs hands the hook the REAL room builder, and the descend call carries the zero-combat flag to the next level.
describe("wiring (#4182)", () => {
  it("module.mjs passes buildPopulateAndUnlockGraphNode as the hook's buildRoom", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/testing: createScratchDungeonApi\(\{[^}]*buildRoom: buildPopulateAndUnlockGraphNode/s);
    expect(src).toMatch(/applyRoomFeatureUsedArtForScene,\s*buildPopulateAndUnlockGraphNode,[^\n]*\n\} from "\.\/dungeon-scene\.mjs"/);
  });
  it("descend gives the next level the same noCombatRooms flag", async () => {
    const scene = mkScene("S1", "zz-scratch r1", { scratch: { runId: "r1", createdAt: 1, actorIds: [] } });
    W.scenes.contents.push(scene);
    W.runs.S1 = { seed: "s", scratch: { runId: "r1", forceTrap: null, fulfillCustomizations: false, noCombatRooms: true }, levels: { goalResolved: true } };
    let seen;
    const deps = makeDeps({ defaultStairsDeps: () => ({ startDungeonRun: async (a) => { seen = a.scratch; return null; } }), useStairs: async (_id, _d, o) => { await o.deps.startDungeonRun({}); return { status: "locked" }; } });
    await createScratchDungeonApi(deps).descendDungeon("S1");
    expect(seen).toEqual({ runId: "r1", forceTrap: null, fulfillCustomizations: false, noCombatRooms: true });
  });
});
