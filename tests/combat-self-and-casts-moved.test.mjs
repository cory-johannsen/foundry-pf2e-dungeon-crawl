import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseSymbols } from "../tools/combat-symbol-graph.mjs";
import { importGraph, combatModuleFiles, combatModuleProblems, relativeImports } from "../tools/check-combat-modules.mjs";
import { SERIES_MODULES } from "./helpers/combat-source.mjs";

// #2728 PR 10: layers 25-26 of the layered extraction (the NPC self-ability vocabulary and executor, the save/attack spell casts and save-outcome
// turn hooks, the NPC move / strike executors, swallow, spellstrike, command-minion and sustained-spell code) moved verbatim from
// scripts/dungeon-combat.mjs into scripts/combat-self-and-casts.mjs.  TWO recursive-group seam functions move with them (computeNpcSelfEntries and
// executeNpcSelfCandidate): their registerSeam calls stay in the core, which imports both back.  This pins WHERE each moved symbol lives, that the
// core still exposes every name it exported (as the same binding), that the module is a leaf of the combat graph with no load-time side effects,
// and that the seams are still registered before any load-time injection.
const MODULE = "combat-self-and-casts.mjs";
const SCRIPTS = new URL("../scripts/", import.meta.url);
const coreSrc = readFileSync(new URL("dungeon-combat.mjs", SCRIPTS), "utf8");
let modSrc = "";
try { modSrc = readFileSync(new URL(MODULE, SCRIPTS), "utf8"); } catch { /* red until the module exists */ }

const MOVED = [
  "executeFastSwallowReaction", "handleManualStrikeDamage", "answerReactionConfirm", "computeNpcSelfEntries",
  "computeKineticAuraEntries", "swarmingBitesDeps", "applyNpcEruptionPush", "swallowTurnEnd", "applyNpcSwallowWhole",
  "executeNpcMoveCandidate", "NPC_STRIKE_EXECUTORS", "executeNpcStrikeCandidate", "applySaveSpellOutcome",
  "castSpellAndApplySave", "castAreaSpellAndApplySaves", "castAttackSpellAndApplyRoll", "castAttackSpellAndApplyRollMarked",
  "runSaveOutcomeTurnStart", "runSaveOutcomeTurnEnd", "bindSuffocationCardRender", "executeNpcSelfCandidate",
  "playMinionCommand", "executeCommandMinionCandidate", "executeSpellstrike", "executeSpellstrikeSupport",
  "runSustainedTurnStart",
];
/** The moved names the core exported before the move: each is re-exported from it. */
const EXPORTED = [
  "handleManualStrikeDamage", "answerReactionConfirm", "computeNpcSelfEntries", "computeKineticAuraEntries", "swallowTurnEnd",
  "applyNpcSwallowWhole", "executeNpcMoveCandidate", "applySaveSpellOutcome", "castSpellAndApplySave",
  "castAreaSpellAndApplySaves", "castAttackSpellAndApplyRoll", "runSaveOutcomeTurnStart", "runSaveOutcomeTurnEnd",
  "bindSuffocationCardRender", "executeNpcSelfCandidate", "playMinionCommand", "executeCommandMinionCandidate",
  "executeSpellstrike", "executeSpellstrikeSupport", "runSustainedTurnStart",
];
/** The moved names the core still uses: imported back into it. */
// #2728 PR 11: names that only the PR 11 code used are no longer imported back into the core (the new module imports them from here): executeFastSwallowReaction, computeKineticAuraEntries, executeSpellstrike, executeSpellstrikeSupport.
// #2728 PR 12: names that only the PR 12 code used are no longer imported back into the core (the new module imports them from here): applySaveSpellOutcome, castSpellAndApplySave, castAreaSpellAndApplySaves, castAttackSpellAndApplyRoll, executeNpcMoveCandidate, executeCommandMinionCandidate, executeNpcStrikeCandidate.
const IMPORT_BACK = [
  "computeNpcSelfEntries", "executeNpcSelfCandidate",
];
/** Module-level bindings that moved with ALL their readers and writers (one instance each): none in PR 10. */
const LETS = [];
/** Deferred to later PRs of the series: they stay in the core. */
const DEFERRED = [];
const SEAMS = ["applyDefeatIfReducedToZero", "strideByPosture", "executeAllyProtectionBody", "executeAttackTriggeredReaction", "interceptSpellCasting", "armAgentTimeout", "computeNpcSelfEntries", "executeNpcSelfCandidate"];

const SEAMS_MOVED = ["computeNpcSelfEntries", "executeNpcSelfCandidate"];
/** Seam functions that moved in earlier PRs (PR 6: executeAllyProtectionBody, interceptSpellCasting; PR 7: applyDefeatIfReducedToZero, strideByPosture, executeAttackTriggeredReaction); only their registrations stay in the core. */
const SEAMS_EARLIER = ["executeAllyProtectionBody", "interceptSpellCasting", "applyDefeatIfReducedToZero", "strideByPosture", "executeAttackTriggeredReaction"];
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

describe("combat-self-and-casts.mjs: where the moved code lives (#2728 PR 10)", () => {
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

  it("the two moved seam functions live in the module, all eight registrations stay in the core, and the frozen ally-grant host table still captures them through the seam wrappers", () => {
    const inMod = names(modSrc);
    const inCore = names(coreSrc);
    expect(SEAMS_MOVED.filter((n) => !inMod.has(n) || inCore.has(n))).toEqual([]);
    expect(inMod.has("armAgentTimeout")).toBe(false); // #2728 PR 12: the last seam function moved to combat-agent-loop.mjs (its registration stays in the core, checked below); the filter on the next line covers the other seams only
    expect(SEAMS.filter((n) => n !== "armAgentTimeout" && !SEAMS_MOVED.includes(n) && !SEAMS_EARLIER.includes(n)).filter((n) => inMod.has(n) || !inCore.has(n))).toEqual([]);
    for (const n of SEAMS) expect(coreSrc).toContain(`registerSeam("${n}", ${n});`);
    expect(modSrc).not.toMatch(/registerSeam\(/);
    // ALLY_REACTION_GRANT_CORE (frozen at load in combat-death-and-movement.mjs) holds the seam WRAPPERS, which only throw when CALLED: moving the raw functions needs no edit there.
    const dm = readFileSync(new URL("combat-death-and-movement.mjs", SCRIPTS), "utf8");
    expect(dm).toContain("allyAbilityEntries: seam.computeNpcSelfEntries, runAllyAbility: seam.executeNpcSelfCandidate");
  });

  it("each moved module-level let has one instance, in the module", () => {
    for (const n of LETS) {
      expect(modSrc.match(new RegExp(`^let ${n}\\b`, "gm"))?.length, n).toBe(1);
      expect(coreSrc.match(new RegExp(`(?<![\\w$.])${n}(?![\\w$])`, "g")), `${n} not used in the core`).toBeNull();
    }
  });
});

describe("combat-self-and-casts.mjs: the core's surface is unchanged (#2728 PR 10)", () => {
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
    const mod = await import("../scripts/combat-self-and-casts.mjs");
    for (const n of EXPORTED) {
      expect(mod[n], n).toBeDefined(); // functions and frozen host consts alike (PR 10 exports the *_CORE tables)
      expect(core[n], n).toBe(mod[n]);
    }
  });
});

describe("combat-self-and-casts.mjs: a leaf of the combat graph with no load-time effects (#2728 PR 10)", () => {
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
