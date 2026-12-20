import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleHoldCleared } from "../scripts/scratch-hold-ai.mjs";

// #3082: clearing holdAi resumes the current held AI turn, once. Fixtures: the live scene flag shape
// (scene.flags[MODULE_ID] + getFlag, undefined when unset) and Foundry's updateScene `changes` shapes
// (`flags[MODULE_ID].holdAi` false, or the delete form "-=holdAi" null).
const M = "pf2e-dungeon-crawl";
const sceneOf = (id, flags = {}) => ({ id, flags: { [M]: { ...flags } }, getFlag: (m, k) => (m === M ? flags[k] : undefined) });
const combatantOf = (id, { ai = true, defeated = false, minion = false } = {}) => {
  const f = { ...(ai ? { agentControlled: true } : {}), ...(minion ? { minionOf: "x" } : {}) };
  return { id, isDefeated: defeated, getFlag: (_m, k) => f[k] };
};
const combatOn = (scene, combatant) => ({ id: `c-${scene.id}`, scene, combatant });
const cleared = (value = false) => ({ flags: { [M]: { holdAi: value } } });
const deleted = { flags: { [M]: { "-=holdAi": null } } };

let resume;
beforeEach(() => { resume = vi.fn(); });
const run = (scene, changes, combats, extra = {}) => handleHoldCleared(scene, changes, { combats, isGm: () => true, resume, ...extra });

describe("handleHoldCleared", () => {
  it("holdAi false and the delete form each resume the current AI turn once", async () => {
    const scene = sceneOf("s1");
    const cb = combatantOf("g");
    const combat = combatOn(scene, cb);
    expect(await run(scene, cleared(false), [combat])).toBe(true);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledWith(combat, cb);
    expect(await run(scene, deleted, [combat])).toBe(true);
    expect(resume).toHaveBeenCalledTimes(2);
  });
  it("a write keeping the hold, an unrelated flag and a change with no module flags do nothing", async () => {
    const held = sceneOf("s1", { holdAi: true });
    const combat = combatOn(held, combatantOf("g"));
    expect(await run(held, cleared(true), [combat])).toBe(false);
    const free = sceneOf("s1");
    const c2 = combatOn(free, combatantOf("g"));
    expect(await run(free, { flags: { [M]: { noRewards: true } } }, [c2])).toBe(false);
    expect(await run(free, { name: "x" }, [c2])).toBe(false);
    expect(await run(free, { flags: { other: { holdAi: false } } }, [c2])).toBe(false);
    expect(await run(free, {}, [c2])).toBe(false);
    expect(resume).not.toHaveBeenCalled();
  });
  it("a scene whose live flag is still true is not resumed even if the change says false", async () => {
    const held = sceneOf("s1", { holdAi: true });
    expect(await run(held, cleared(false), [combatOn(held, combatantOf("g"))])).toBe(false);
    expect(resume).not.toHaveBeenCalled();
  });
  it("a current non-AI, defeated or minion combatant is not resumed; neither is a combat with no combatant", async () => {
    const scene = sceneOf("s1");
    for (const cb of [combatantOf("p", { ai: false }), combatantOf("d", { defeated: true }), combatantOf("m", { minion: true }), null]) {
      expect(await run(scene, cleared(false), [combatOn(scene, cb)])).toBe(false);
    }
    expect(resume).not.toHaveBeenCalled();
  });
  it("a non-GM client does nothing", async () => {
    const scene = sceneOf("s1");
    expect(await run(scene, cleared(false), [combatOn(scene, combatantOf("g"))], { isGm: () => false })).toBe(false);
    expect(resume).not.toHaveBeenCalled();
  });
  it("combats on other scenes are untouched, and several combats on this scene each resume once", async () => {
    const scene = sceneOf("s1");
    const other = sceneOf("s9");
    const mine = combatOn(scene, combatantOf("g"));
    const theirs = combatOn(other, combatantOf("h"));
    const noScene = { id: "c0", scene: null, combatant: combatantOf("i") };
    await run(scene, cleared(false), [theirs, noScene, mine]);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume.mock.calls[0][0]).toBe(mine);
  });
  it("a second event without the flag (already cleared) does not resume again", async () => {
    const scene = sceneOf("s1");
    const combat = combatOn(scene, combatantOf("g"));
    await run(scene, cleared(false), [combat]);
    await run(scene, { flags: { [M]: { other: 1 } } }, [combat]);
    expect(resume).toHaveBeenCalledTimes(1);
  });
  it("defaults to game.combats and game GM check, accepts a Collection-like iterable, and never throws", async () => {
    const scene = sceneOf("s1");
    const combat = combatOn(scene, combatantOf("g"));
    globalThis.game = { combats: new Set([combat]), users: { activeGM: { isSelf: true } } };
    expect(await handleHoldCleared(scene, cleared(false), { resume })).toBe(true);
    const boom = vi.fn(() => { throw new Error("x"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handleHoldCleared(scene, cleared(false), { resume: boom })).resolves.toBe(false);
    await expect(handleHoldCleared(null, null, { resume })).resolves.toBe(false);
  });
});

describe("module.mjs wiring", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("imports what the hook uses, each name once", () => {
    expect(src).toMatch(/import \{ handleHoldCleared \} from "\.\/scratch-hold-ai\.mjs"/);
    const block = src.match(/import \{([^}]*)\} from "\.\/dungeon-combat\.mjs";/)[1];
    for (const n of ["noteAgentPhase", "armAgentTimeout", "runAgentDecisionLoop"]) expect(block.match(new RegExp(`\\b${n}\\b`, "g"))?.length).toBe(1);
  });
  it("registers one updateScene hook that restarts the turn through the turn-start calls", () => {
    expect(src.match(/Hooks\.on\("updateScene"/g)?.length).toBe(1);
    expect(src).toMatch(/handleHoldCleared\(scene, changes, \{ resume: restartAgentTurn \}\)/);
    expect(src).toMatch(/noteAgentPhase\(combat, combatant\.id, "setup"\);\s*armAgentTimeout\(combat, combatant\);\s*runAgentDecisionLoop\(combat, combatant\);/);
  });
});
