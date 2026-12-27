import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// #2728 PR 2: the shared state leaf (scripts/combat-state.mjs). Three bindings span bands of scripts/dungeon-combat.mjs and so
// live here behind single-operation accessors: the two depth counters (never a get-then-set pair across an `await`) and the
// timed-strike test seam's current value (the core keeps the default, which references core functions).
const CORE_SRC = readFileSync(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8");
// #2728 PR 3: the code that reads and writes the bindings moved to combat-base-reactions.mjs with its callers; the wiring pins read both files.
const MOD_SRC = readFileSync(new URL("../scripts/combat-base-reactions.mjs", import.meta.url), "utf8");
// #2728 PR 6: setTimedStrikeSeam and the second condition enter/leave pair moved to combat-strike-reactions.mjs.
const MOD6_SRC = readFileSync(new URL("../scripts/combat-strike-reactions.mjs", import.meta.url), "utf8");
const WIRING_SRC = `${CORE_SRC}\n${MOD_SRC}\n${MOD6_SRC}`;
const LEAF_SRC = readFileSync(new URL("../scripts/combat-state.mjs", import.meta.url), "utf8");

const setLog = vi.hoisted(() => []);
vi.mock("../scripts/combat-state.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, setTimedStrikeSeamState: (v) => (setLog.push(v), real.setTimedStrikeSeamState(v)) };
});

let leaf;
beforeEach(async () => {
  vi.resetModules();
  leaf = await import("../scripts/combat-state.mjs");
});

const COUNTERS = [
  ["save roll", "enterModuleSaveRoll", "leaveModuleSaveRoll", "isModuleSaveRolling"],
  ["condition", "enterModuleCondition", "leaveModuleCondition", "isModuleConditionApplying"],
];

describe.each(COUNTERS)("%s depth counter", (_n, enter, leave, is) => {
  it("is false at rest, true while depth > 0, false again after the matching leave", () => {
    expect(leaf[is]()).toBe(false);
    leaf[enter]();
    expect(leaf[is]()).toBe(true);
    leaf[leave]();
    expect(leaf[is]()).toBe(false);
  });

  it.each([2, 3])("nests to depth %i: only the last leave clears it", (depth) => {
    for (let i = 0; i < depth; i++) leaf[enter]();
    for (let i = 0; i < depth - 1; i++) {
      leaf[leave]();
      expect(leaf[is]()).toBe(true);
    }
    leaf[leave]();
    expect(leaf[is]()).toBe(false);
  });

  it("two interleaved async enters count both and reach 0 only after both leave", async () => {
    const gate = [];
    const run = async (i) => {
      leaf[enter]();
      try { await new Promise((r) => gate.push(r)); } finally { leaf[leave](); }
    };
    const a = run(0);
    const b = run(1);
    expect(leaf[is]()).toBe(true);
    gate[0]();
    await a;
    expect(leaf[is]()).toBe(true); // b still inside
    gate[1]();
    await b;
    expect(leaf[is]()).toBe(false);
  });

  it("a leave without an enter does not corrupt: the counter stays at 0 and a later enter is still seen", () => {
    leaf[leave]();
    leaf[leave]();
    expect(leaf[is]()).toBe(false);
    leaf[enter]();
    expect(leaf[is]()).toBe(true);
    leaf[leave]();
    expect(leaf[is]()).toBe(false);
  });
});

it("the two counters are independent", () => {
  leaf.enterModuleSaveRoll();
  expect(leaf.isModuleConditionApplying()).toBe(false);
  leaf.enterModuleCondition();
  leaf.leaveModuleSaveRoll();
  expect(leaf.isModuleSaveRolling()).toBe(false);
  expect(leaf.isModuleConditionApplying()).toBe(true);
  leaf.leaveModuleCondition();
});

describe("timed-strike seam state", () => {
  it("holds null until set (the core falls back to its default), round-trips a value, and null resets", () => {
    expect(leaf.getTimedStrikeSeamState()).toBeNull();
    const v = { pick: () => 1 };
    leaf.setTimedStrikeSeamState(v);
    expect(leaf.getTimedStrikeSeamState()).toBe(v);
    leaf.setTimedStrikeSeamState(null);
    expect(leaf.getTimedStrikeSeamState()).toBeNull();
  });
});

describe("core wiring (behavioural)", () => {
  it("setTimedStrikeSeam stores {...default, ...overrides} (a partial override keeps the default's other member) and null resets to null", async () => {
    const core = await import("../scripts/dungeon-combat.mjs");
    setLog.length = 0;
    const pick = () => "mine";
    core.setTimedStrikeSeam({ pick });
    const stored = setLog.at(-1);
    expect(stored.pick).toBe(pick);
    expect(typeof stored.strikeAt).toBe("function"); // the default strikeAt survived the partial override
    core.setTimedStrikeSeam(null);
    expect(setLog.at(-1)).toBeNull();
    core.setTimedStrikeSeam({ pick });
    core.setTimedStrikeSeam(undefined);
    expect(setLog.at(-1)).toBeNull();
    expect(leaf.getTimedStrikeSeamState()).toBeNull();
  });

  it("handleConditionCreatedForReactions stands down while the module applies a condition (reads the leaf's counter)", async () => {
    const core = await import("../scripts/dungeon-combat.mjs");
    let reads = 0;
    const saved = globalThis.game;
    globalThis.game = {
      user: { id: "gm1", isGM: true },
      users: { activeGM: { isSelf: true } },
      combats: { get contents() { reads++; return []; } },
    };
    try {
      const item = { type: "condition", slug: "frightened", actor: { id: "a", type: "npc" } };
      leaf.enterModuleCondition();
      await core.handleConditionCreatedForReactions(item);
      expect(reads).toBe(0);
      expect(core.isModuleApplyingCondition()).toBe(true);
      leaf.leaveModuleCondition();
      expect(core.isModuleApplyingCondition()).toBe(false);
      await core.handleConditionCreatedForReactions(item);
      expect(reads).toBeGreaterThan(0);
    } finally {
      globalThis.game = saved;
      leaf.leaveModuleCondition();
    }
  });
});

describe("one instance", () => {
  it("a second import of the leaf sees the first's writes", async () => {
    const again = await import("../scripts/combat-state.mjs");
    expect(again).toBe(leaf); // same module instance within a registry
    leaf.enterModuleSaveRoll();
    leaf.enterModuleCondition();
    leaf.setTimedStrikeSeamState({ x: 1 });
    expect(again.isModuleSaveRolling()).toBe(true);
    expect(again.isModuleConditionApplying()).toBe(true);
    expect(again.getTimedStrikeSeamState()).toEqual({ x: 1 });
    again.leaveModuleSaveRoll();
    again.leaveModuleCondition();
  });
});

describe("leaf discipline", () => {
  it("imports nothing from the combat core or any combat-* module, and reads no game/Hooks at load", () => {
    const code = LEAF_SRC.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(code).not.toMatch(/\bimport\b/);
    expect(code).not.toMatch(/dungeon-combat|combat-/);
    expect(code).not.toMatch(/\bgame\b|\bHooks\b|globalThis/);
  });
});

describe("core wiring (source pin)", () => {
  it("declares none of the three bindings and touches none of them directly", () => {
    const code = WIRING_SRC;
    expect(code).not.toMatch(/\blet (moduleSaveRollDepth|moduleConditionDepth|timedStrikeSeam)\b/);
    expect(code).not.toMatch(/\bmoduleSaveRollDepth\b/);
    expect(code).not.toMatch(/\bmoduleConditionDepth\b/);
    expect(code).not.toMatch(/(?<![.\w])timedStrikeSeam\b/);
  });

  it("imports the accessors from the leaf and keeps the two exported predicates and setTimedStrikeSeam", () => {
    expect(WIRING_SRC).toMatch(/from "\.\/combat-state\.mjs";/);
    expect(WIRING_SRC).toMatch(/export const isModuleApplyingCondition = \(\) => isModuleConditionApplying\(\);/);
    expect(WIRING_SRC).toMatch(/export const isModuleRollingSave = \(\) => isModuleSaveRolling\(\);/);
    expect(WIRING_SRC).toMatch(/export function setTimedStrikeSeam\(overrides\)/);
  });

  it("every enter in the core is paired with a leave in a `finally` (balanced counts: 3 save, 2 condition)", () => {
    const n = (re) => (WIRING_SRC.match(re) ?? []).length;
    expect(n(/\benterModuleSaveRoll\(\)/g)).toBe(3);
    expect(n(/\bleaveModuleSaveRoll\(\)/g)).toBe(3);
    expect(n(/\benterModuleCondition\(\)/g)).toBe(2);
    expect(n(/\bleaveModuleCondition\(\)/g)).toBe(2);
    for (const m of WIRING_SRC.matchAll(/\bleaveModule(SaveRoll|Condition)\(\);/g)) {
      expect(WIRING_SRC.slice(Math.max(0, m.index - 80), m.index)).toMatch(/\}\s*finally \{[\s\S]*$/);
    }
  });
});

describe("quoted strideByPosture keys are explained (#2728)", () => {
  it("each `{ \"strideByPosture\": ...` site carries a comment naming #2728 and `quoted`", () => {
    const lines = WIRING_SRC.split("\n");
    const sites = lines.map((l, i) => [l, i]).filter(([l]) => /["']strideByPosture["']\s*:|\{\s*"strideByPosture"/.test(l) && !/kind:/.test(l));
    expect(sites.length).toBe(2);
    for (const [, i] of sites) {
      const around = lines.slice(Math.max(0, i - 1), i + 2).join("\n");
      expect(around).toMatch(/\/\/.*quoted.*#2728|\/\/.*#2728.*quoted/);
    }
  });
});
