// #4191 Task 3: the wiring. module.mjs hands grantFixtureItem to module.api.testing next to the #4177/#4182/#4184/#4188 functions, chains the fixture cleanup into deleteScratchDungeon's
// afterDelete after #4188's, and registers one deleteCombat cleanup through safeRegister at ready. The real functions run; fake names only.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createScratchDungeonApi } from "../scripts/scratch-dungeon.mjs";
import { createForcedDecisionApi } from "../scripts/forced-decisions.mjs";
import { createFixtureItemApi, chainCleanups } from "../scripts/fixture-items.mjs";
import { levelChain, chainWithOrphans, withGoalResolved } from "../scripts/dungeon-levels.mjs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
const deps = (over = {}) => ({
  startDungeonRun: vi.fn(), useStairs: vi.fn(), defaultStairsDeps: vi.fn(() => ({})), getRunState: () => null, replaceRunState: vi.fn(), getAllRunStates: () => ({}), abandonRun: vi.fn(),
  withGoalResolved, levelChain, chainWithOrphans, loadTrapPlacementTable: vi.fn(), placementFor: vi.fn(), triggerOf: vi.fn(), buildRoom: vi.fn(), randomID: () => "r1", ...over,
});

describe("the testing object", () => {
  it("keeps every earlier function and adds grantFixtureItem", () => {
    const api = createScratchDungeonApi(deps({ extraApi: { ...createForcedDecisionApi(), ...createFixtureItemApi() } }));
    expect(Object.keys(api).sort()).toEqual(["clearForcedDecisions", "deleteScratchDungeon", "descendDungeon", "forceReactionDecision", "forcedDecisions", "grantFixtureItem", "retryBuild", "setRunCompleted", "startDungeon", "startScratchCombat"]);
  });
});

describe("chainCleanups", () => {
  it("runs every cleanup with the same argument; a sync throw or a rejection in one does not stop the others", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = vi.fn(() => { throw new Error("sync"); });
    const b = vi.fn(async () => { throw new Error("async"); });
    const c = vi.fn();
    expect(() => chainCleanups(a, b, c)("S1")).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    for (const f of [a, b, c]) expect(f).toHaveBeenCalledWith("S1");
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("module.mjs wiring (source pins)", () => {
  it("testing spreads the fixture API into extraApi and chains the scene cleanup", () => {
    const i = src.indexOf("testing: createScratchDungeonApi(");
    expect(i).toBeGreaterThan(-1);
    const body = src.slice(i, i + 1900);
    expect(body).toMatch(/afterDelete: chainCleanups\(clearForcedDecisionsOnScene, removeFixtureItemsOnScene, removeScratchClassActorsOnScene\),/);
    expect(body).toMatch(/extraApi: \{ \.\.\.createForcedDecisionApi\(\), \.\.\.createFixtureItemApi\(\), \.\.\.createHeuristicTurnApi\(\{ play: playHeuristicTurn \}\), \.\.\.createRunCandidateApi\(\{ getPending: \(c\) => getPendingAgentTurn\(c\), apply: applyAgentDecision, burstCenters: BURST_CENTERS\.burstCenters, setCenter: setBurstCenter, clearCenter: clearBurstCenter, registry: playerReactionRegistry, answer: answerPlayerReactionPrompt \}\), \.\.\.createScratchTurnApi\(\{[^\n]*?\} \}\), \.\.\.createDisableHazardApi\(\{ attempt: attemptTrapDisableForScene \}\), \.\.\.createScratchKineticistApi\(\), \.\.\.createScratchMagusApi\(\), \.\.\.createScratchGunslingerApi\(\), \.\.\.createForcedRouteApi\(FORCED_ROUTE_DEPS\), \.\.\.createTerrainArtApi\(\{ explain: explainSceneTerrainArt, getScene: \(id\) => game\.scenes\?\.get\(id\), isGM: \(\) => game\.user\?\.isGM === true \}\) },/); // #4284: the heuristic-turn API joins the spread
  });
  it("the deleteCombat cleanup is registered through safeRegister at ready and cannot reject", () => {
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => safeRegister\("fixtureItemsCleanup", \(\) => Hooks\.on\("deleteCombat", \(combat\) => \{ removeFixtureItems\(combat\?\.id\)\.catch\(\(\) => \{\}\); \}\)\)\);/);
  });
});
