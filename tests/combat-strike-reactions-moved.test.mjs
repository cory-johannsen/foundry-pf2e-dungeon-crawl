import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseSymbols } from "../tools/combat-symbol-graph.mjs";
import { importGraph, combatModuleFiles, combatModuleProblems, relativeImports } from "../tools/check-combat-modules.mjs";
import { SERIES_MODULES } from "./helpers/combat-source.mjs";

// #2728 PR 6: layers 14-16 of the layered extraction (the strike reactions, skill-check and escape reactions, death and dying strikes, the
// held / extended-reach / two-target / each-in-reach strike executors, the cast*AndApply spell bodies, the targeted-strike and shot feat
// executors and their *_CORE host tables) moved verbatim from scripts/dungeon-combat.mjs into scripts/combat-strike-reactions.mjs.
// Two of the eight recursive-group seam functions move with them (executeAllyProtectionBody, interceptSpellCasting); their registerSeam calls
// stay in the core, which imports the functions back.
// This pins WHERE each moved symbol lives, that the core still exposes every name it exported (as the same binding), that the module
// is a leaf of the combat graph with no load-time side effects, and that the seams are still registered before any load-time injection.
const MODULE = "combat-strike-reactions.mjs";
const SCRIPTS = new URL("../scripts/", import.meta.url);
const coreSrc = readFileSync(new URL("dungeon-combat.mjs", SCRIPTS), "utf8");
let modSrc = "";
try { modSrc = readFileSync(new URL(MODULE, SCRIPTS), "utf8"); } catch { /* red until the module exists */ }

const MOVED = [
  "handleReactorDamagedActorUpdate", "resolveProximityTurnReactions", "runAuraOwnSaves", "executeStrikeReaction",
  "resolveStrikeReactions", "executeCounterStrikeReaction", "commitSkillCheckReaction", "handleSkillCheckForReactions",
  "handleEscapeCritFail", "executeAllyProtectionBody", "walkWithMoveReactions", "executeDyingStrike", "executeDeathReaction",
  "interceptSpellCasting", "collectPlayerSpellReactionOptions", "commitPlayerSpellReaction", "detonateDuePendingBlasts",
  "executeHeldStrike", "applyPathDamage", "applyCarryRider", "npcStrikeSeries", "executeStrikeAgainstGrabbed",
  "executeExtendedReachStrike", "executeTwoTargetStrikes", "executeEachInReach", "executeStrikePlusSelfBuff",
  "executeCastThenStrike", "executeStrikeWithBleedOnDamage", "rollAndApplyStrikeAtVariant", "castMultiStrikeBundleAndApply",
  "castDebuffSpellAndApplyCondition", "castHealSpellAndApply", "castDualHealAndApply", "castDualAreaAndApply",
  "castTargetCountSpellAndApply", "DEFAULT_TIMED_STRIKE_SEAM", "currentTimedStrikeSeam", "setTimedStrikeSeam",
  "applyNpcCorpseMoveBlast", "applyNpcReleaseCorpse", "executeLunge", "executeTwinFeint", "executeTargetedStrikeFeat",
  "SHOT_FEAT_CORE", "CALLED_SHOT_CORE", "TRICK_SHOT_CORE", "RELOAD_COMPOSITION_CORE", "INFESTED_SHADOW_CORE", "explodeFirearm",
  "executeMisfireFeat",
];
/** The moved names the core exported before the move: each is re-exported from it. */
const EXPORTED = [
  "handleReactorDamagedActorUpdate", "resolveProximityTurnReactions", "runAuraOwnSaves", "executeStrikeReaction",
  "executeCounterStrikeReaction", "commitSkillCheckReaction", "handleSkillCheckForReactions", "handleEscapeCritFail",
  "interceptSpellCasting", "collectPlayerSpellReactionOptions", "commitPlayerSpellReaction", "detonateDuePendingBlasts",
  "applyPathDamage", "applyCarryRider", "castDualAreaAndApply", "castTargetCountSpellAndApply", "setTimedStrikeSeam",
  "explodeFirearm",
];
/** The moved names the core still uses: imported back into it. */
// #2728 PR 7: names the moved PR 7 code was the core's only user of are no longer imported back into the core (the new module imports them from here).
// #2728 PR 9: names that only the PR 9 code used are no longer imported back into the core (the new module imports them from here): npcStrikeSeries, executeTargetedStrikeFeat, RELOAD_COMPOSITION_CORE, executeMisfireFeat, SHOT_FEAT_CORE, CALLED_SHOT_CORE.
// #2728 PR 10: names that only the PR 10 code used are no longer imported back into the core (the new module imports them from here): INFESTED_SHADOW_CORE, executeHeldStrike, applyCarryRider, applyPathDamage, executeStrikeAgainstGrabbed, executeExtendedReachStrike, executeTwoTargetStrikes, executeEachInReach, executeStrikePlusSelfBuff, executeStrikeWithBleedOnDamage, executeCastThenStrike, applyNpcReleaseCorpse, applyNpcCorpseMoveBlast.
// #2728 PR 11: names that only the PR 11 code used are no longer imported back into the core (the new module imports them from here): TRICK_SHOT_CORE, executeLunge, executeTwinFeint.
// #2728 PR 12: names that only the PR 12 code used are no longer imported back into the core (the new module imports them from here): executeCounterStrikeReaction, castDualHealAndApply, castDebuffSpellAndApplyCondition, castMultiStrikeBundleAndApply, castHealSpellAndApply, castDualAreaAndApply, castTargetCountSpellAndApply.
const IMPORT_BACK = [
  "executeAllyProtectionBody", "interceptSpellCasting", "rollAndApplyStrikeAtVariant",
];
/** Module-level bindings that moved with ALL their readers and writers (one instance each): none in PR 6. */
const LETS = [];
/** Deferred to later PRs of the series: they stay in the core. */
const DEFERRED = []; // #2728 PR 8: setSpellshapeDeps / spellshapeDeps moved to combat-strike-executors.mjs
const SEAMS = ["applyDefeatIfReducedToZero", "strideByPosture", "executeAllyProtectionBody", "executeAttackTriggeredReaction", "interceptSpellCasting", "armAgentTimeout", "computeNpcSelfEntries", "executeNpcSelfCandidate"];

/** #2728 PR 10: seam functions that moved to combat-self-and-casts.mjs (pinned by tests/combat-self-and-casts-moved.test.mjs; only their registration stays in the core). */
const SEAMS_PR10 = ["computeNpcSelfEntries", "executeNpcSelfCandidate"];
const SEAMS_MOVED = ["executeAllyProtectionBody", "interceptSpellCasting"];
// #2728 PR 7: these three moved on to combat-death-and-movement.mjs (so they are in neither this module nor the core any more).
const SEAMS_PR7 = ["applyDefeatIfReducedToZero", "strideByPosture", "executeAttackTriggeredReaction"];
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

describe("combat-strike-reactions.mjs: where the moved code lives (#2728 PR 6)", () => {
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

  it("two seam functions moved (executeAllyProtectionBody, interceptSpellCasting) and the other six stayed; every registration stays in the core", () => {
    const inMod = names(modSrc);
    const inCore = names(coreSrc);
    expect(SEAMS_MOVED.filter((n) => !inMod.has(n) || inCore.has(n))).toEqual([]);
    expect(inMod.has("armAgentTimeout")).toBe(false); // #2728 PR 12: the last seam function moved to combat-agent-loop.mjs (its registration stays in the core, checked below); the filter on the next line covers the other seams only
    expect(SEAMS.filter((n) => n !== "armAgentTimeout" && !SEAMS_MOVED.includes(n) && !SEAMS_PR7.includes(n) && !SEAMS_PR10.includes(n)).filter((n) => inMod.has(n) || !inCore.has(n))).toEqual([]);
    for (const n of SEAMS) expect(coreSrc).toContain(`registerSeam("${n}", ${n});`);
    expect(modSrc).not.toMatch(/registerSeam\(/);
  });

  it("each moved module-level let has one instance, in the module", () => {
    for (const n of LETS) {
      expect(modSrc.match(new RegExp(`^let ${n}\\b`, "gm"))?.length, n).toBe(1);
      expect(coreSrc.match(new RegExp(`(?<![\\w$.])${n}(?![\\w$])`, "g")), `${n} not used in the core`).toBeNull();
    }
  });
});

describe("combat-strike-reactions.mjs: the core's surface is unchanged (#2728 PR 6)", () => {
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
    const mod = await import("../scripts/combat-strike-reactions.mjs");
    for (const n of EXPORTED) {
      expect(mod[n], n).toBeDefined(); // functions and frozen host consts alike (PR 6 exports the *_CORE tables)
      expect(core[n], n).toBe(mod[n]);
    }
  });
});

describe("combat-strike-reactions.mjs: a leaf of the combat graph with no load-time effects (#2728 PR 6)", () => {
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
    expect([...modSrc.matchAll(/\bHooks\s*\.\s*(on|once|callAll|call)\s*\(/g)].map((m) => m.index)).toEqual([]);
    expect(statements(modSrc)).toEqual([]);
  });
});
