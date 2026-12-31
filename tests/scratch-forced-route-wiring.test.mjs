// #4459: module.mjs wiring of the forced-route hooks, and the seam pin in planNpcMove: the plain-move walk is `forcedWalkFor(...) ?? planPostureWalk(...)` and the #4461 re-route skips a forced walk.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
const leaves = readFileSync(new URL("../scripts/combat-leaves-4.mjs", import.meta.url), "utf8");

describe("module.mjs wiring (#4459)", () => {
  it("imports the api, the store's turn and cleanup helpers and the scene guard", () => {
    expect(src).toMatch(/import \{ createForcedRouteApi \} from "\.\/scratch-forced-route-api\.mjs"/);
    expect(src).toMatch(/import \{ noteForcedRouteTurn, clearRoutesOfCombat \} from "\.\/scratch-forced-route\.mjs"/);
    expect(src).toMatch(/import \{ isScratchPlayerActor, assertScratchHeldCombat \} from "\.\/scratch-hazard-turn\.mjs"/);
  });
  it("spreads the api into extraApi with the injected guards", () => {
    expect(src).toMatch(/\.\.\.createForcedRouteApi\(FORCED_ROUTE_DEPS\)/);
    expect(src).toMatch(/const FORCED_ROUTE_DEPS = \{\s*assertHeld: assertScratchHeldCombat,/);
  });
  it("registers the two lifetime hooks through safeRegister inside Hooks.once(ready), updateCombat on turn/round and deleteCombat", () => {
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => safeRegister\("forcedRouteTurn", \(\) => Hooks\.on\("updateCombat", \(combat, changes\) => \{[^\n]*\n\s*try \{ if \(changes && \("turn" in changes \|\| "round" in changes\)\) noteForcedRouteTurn\(combat\);/);
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => safeRegister\("forcedRouteCleanup", \(\) => Hooks\.on\("deleteCombat", \(combat\) => \{[^\n]*\n\s*try \{ clearRoutesOfCombat\(combat\?\.id\);/);
  });
  it("reads `game` only inside calls: FORCED_ROUTE_DEPS holds functions", () => {
    const block = /const FORCED_ROUTE_DEPS = \{[\s\S]*?\n\};/.exec(src)?.[0] ?? "";
    for (const line of block.split("\n")) if (/\bgame\b/.test(line)) expect(line).toMatch(/=>/);
  });
});

describe("the planNpcMove seam (#4459)", () => {
  it("the plain-move walk is the forced walk else the planner's, and the path-set re-route leaves a forced walk alone", () => {
    expect(leaves).toMatch(/let walk = forcedWalkFor\(combat, combatant, \{ budget, passThroughHostiles: walkOpts\.passThroughHostiles, deps: forcedRouteDeps\(\) \}\) \?\? planPostureWalk\(combat, combatant, posture, target, budget\.squares, walkOpts\);/);
    expect(leaves).toMatch(/plan\.moveSave\?\.entry\?\.set === "path" && !plan\.straightLine && walk\.status === "ok" && !walk\.forced/);
  });
  it("forcedWalkFor is called once in the file (no second seam)", () => {
    expect(leaves.match(/forcedWalkFor\(/g)).toHaveLength(1);
  });
});
