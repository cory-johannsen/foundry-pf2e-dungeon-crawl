// #4188 Task 3: the wiring. deleteScratchDungeon calls an optional afterDelete for the root and each deleted scene (never after a refused delete, never failing the delete), and module.mjs
// spreads the forced-decision API into `testing`, passes afterDelete, and registers its deleteCombat cleanup through safeRegister at ready. The real functions are driven; fake names only.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createScratchDungeonApi } from "../scripts/scratch-dungeon.mjs";
import { createForcedDecisionApi, forcedRequesterFor, clearForcedDecisionsOnScene, clearForcedDecisions } from "../scripts/forced-decisions.mjs";
import { levelChain, chainWithOrphans, withGoalResolved } from "../scripts/dungeon-levels.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const coll = (items = []) => { const c = { contents: items, get size() { return c.contents.length; }, get: (id) => c.contents.find((i) => i.id === id), [Symbol.iterator]: () => c.contents[Symbol.iterator]() }; return c; };
const flagsOf = (flags = {}) => ({ flags, getFlag: (m, k) => flags?.[m]?.[k], setFlag: vi.fn(async function (m, k, v) { (flags[m] ??= {})[k] = v; return this; }) });
let W;
const mkScene = (id, name, scratch) => {
  const s = { id, name, tokens: coll([]), ...flagsOf({ [MODULE_ID]: scratch ? { scratch } : {} }), delete: vi.fn(async () => { W.scenes.contents = W.scenes.contents.filter((x) => x !== s); }) };
  s.deleteEmbeddedDocuments = vi.fn(async () => {});
  return s;
};
const deps = (over = {}) => ({
  startDungeonRun: vi.fn(), useStairs: vi.fn(), defaultStairsDeps: vi.fn(() => ({})), getRunState: (id) => W.runs[id] ?? null, replaceRunState: vi.fn(async (id, st) => { W.runs[id] = st; }),
  getAllRunStates: () => W.runs, abandonRun: vi.fn(), withGoalResolved, levelChain, chainWithOrphans, loadTrapPlacementTable: vi.fn(async () => {}), placementFor: vi.fn(() => null), triggerOf: vi.fn(() => "walk"), buildRoom: vi.fn(), randomID: () => "r1", ...over,
});
beforeEach(() => {
  W = { scenes: coll([]), actors: coll([]), combats: coll([]), runs: {} };
  W.scenes.contents.push(mkScene("S1", "zz-scratch r1", { runId: "r1", createdAt: 1, actorIds: [] }), mkScene("plain", "Real Dungeon"));
  W.runs.S1 = { seed: "s", scratch: { runId: "r1" }, rooms: {}, levels: null };
  globalThis.game = { user: { isGM: true }, get scenes() { return W.scenes; }, get actors() { return W.actors; }, get combats() { return W.combats; }, settings: { set: vi.fn() } };
  globalThis.foundry = { utils: { randomID: () => "x" } };
});

describe("deleteScratchDungeon afterDelete", () => {
  it("runs once for the root and each deleted scene after a successful delete", async () => {
    const afterDelete = vi.fn();
    const out = await createScratchDungeonApi(deps({ afterDelete })).deleteScratchDungeon("S1");
    expect(out.deletedScenes).toEqual(["S1"]);
    expect(afterDelete.mock.calls.map((c) => c[0])).toEqual(["S1"]);
  });
  it("a second scratch scene of the same run is cleaned too (the child level)", async () => {
    W.scenes.contents.push(mkScene("S1b", "zz-scratch r1 level 2", { runId: "r1", createdAt: 2, actorIds: [] }));
    const afterDelete = vi.fn();
    const out = await createScratchDungeonApi(deps({ afterDelete })).deleteScratchDungeon("S1");
    expect(out.deletedScenes.sort()).toEqual(["S1", "S1b"]);
    expect(afterDelete.mock.calls.map((c) => c[0]).sort()).toEqual(["S1", "S1b"]);
  });
  it("is not called for a refused delete (a real scene, an unknown id)", async () => {
    const afterDelete = vi.fn();
    const api = createScratchDungeonApi(deps({ afterDelete }));
    await expect(api.deleteScratchDungeon("plain")).rejects.toThrow(/not a scratch dungeon scene/);
    await expect(api.deleteScratchDungeon("nope")).rejects.toThrow();
    expect(afterDelete).not.toHaveBeenCalled();
  });
  it("a throwing afterDelete never fails the delete; no afterDelete is fine", async () => {
    const out = await createScratchDungeonApi(deps({ afterDelete: () => { throw new Error("boom"); } })).deleteScratchDungeon("S1");
    expect(out.deletedScenes).toEqual(["S1"]);
    W.scenes.contents.push(mkScene("S2", "zz-scratch r2", { runId: "r2", createdAt: 1, actorIds: [] }));
    W.runs.S2 = { seed: "s", scratch: { runId: "r2" }, rooms: {}, levels: null };
    await expect(createScratchDungeonApi(deps()).deleteScratchDungeon("S2")).resolves.toBeTruthy();
  });
  it("end to end: deleting the scratch scene drops its forced rules", async () => {
    const combat = { id: "c1", round: 1, scene: W.scenes.get("S1"), sceneId: "S1", delete: vi.fn(async () => {}) };
    W.combats.contents.push(combat);
    const forced = createForcedDecisionApi();
    forced.forceReactionDecision("c1", { defId: "fake-ward" });
    const reactor = { id: "r", token: {}, getFlag: () => true };
    const group = [{ reactor, def: { id: "fake-ward" } }];
    expect(forcedRequesterFor({ combat, reactor, group })).not.toBeNull();
    forced.forceReactionDecision("c1", { defId: "fake-ward" });
    await createScratchDungeonApi(deps({ afterDelete: clearForcedDecisionsOnScene })).deleteScratchDungeon("S1");
    expect(forcedRequesterFor({ combat, reactor, group })).toBeNull();
    clearForcedDecisions("c1");
  });
});

describe("module.mjs wiring (source pins)", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("testing is still built by createScratchDungeonApi and gets afterDelete and the forced-decision API as extraApi", () => {
    const i = src.indexOf("testing: createScratchDungeonApi(");
    expect(i).toBeGreaterThan(-1);
    const body = src.slice(i, i + 1900);
    expect(body).toMatch(/afterDelete: chainCleanups\(clearForcedDecisionsOnScene, removeFixtureItemsOnScene, removeScratchClassActorsOnScene\),/); // #4191 chains the fixture cleanup after #4188's
    expect(body).toMatch(/extraApi: \{ \.\.\.createForcedDecisionApi\(\), \.\.\.createFixtureItemApi\(\), \.\.\.createHeuristicTurnApi\(\{ play: playHeuristicTurn \}\), \.\.\.createRunCandidateApi\(\{ getPending: \(c\) => getPendingAgentTurn\(c\), apply: applyAgentDecision, burstCenters: BURST_CENTERS\.burstCenters, setCenter: setBurstCenter, clearCenter: clearBurstCenter, registry: playerReactionRegistry, answer: answerPlayerReactionPrompt \}\), \.\.\.createScratchTurnApi\(\{[^\n]*?\} \}\), \.\.\.createDisableHazardApi\(\{ attempt: attemptTrapDisableForScene \}\), \.\.\.createScratchKineticistApi\(\), \.\.\.createScratchMagusApi\(\), \.\.\.createScratchGunslingerApi\(\), \.\.\.createForcedRouteApi\(FORCED_ROUTE_DEPS\), \.\.\.createTerrainArtApi\(\{ explain: explainSceneTerrainArt, getScene: \(id\) => game\.scenes\?\.get\(id\), isGM: \(\) => game\.user\?\.isGM === true \}\) },/); // #4284: the heuristic-turn API joins the spread
  });
  it("the deleteCombat cleanup is registered through safeRegister at ready and guards its own throw", () => {
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => safeRegister\("forcedDecisionsCleanup", \(\) => Hooks\.on\("deleteCombat", \(combat\) => \{ try \{ clearForcedDecisions\(combat\?\.id\); \} catch/);
  });
  it("the forced-decision API exposes the three names", () => {
    expect(Object.keys(createForcedDecisionApi()).sort()).toEqual(["clearForcedDecisions", "forceReactionDecision", "forcedDecisions"]);
    expect(Object.keys(createScratchDungeonApi(deps())).includes("forceReactionDecision")).toBe(false);
    expect(Object.keys(createScratchDungeonApi(deps({ extraApi: createForcedDecisionApi() }))).sort()).toEqual(["clearForcedDecisions", "deleteScratchDungeon", "descendDungeon", "forceReactionDecision", "forcedDecisions", "retryBuild", "setRunCompleted", "startDungeon", "startScratchCombat"]);
  });
});
