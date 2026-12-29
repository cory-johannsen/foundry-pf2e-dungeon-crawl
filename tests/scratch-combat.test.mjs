// #4184: module.api.testing.startScratchCombat(sceneId, { tokenIds?, roomId? }): a module combat (flag encounterId, NOT dungeonSlot) on a scratch scene, with rewards and AI turns held.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createScratchDungeonApi, isScratchScene } from "../scripts/scratch-dungeon.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
// LIVE shape: Collections (.contents/.size/.get/iterable); documents carry flags AND getFlag/setFlag; party members are in game.actors.party.members.
function coll(items = []) {
  const c = { contents: items, get size() { return c.contents.length; }, get: (id) => c.contents.find((i) => i.id === id), [Symbol.iterator]: () => c.contents[Symbol.iterator]() };
  return c;
}
const flagsOf = (flags = {}) => ({ flags, getFlag: (m, k) => flags?.[m]?.[k], setFlag: vi.fn(async function (m, k, v) { (flags[m] ??= {})[k] = v; return this; }) });
let W;
const mkActor = (id, type = "npc") => ({ id, name: id, type, delete: vi.fn() });
const mkToken = (id, actorId, flags = {}) => ({ id, actorId, ...flagsOf({ [MODULE_ID]: flags }) });
function mkScene(id, name, { scratch = null, tokens = [], extra = {} } = {}) {
  const s = { id, name, tokens: coll(tokens), ...flagsOf({ [MODULE_ID]: { ...(scratch ? { scratch } : {}), ...extra } }), delete: vi.fn(async () => { W.scenes.contents = W.scenes.contents.filter((x) => x !== s); }) };
  return s;
}
const mkCombat = (id, sceneId) => { const c = { id, scene: { id: sceneId }, delete: vi.fn(async () => { W.combats.contents = W.combats.contents.filter((x) => x !== c); }) }; return c; };

function setup({ actorIds = ["m1", "m2"], extraTokens = [] } = {}) {
  const m1 = mkActor("m1"), m2 = mkActor("m2");
  const realNpc = mkActor("realNpc"), realPc = mkActor("realPc", "character"), member = mkActor("member", "character");
  W.actors.contents.push(m1, m2, realNpc, realPc, member);
  W.party = { members: [member] };
  const tokens = [mkToken("t1", "m1", { dungeonSlot: "r2" }), mkToken("t2", "m2", { dungeonSlot: "r2" }), mkToken("tt", "m1", { dungeonSlot: "r2", trapHazard: true }), mkToken("t3", "m2", { dungeonSlot: "r3" }), ...extraTokens];
  const scene = mkScene("S1", "zz-scratch run1", { scratch: { runId: "run1", createdAt: 1, actorIds }, tokens });
  W.scenes.contents.push(scene);
  W.runs.S1 = { seed: "s", currentRoomId: "r2", rooms: { r1: { kind: "safe_entry" }, r2: { kind: "combat" }, r3: { kind: "combat" } } };
  return { scene };
}
function freshWorld() {
  W = { scenes: coll([]), actors: coll([]), combats: coll([]), runs: {}, party: { members: [] } };
  globalThis.game = { user: { isGM: true }, get scenes() { return W.scenes; }, get actors() { const a = W.actors; a.party = W.party; return a; }, get combats() { return W.combats; }, users: coll([]), settings: { set: vi.fn(async () => { throw new Error("never write settings"); }) } };
  globalThis.foundry = { utils: { randomID: () => "id" } };
}
function makeDeps(over = {}) {
  const startCombat = vi.fn(async (scene, key, value) => { const c = mkCombat(`c${W.combats.size + 1}`, scene.id); c.flags = { key, value }; W.combats.contents.push(c); return c; });
  return {
    startDungeonRun: vi.fn(), useStairs: vi.fn(), defaultStairsDeps: () => ({}), getRunState: (id) => W.runs[id] ?? null, replaceRunState: vi.fn(), getAllRunStates: () => W.runs, abandonRun: vi.fn(),
    withGoalResolved: (s) => s, levelChain: () => [], chainWithOrphans: (l) => l, loadTrapPlacementTable: vi.fn(async () => {}), placementFor: vi.fn(() => null), triggerOf: vi.fn(() => "walk"),
    forcedReportOf: vi.fn(() => ({})), buildRoom: vi.fn(), startCombat, ...over, _startCombat: startCombat,
  };
}
beforeEach(freshWorld);

describe("startScratchCombat: what it creates", () => {
  it("flags the current room's recorded creature tokens encounterId (never the trap), starts the combat with encounterId, holds rewards and AI on the scene, returns the ids and counts", async () => {
    const { scene } = setup();
    W.combats.contents.push(mkCombat("real1", "OTHER"));
    const deps = makeDeps();
    const out = await createScratchDungeonApi(deps).startScratchCombat("S1");
    expect(deps._startCombat).toHaveBeenCalledTimes(1);
    const [, key, value] = deps._startCombat.mock.calls[0];
    expect(key).toBe("encounterId");
    expect(value).toBe("scratch-run1");
    expect(scene.tokens.get("t1").flags[MODULE_ID].encounterId).toBe("scratch-run1");
    expect(scene.tokens.get("t2").flags[MODULE_ID].encounterId).toBe("scratch-run1");
    expect(scene.tokens.get("tt").flags[MODULE_ID].encounterId).toBeUndefined();
    expect(scene.tokens.get("t3").flags[MODULE_ID].encounterId).toBeUndefined();
    expect(scene.flags[MODULE_ID].noRewards).toBe(true);
    expect(scene.flags[MODULE_ID].holdAi).toBe(true);
    expect(scene.flags[MODULE_ID].scratch.combatId).toBe(out.combatId);
    expect(out).toMatchObject({ combatsBefore: 1, combatsAfter: 2 });
    expect(out.combatId).toBeTruthy();
    expect(out.tokenIds.sort()).toEqual(["t1", "t2"]);
  });
  it("the combat carries NO dungeonSlot flag (so the end of it never advances the run's room): startCombat is given encounterId only", async () => {
    setup();
    const deps = makeDeps();
    await createScratchDungeonApi(deps).startScratchCombat("S1");
    expect(deps._startCombat.mock.calls[0][1]).not.toBe("dungeonSlot");
  });
  it("roomId picks another room's creatures; tokenIds picks exactly those (recorded ones)", async () => {
    setup();
    const a = makeDeps();
    await createScratchDungeonApi(a).startScratchCombat("S1", { roomId: "r3" });
    expect(game.scenes.get("S1").tokens.get("t3").flags[MODULE_ID].encounterId).toBe("scratch-run1");
    expect(game.scenes.get("S1").tokens.get("t1").flags[MODULE_ID].encounterId).toBeUndefined();
  });
  it("tokenIds chooses exactly those tokens", async () => {
    setup();
    const out = await createScratchDungeonApi(makeDeps()).startScratchCombat("S1", { tokenIds: ["t2"] });
    expect(out.tokenIds).toEqual(["t2"]);
  });
});

describe("startScratchCombat: guards, all BEFORE anything is created or flagged", () => {
  const nothingDone = (deps, scene) => {
    expect(deps._startCombat).not.toHaveBeenCalled();
    expect(scene.setFlag).not.toHaveBeenCalled();
    for (const t of scene.tokens) expect(t.setFlag).not.toHaveBeenCalled();
    expect(W.combats.size).toBe(0);
  };
  it("a scene with only the flag, only the prefix, neither, or a real scene is refused", async () => {
    const m = mkActor("m1"); W.actors.contents.push(m);
    const cases = [
      mkScene("F", "Plain Name", { scratch: { runId: "x", actorIds: ["m1"] }, tokens: [mkToken("a", "m1", { dungeonSlot: "r2" })] }),
      mkScene("P", "zz-scratch x", { tokens: [mkToken("b", "m1", { dungeonSlot: "r2" })] }),
      mkScene("N", "Neither", { tokens: [mkToken("c", "m1", { dungeonSlot: "r2" })] }),
      mkScene("REAL", "Dungeon Crawl", { extra: { role: "dungeon-run" }, tokens: [mkToken("d", "m1", { dungeonSlot: "r2" })] }),
    ];
    W.scenes.contents.push(...cases);
    for (const scene of cases) {
      const deps = makeDeps();
      await expect(createScratchDungeonApi(deps).startScratchCombat(scene.id), scene.id).rejects.toThrow(/not a scratch dungeon scene/);
      nothingDone(deps, scene);
    }
    await expect(createScratchDungeonApi(makeDeps()).startScratchCombat("missing")).rejects.toThrow(/not a scratch dungeon scene/);
  });
  it("a non-GM caller is refused", async () => {
    const { scene } = setup();
    globalThis.game.user.isGM = false;
    const deps = makeDeps();
    await expect(createScratchDungeonApi(deps).startScratchCombat("S1")).rejects.toThrow(/GM/);
    nothingDone(deps, scene);
  });
  it("a token whose actor the build did NOT record (a real NPC) is refused, and so is a real character that is not in the party", async () => {
    const { scene } = setup({ extraTokens: [mkToken("tReal", "realNpc", {}), mkToken("tPc", "realPc", {})] });
    for (const id of ["tReal", "tPc"]) {
      const deps = makeDeps();
      await expect(createScratchDungeonApi(deps).startScratchCombat("S1", { tokenIds: ["t1", id] }), id).rejects.toThrow(/did not create|not a creature of this scratch dungeon|character or party|character can only join/);
      nothingDone(deps, scene);
    }
  });
  it("a recorded actor that is a character or party actor is refused too (the record is never trusted over the type)", async () => {
    const { scene } = setup({ actorIds: ["m1", "m2", "realPc"], extraTokens: [mkToken("tPc", "realPc", {})] });
    const deps = makeDeps();
    await expect(createScratchDungeonApi(deps).startScratchCombat("S1", { tokenIds: ["tPc"] })).rejects.toThrow(/character|party/);
    nothingDone(deps, scene);
  });
  it("a recorded actor of type party is refused", async () => {
    W.actors.contents.push({ id: "partyActor", name: "The Group", type: "party" });
    const { scene } = setup({ actorIds: ["m1", "m2", "partyActor"], extraTokens: [mkToken("tParty", "partyActor", {})] });
    const deps = makeDeps();
    await expect(createScratchDungeonApi(deps).startScratchCombat("S1", { tokenIds: ["tParty"] })).rejects.toThrow(/member of The Party/);
    expect(deps._startCombat).not.toHaveBeenCalled();
    expect(scene.setFlag).not.toHaveBeenCalled();
  });
  it("an unknown token id, a trap token, and a room with no creatures are refused", async () => {
    const { scene } = setup();
    for (const opts of [{ tokenIds: ["nope"] }, { tokenIds: ["tt"] }, { roomId: "r1" }, { tokenIds: [] }]) {
      const deps = makeDeps();
      await expect(createScratchDungeonApi(deps).startScratchCombat("S1", opts), JSON.stringify(opts)).rejects.toThrow();
      nothingDone(deps, scene);
    }
  });
  it("a real party member's token ANYWHERE on the scene refuses the call (it would join on its own and take real damage), before anything is flagged", async () => {
    const { scene } = setup({ extraTokens: [mkToken("tMember", "member", {})] });
    const deps = makeDeps();
    await expect(createScratchDungeonApi(deps).startScratchCombat("S1")).rejects.toThrow(/member of The Party/);
    expect(deps._startCombat).not.toHaveBeenCalled();
    expect(scene.setFlag).not.toHaveBeenCalled();
    for (const t of scene.tokens) expect(t.setFlag).not.toHaveBeenCalled();
  });
  it("a party member is refused even when flagged zzScratch and named zz, and even when named by tokenIds", async () => {
    W.actors.contents.push({ id: "zzMember", name: "zz Member", type: "character", ...flagsOf({ [MODULE_ID]: { zzScratch: "opsv-run" } }) });
    W.party = { members: [{ id: "zzMember" }] };
    const { scene } = setup({ extraTokens: [mkToken("tZ", "zzMember", {})] });
    W.party = { members: [{ id: "zzMember" }] };
    const deps = makeDeps();
    await expect(createScratchDungeonApi(deps).startScratchCombat("S1", { tokenIds: ["t1", "tZ"] })).rejects.toThrow(/member of The Party/);
    expect(deps._startCombat).not.toHaveBeenCalled();
    expect(scene.setFlag).not.toHaveBeenCalled();
  });
  it("a zz clone (flag zzScratch AND a zz name), owned by the hosted player, is allowed: its token is flagged encounterId and listed", async () => {
    W.actors.contents.push({ id: "zzClone", name: "zz Clone", type: "character", ...flagsOf({ [MODULE_ID]: { zzScratch: "opsv-run" } }) });
    const { scene } = setup({ extraTokens: [mkToken("tClone", "zzClone", {})] });
    const out = await createScratchDungeonApi(makeDeps()).startScratchCombat("S1");
    expect(out.tokenIds).toContain("tClone");
    expect(scene.tokens.get("tClone").flags[MODULE_ID].encounterId).toBe("scratch-run1");
  });
  it("an unflagged real character, a flagged character whose name is not zz-prefixed, and a zz-named character without the flag are all refused", async () => {
    W.actors.contents.push(
      { id: "flagNoZz", name: "Clone", type: "character", ...flagsOf({ [MODULE_ID]: { zzScratch: "opsv-run" } }) },
      { id: "zzNoFlag", name: "zz Clone", type: "character", ...flagsOf({}) },
      { id: "emptyFlag", name: "zz Empty", type: "character", ...flagsOf({ [MODULE_ID]: { zzScratch: "" } }) },
    );
    const { scene } = setup({ extraTokens: [mkToken("a", "flagNoZz", {}), mkToken("b", "zzNoFlag", {}), mkToken("c", "emptyFlag", {}), mkToken("d", "realPc", {})] });
    for (const id of ["a", "b", "c", "d"]) {
      const deps = makeDeps();
      await expect(createScratchDungeonApi(deps).startScratchCombat("S1", { tokenIds: [id] }), id).rejects.toThrow();
      expect(deps._startCombat).not.toHaveBeenCalled();
      expect(scene.setFlag).not.toHaveBeenCalled();
    }
  });
  it("a zz-flagged NPC-type clone is a zz clone too, but a flagged zz actor that is not on the scene's creature list still needs the flag AND the name", async () => {
    W.actors.contents.push({ id: "zzNpc", name: "zz Npc", type: "npc", ...flagsOf({ [MODULE_ID]: { zzScratch: "x" } }) });
    setup({ extraTokens: [mkToken("tN", "zzNpc", {})] });
    const out = await createScratchDungeonApi(makeDeps()).startScratchCombat("S1", { tokenIds: ["tN"] });
    expect(out.tokenIds).toEqual(["tN"]);
  });
  it("only ONE combat per scratch dungeon: a second call throws and creates nothing", async () => {
    setup();
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    await api.startScratchCombat("S1");
    await expect(api.startScratchCombat("S1")).rejects.toThrow(/already has a combat/);
    expect(deps._startCombat).toHaveBeenCalledTimes(1);
  });
  it("a combat already on the dungeon's scene (made by hand, no recorded id) also blocks it", async () => {
    setup();
    W.combats.contents.push(mkCombat("byhand", "S1"));
    const deps = makeDeps();
    await expect(createScratchDungeonApi(deps).startScratchCombat("S1")).rejects.toThrow(/already has a combat/);
    expect(deps._startCombat).not.toHaveBeenCalled();
  });
  it("a recorded combat id that still exists blocks it even when that combat no longer reports a scene", async () => {
    const { scene } = setup();
    scene.flags[MODULE_ID].scratch.combatId = "gone-scene";
    W.combats.contents.push({ id: "gone-scene", scene: null, delete: vi.fn() });
    const deps = makeDeps();
    await expect(createScratchDungeonApi(deps).startScratchCombat("S1")).rejects.toThrow(/already has a combat/);
  });
  it("two racing calls: one combat only", async () => {
    setup();
    const deps = makeDeps();
    const api = createScratchDungeonApi(deps);
    const r = await Promise.allSettled([api.startScratchCombat("S1"), api.startScratchCombat("S1")]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(deps._startCombat).toHaveBeenCalledTimes(1);
  });
  it("a combat that startCombat could not create (null) is an error, and no combat id is recorded", async () => {
    const { scene } = setup();
    const deps = makeDeps({ startCombat: vi.fn(async () => null) });
    await expect(createScratchDungeonApi(deps).startScratchCombat("S1")).rejects.toThrow(/no combat/i);
    expect(scene.flags[MODULE_ID].scratch.combatId).toBeUndefined();
  });
});

describe("the combat is deleted with the dungeon, and nothing else is", () => {
  it("deleteScratchDungeon deletes the scratch combat (its scene is in the chain) and leaves other scenes' combats alone (#4145 invariant)", async () => {
    setup();
    const other = mkCombat("real1", "OTHER"), otherToo = mkCombat("real2", "ENC");
    W.combats.contents.push(other, otherToo);
    const api = createScratchDungeonApi(makeDeps());
    const { combatId } = await api.startScratchCombat("S1");
    const out = await api.deleteScratchDungeon("S1");
    expect(out.deletedCombats).toEqual([combatId]);
    expect(other.delete).not.toHaveBeenCalled();
    expect(otherToo.delete).not.toHaveBeenCalled();
    expect(out).toMatchObject({ combatsBefore: 3, combatsAfter: 2 });
  });
});

describe("wiring", () => {
  it("module.mjs hands the production startCombat to the hook", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const i = src.indexOf("testing: createScratchDungeonApi(");
    expect(src.slice(i, i + 900)).toContain("startCombat");
  });
  it("isScratchScene is unchanged: flag AND prefix", () => {
    expect(isScratchScene(mkScene("a", "zz-scratch q", { scratch: { runId: "q" } }))).toBe(true);
  });
});
