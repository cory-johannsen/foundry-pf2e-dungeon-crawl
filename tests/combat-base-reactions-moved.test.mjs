import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseSymbols } from "../tools/combat-symbol-graph.mjs";
import { importGraph, combatModuleFiles, combatModuleProblems, relativeImports } from "../tools/check-combat-modules.mjs";
import { SERIES_MODULES } from "./helpers/combat-source.mjs";

// #2728 PR 3: layers 0-3 of the layered extraction (save/condition/cover reactions, forced moves and escapes, terrain reactions,
// summon lifecycle, maneuver outcomes, resolveCombat*) moved verbatim from scripts/dungeon-combat.mjs into
// scripts/combat-base-reactions.mjs.  This pins WHERE each moved symbol lives, that the core still exposes every name it exported
// (as the same binding), that the module is a leaf of the combat graph with no load-time side effects, and that the seams are
// still registered before any load-time injection.
const MODULE = "combat-base-reactions.mjs";
const SCRIPTS = new URL("../scripts/", import.meta.url);
const coreSrc = readFileSync(new URL("dungeon-combat.mjs", SCRIPTS), "utf8");
let modSrc = "";
try { modSrc = readFileSync(new URL(MODULE, SCRIPTS), "utf8"); } catch { /* red until the module exists */ }

const MOVED = [
  "resolveCombat", "resolveCombatInner", "agentTimerGenerationSeq", "nextAgentTimerGeneration", "executeInvokingReaction",
  "emitDamagedAtopTerrain", "handleCrumbleActorUpdate", "crumbleAtDamageSeam", "resolveDarknessReactions",
  "resolveDarknessAfterWalk", "executeShoveReaction", "executeTossMove", "executeEscapeMove", "applyOtherTriggeredReactions",
  "executeIronCommand", "executeElectricReflexesReaction", "resolveShieldBlockForHit", "resolvePlayerShieldBlock",
  "requestSoulConfirm", "forcedMoveHazardDeps", "applyFallToCombatant", "kineticJunctionOverride", "kineticJunctionRaw",
  "setKineticJunctions", "resolveKineticJunctions", "executeForcedMoveOutcome", "isModuleApplyingCondition",
  "isModuleRollingSave", "saveRerollFor", "applySaveReactions", "rollSaveWithReactions", "handleSaveRollForReactions",
  "answerSaveReaction", "applyConditionWithReactions", "handleConditionCreatedForReactions", "mistEscapeDeps",
  "coverFallbackLogged", "coverEffectData", "withCoverBonus", "withSaveCover", "fatedDuelDeps", "demoralizeOnHitDeps",
  "applyNpcAfterStrikeUse", "executeStrikeWithOnHit", "runPassiveEquipmentRiders", "applyManeuverOutcome",
  "applyBaseManeuverOutcome", "applyManeuverRiders", "executeManeuverCandidate", "applyNpcMarkedTarget", "summonRemovalDepth",
  "isSummonRemovalRunning", "removeSummonedCombatants", "removeSummonedTokensAtCombatEnd", "sweepSummonLifetimes",
  "dismissSummonsOfDefeatedSummoner", "applyCreatureSummon", "applyMountSummon", "executeNpcSummonCandidate",
  "executeDismissSummonCandidate", "PISTOL_CORE", "OSTENTATIOUS_RELOAD_CORE", "CONSUME_SOUL_CORE", "MARK_HOST",
  "CHANGE_CHARACTERS_CORE", "runKineticJunctionStep", "rollNpcAbilitySaveDetailed",
];
/** The moved names the core exported before the move: each is re-exported from it. */
const EXPORTED = [
  "nextAgentTimerGeneration", "executeInvokingReaction", "emitDamagedAtopTerrain", "handleCrumbleActorUpdate",
  "executeShoveReaction", "executeTossMove", "executeEscapeMove", "requestSoulConfirm", "applyFallToCombatant",
  "setKineticJunctions", "executeForcedMoveOutcome", "isModuleApplyingCondition", "isModuleRollingSave", "applySaveReactions",
  "rollSaveWithReactions", "handleSaveRollForReactions", "applyConditionWithReactions", "handleConditionCreatedForReactions",
  "mistEscapeDeps", "withCoverBonus", "withSaveCover", "isSummonRemovalRunning", "removeSummonedCombatants",
  "removeSummonedTokensAtCombatEnd", "sweepSummonLifetimes", "dismissSummonsOfDefeatedSummoner", "executeNpcSummonCandidate",
  "executeDismissSummonCandidate", "rollNpcAbilitySaveDetailed",
];
/** The moved names the core still uses: imported back into it. */
// #2728 PR 7: names the moved PR 7 code was the core's only user of are no longer imported back into the core (the new module imports them from here).
// #2728 PR 8: names that only the PR 8 code used are no longer imported back into the core (the new module imports them from here): withCoverBonus, applyOtherTriggeredReactions, resolveShieldBlockForHit, runPassiveEquipmentRiders, demoralizeOnHitDeps.
// #2728 PR 9: names that only the PR 9 code used are no longer imported back into the core (the new module imports them from here): applyConditionWithReactions, resolvePlayerShieldBlock, applyManeuverOutcome, runKineticJunctionStep, OSTENTATIOUS_RELOAD_CORE.
// #2728 PR 10: names that only the PR 10 code used are no longer imported back into the core (the new module imports them from here): rollNpcAbilitySaveDetailed, answerSaveReaction, CONSUME_SOUL_CORE, executeForcedMoveOutcome, executeStrikeWithOnHit, applyNpcAfterStrikeUse, applyNpcMarkedTarget.
// #2728 PR 11: names that only the PR 11 code used are no longer imported back into the core (the new module imports them from here): fatedDuelDeps, PISTOL_CORE.
// #2728 PR 12: names that only the PR 12 code used are no longer imported back into the core (the new module imports them from here): nextAgentTimerGeneration, rollSaveWithReactions, mistEscapeDeps, executeManeuverCandidate, requestSoulConfirm, executeNpcSummonCandidate, executeDismissSummonCandidate.
const IMPORT_BACK = [
  "CHANGE_CHARACTERS_CORE", "withSaveCover",
];
/** Module-level bindings that moved with ALL their readers and writers (one instance each). */
const LETS = [
  "agentTimerGenerationSeq", "kineticJunctionOverride", "kineticJunctionRaw", "coverFallbackLogged", "summonRemovalDepth",
];
/** Deferred to later PRs of the series: they stay in the core. */
const DEFERRED = []; // #2728 PR 8: setSpellshapeDeps / spellshapeDeps moved to combat-strike-executors.mjs
const SEAMS = ["applyDefeatIfReducedToZero", "strideByPosture", "executeAllyProtectionBody", "executeAttackTriggeredReaction", "interceptSpellCasting", "armAgentTimeout", "computeNpcSelfEntries", "executeNpcSelfCandidate"];

const names = (src) => new Set(parseSymbols(src).filter((s) => s.kind !== "statement").map((s) => s.name));
/** Column-0 statements that declare nothing, except the module's own `export { ... };` footer (it runs nothing). */
const statements = (src) => {
  const lines = src.split("\n");
  return parseSymbols(src).filter((s) => s.kind === "statement" && !/^export\s*\{[^}]*\};?\s*$/.test(lines.slice(s.start - 1, s.end).join(" ")));
};
/** The names an `import { ... } from "<spec>"` (or `export { ... } from`) in `src` lists. */
const listed = (src, kind, spec) => {
  const out = new Set();
  const re = new RegExp(`^${kind}\\s*\\{([^}]*)\\}\\s*from\\s*"${spec.replace(/[.]/g, "\\.")}"`, "gm");
  for (const m of src.matchAll(re)) for (const p of m[1].split(",")) if (p.trim()) out.add(p.trim().split(/\s+as\s+/)[0]);
  return out;
};

describe("combat-base-reactions.mjs: where the moved code lives (#2728 PR 3)", () => {
  it("the module file exists", () => {
    expect(modSrc.length).toBeGreaterThan(0);
  });

  it("every moved symbol is declared in the module and in none of the core's top-level declarations", () => {
    const inMod = names(modSrc);
    const inCore = names(coreSrc);
    expect(MOVED.filter((n) => !inMod.has(n))).toEqual([]);
    expect(MOVED.filter((n) => inCore.has(n))).toEqual([]);
  });

  it("the module declares nothing but the moved symbols", () => {
    expect([...names(modSrc)].filter((n) => !MOVED.includes(n))).toEqual([]);
  });

  it("the deferred symbols stay in the core (and are not in the module)", () => {
    const inCore = names(coreSrc);
    const inMod = names(modSrc);
    expect(DEFERRED.filter((n) => !inCore.has(n))).toEqual([]);
    expect(DEFERRED.filter((n) => inMod.has(n))).toEqual([]);
  });

  it("none of the eight seam functions moved (their registration stays in the core)", () => {
    const inMod = names(modSrc);
    expect(SEAMS.filter((n) => inMod.has(n))).toEqual([]);
    for (const n of SEAMS) expect(coreSrc).toContain(`registerSeam("${n}", ${n});`);
  });

  it("each moved module-level let has one instance, in the module", () => {
    for (const n of LETS) {
      expect(modSrc.match(new RegExp(`^let ${n}\\b`, "gm"))?.length, n).toBe(1);
      expect(coreSrc.match(new RegExp(`(?<![\\w$.])${n}(?![\\w$])`, "g")), `${n} not used in the core`).toBeNull();
    }
  });
});

describe("combat-base-reactions.mjs: the core's surface is unchanged (#2728 PR 3)", () => {
  it("every previously exported moved name is re-exported from the core by `export { ... } from`", () => {
    const re = listed(coreSrc, "export", `./${MODULE}`);
    expect(EXPORTED.filter((n) => !re.has(n))).toEqual([]);
    expect([...re].filter((n) => !EXPORTED.includes(n))).toEqual([]);
  });

  it("every moved name the core still uses is imported back, and the module exports it", () => {
    const imp = listed(coreSrc, "import", `./${MODULE}`);
    expect(IMPORT_BACK.filter((n) => !imp.has(n))).toEqual([]);
    expect([...imp].filter((n) => !IMPORT_BACK.includes(n))).toEqual([]);
    const exp = new Set([...modSrc.matchAll(/^export\s+(?:async\s+)?(?:function|const|let)\s+([\w$]+)/gm)].map((m) => m[1]));
    for (const m of modSrc.matchAll(/^export\s*\{([^}]*)\};/gm)) for (const p of m[1].split(",")) if (p.trim()) exp.add(p.trim());
    expect([...EXPORTED, ...IMPORT_BACK].filter((n) => !exp.has(n))).toEqual([]);
  });

  it("each exported moved name resolves from dungeon-combat.mjs as the same binding as the module's", async () => {
    vi.resetModules();
    const core = await import("../scripts/dungeon-combat.mjs");
    const mod = await import("../scripts/combat-base-reactions.mjs");
    for (const n of EXPORTED) {
      expect(typeof mod[n], n).toBe("function");
      expect(core[n], n).toBe(mod[n]);
    }
  });
});

describe("combat-base-reactions.mjs: a leaf of the combat graph with no load-time effects (#2728 PR 3)", () => {
  it("it imports nothing from dungeon-combat.mjs and sits in no import cycle", () => {
    const scripts = new URL("./", SCRIPTS).pathname;
    expect(combatModuleFiles(scripts)).toContain(MODULE);
    expect(relativeImports(modSrc)).not.toContain("./dungeon-combat.mjs");
    expect(combatModuleProblems(importGraph(scripts, combatModuleFiles(scripts)))).toEqual([]);
  });

  it("the test-source manifest lists the module", () => {
    expect(SERIES_MODULES).toContain(MODULE);
  });

  it("the module has no load-time effect: no Hooks use, no column-0 statement (only declarations and frozen consts)", () => {
    expect(modSrc).not.toMatch(/\bHooks\s*\.\s*(on|once|callAll|call)\s*\(/);
    expect(statements(modSrc)).toEqual([]);
  });
});
