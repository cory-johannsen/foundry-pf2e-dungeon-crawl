// #4284 follow-up (live fail): the shared held-combat guard must accept a SCRATCH DUNGEON scene (what startDungeon + startScratchCombat make: the `scratch` flag with a runId, the
// `zz-scratch` name, a dungeonRuns entry, built-room tiles and dungeonSlot tokens) and still refuse a REAL dungeon run, a real encounter scene and a lookalike.
import { describe, it, expect, vi, afterEach } from "vitest";
import { assertScratchHeldCombat } from "../scripts/scratch-hazard-turn.mjs";
import { createHeuristicTurnApi } from "../scripts/scratch-heuristic-turn.mjs";
import { createRunCandidateApi } from "../scripts/scratch-run-candidate.mjs";

const MODULE = "pf2e-dungeon-crawl";
const coll = (...docs) => ({ contents: docs, [Symbol.iterator]: () => docs[Symbol.iterator]() });
const tile = { getFlag: (m, k) => (m === MODULE && k === "dungeonRoomBuilt" ? { room: 1 } : undefined) };
const slot = { getFlag: (m, k) => (m === MODULE && k === "dungeonSlot" ? 2 : undefined) };
function sceneOf({ id = "sc1", name = "zz-scratch run1", flags = {}, runs = true } = {}) {
  globalThis.game = { settings: { get: (m, k) => (m === MODULE && k === "dungeonRuns" && runs ? { [id]: { level: 1 } } : undefined) }, user: { isGM: true } };
  return { id, name, flags: { [MODULE]: flags }, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), tiles: coll(tile), tokens: coll(slot) };
}
const held = { holdAi: true };
const scratchFlag = { runId: "run1", createdAt: 1, actorIds: ["a1"] };
afterEach(() => { delete globalThis.game; });

describe("assertScratchHeldCombat on a scratch dungeon scene (#4284)", () => {
  it("accepts the real shape of a scratch dungeon: scratch flag + zz-scratch name + dungeonRuns entry + room tile + slot token", () => {
    const scene = sceneOf({ flags: { ...held, scratch: scratchFlag } });
    expect(() => assertScratchHeldCombat({ scene }, "x", { requireZz: true })).not.toThrow();
  });
  it("refuses a REAL dungeon run: a dungeonRuns entry, tiles and tokens but no scratch flag", () => {
    const scene = sceneOf({ name: "Dungeon L1", flags: held });
    expect(() => assertScratchHeldCombat({ scene }, "x")).toThrow(/real-play scene/);
  });
  it("refuses a scene that has the scratch flag but not the zz-scratch name, and the name without the flag", () => {
    expect(() => assertScratchHeldCombat({ scene: sceneOf({ name: "Dungeon L1", flags: { ...held, scratch: scratchFlag } }) }, "x")).toThrow(/real-play scene/);
    expect(() => assertScratchHeldCombat({ scene: sceneOf({ name: "zz-scratch run1", flags: held }) }, "x")).toThrow(/real-play scene/);
  });
  it("refuses a flag without a runId, and an encounter scene", () => {
    expect(() => assertScratchHeldCombat({ scene: sceneOf({ flags: { ...held, scratch: { actorIds: [] } } }) }, "x")).toThrow(/real-play scene/);
    expect(() => assertScratchHeldCombat({ scene: sceneOf({ name: "Fight", flags: { ...held, encounterScene: true }, runs: false }) }, "x")).toThrow(/real-play scene/);
  });
  it("a scratch-named scene that also carries the encounterScene flag is still real play", () => {
    expect(() => assertScratchHeldCombat({ scene: sceneOf({ flags: { ...held, scratch: scratchFlag, encounterScene: true } }) }, "x")).toThrow(/real-play scene/);
  });
  it("a scratch dungeon scene that is not held is still refused", () => {
    expect(() => assertScratchHeldCombat({ scene: sceneOf({ flags: { scratch: scratchFlag } }) }, "x")).toThrow(/not flagged holdAi/);
  });
});

describe("the hooks built on the guard take the same route (a scratch dungeon scene)", () => {
  afterEach(() => vi.restoreAllMocks());
  const combatOn = (scene) => {
    const actor = { id: "a1", type: "npc", hasPlayerOwner: false };
    const combatant = { id: "c1", name: "Orc", actor };
    return { id: "cb1", scene, combatant, round: 1, turn: 0 };
  };
  it("playHeuristicTurn runs on it and refuses a real dungeon scene with the same shape", async () => {
    const scene = sceneOf({ flags: { ...held, scratch: scratchFlag } });
    const play = vi.fn(async () => {});
    const api = createHeuristicTurnApi({ isGm: () => true, getCombat: () => combatOn(scene), play, messages: () => [] });
    await expect(api.playHeuristicTurn("cb1")).resolves.toMatchObject({ ok: true });
    expect(play).toHaveBeenCalledTimes(1);
    const real = sceneOf({ name: "Dungeon L1", flags: held });
    const api2 = createHeuristicTurnApi({ isGm: () => true, getCombat: () => combatOn(real), play, messages: () => [] });
    await expect(api2.playHeuristicTurn("cb1")).rejects.toThrow(/real-play scene/);
    expect(play).toHaveBeenCalledTimes(1);
  });
  it("runCandidate reaches getPending on it and refuses a real dungeon scene before getPending", async () => {
    const scene = sceneOf({ flags: { ...held, scratch: scratchFlag } });
    const getPending = vi.fn(async () => ({ combatantId: "c1", candidates: [{ id: "endTurn", type: "endTurn", summary: "End turn" }] }));
    const apply = vi.fn(async () => null);
    const mk = (s) => createRunCandidateApi({ isGm: () => true, getCombat: () => combatOn(s), getPending, apply, messages: () => [] });
    await expect(mk(scene).runCandidate("cb1", { candidateId: "endTurn" })).resolves.toMatchObject({ ok: true });
    getPending.mockClear();
    await expect(mk(sceneOf({ name: "Dungeon L1", flags: held })).runCandidate("cb1", { candidateId: "endTurn" })).rejects.toThrow(/real-play scene/);
    expect(getPending).not.toHaveBeenCalled();
  });
});
