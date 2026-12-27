import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseSymbols } from "../tools/combat-symbol-graph.mjs";
import { importGraph, combatModuleFiles, combatModuleProblems, relativeImports } from "../tools/check-combat-modules.mjs";
import { SERIES_MODULES } from "./helpers/combat-source.mjs";

// #2728 PR 5: layers 8-13 of the layered extraction (the cast*Marked spell executors, own-event reactions, aura saves,
// applyBasicSaveDamage, dispel riders, the *_CORE spell host tables) plus setOwnEventDeps / ownEventDepsOverride (deferred by PR 1)
// moved verbatim from scripts/dungeon-combat.mjs into scripts/combat-spell-executors.mjs.
// This pins WHERE each moved symbol lives, that the core still exposes every name it exported (as the same binding), that the module
// is a leaf of the combat graph with no load-time side effects, and that the seams are still registered before any load-time injection.
const MODULE = "combat-spell-executors.mjs";
const SCRIPTS = new URL("../scripts/", import.meta.url);
const coreSrc = readFileSync(new URL("dungeon-combat.mjs", SCRIPTS), "utf8");
let modSrc = "";
try { modSrc = readFileSync(new URL(MODULE, SCRIPTS), "utf8"); } catch { /* red until the module exists */ }

const MOVED = [
  "auraSaveDeps", "registerTriggerRuneWiring", "executeFreeTriggerAbility", "executeOwnEventReaction", "ownEventDepsOverride",
  "setOwnEventDeps", "ownEventDeps", "UNLEASH_PSYCHE_CORE", "handlePersistentBleedForBloodletting", "emitOwnSpellCast",
  "castSpellEntry", "finishDamageBy", "spellInterceptDeps", "applyRedirectedSpell", "detonateBlast", "applyErosionAuraTurnStart",
  "costScaledDeps", "rollSharedDamageAndSaves", "executePointAreaSave", "executeConstrictLike", "executeLastActionFollowUp",
  "executeLastActionDispel", "runDispellingStrikeRider", "rollAndApplyStrikeAtVariantMarked", "applyBasicSaveDamage",
  "castChainSpellAndApplySaves", "castHealSpellAndApplyMarked", "castBuffSpellAndApply", "castDualHealAndApplyMarked",
  "castDualAreaAndApplyMarked", "castTargetCountSpellAndApplyMarked", "applyNpcEventHistory", "applyNpcNearbyCreature",
  "DIABOLIC_IMPALEMENT_CORE", "BATTLE_FORM_SPELL_CORE", "WALL_OF_FIRE_CORE", "FALSE_FOE_CORE", "SPELL_DEGREE_CORE",
  "applyAuraBasicDamage", "sustainDepsFor",
];
/** The moved names the core exported before the move: each is re-exported from it. */
const EXPORTED = [
  "registerTriggerRuneWiring", "executeOwnEventReaction", "setOwnEventDeps", "handlePersistentBleedForBloodletting",
  "applyErosionAuraTurnStart", "executePointAreaSave", "runDispellingStrikeRider", "applyBasicSaveDamage",
  "castChainSpellAndApplySaves", "WALL_OF_FIRE_CORE", "SPELL_DEGREE_CORE",
];
/** The moved names the core still uses: imported back into it. */
// #2728 PR 7: names the moved PR 7 code was the core's only user of are no longer imported back into the core (the new module imports them from here).
// #2728 PR 8: names that only the PR 8 code used are no longer imported back into the core (the new module imports them from here): runDispellingStrikeRider, rollSharedDamageAndSaves.
// #2728 PR 9: names that only the PR 9 code used are no longer imported back into the core (the new module imports them from here): applyRedirectedSpell, applyAuraBasicDamage.
// #2728 PR 10: names that only the PR 10 code used are no longer imported back into the core (the new module imports them from here): DIABOLIC_IMPALEMENT_CORE, costScaledDeps, FALSE_FOE_CORE, executeConstrictLike, executeLastActionFollowUp, executeLastActionDispel, applyNpcEventHistory, applyNpcNearbyCreature.
// #2728 PR 11: names that only the PR 11 code used are no longer imported back into the core (the new module imports them from here): applyBasicSaveDamage, finishDamageBy, WALL_OF_FIRE_CORE.
// #2728 PR 12: names that only the PR 12 code used are no longer imported back into the core (the new module imports them from here): castSpellEntry, castChainSpellAndApplySaves, castBuffSpellAndApply, BATTLE_FORM_SPELL_CORE.
const IMPORT_BACK = [
  "ownEventDeps", "sustainDepsFor", "UNLEASH_PSYCHE_CORE",
];
/** Module-level bindings that moved with ALL their readers and writers (one instance each). */
const LETS = ["ownEventDepsOverride"];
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

describe("combat-spell-executors.mjs: where the moved code lives (#2728 PR 5)", () => {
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

describe("combat-spell-executors.mjs: the core's surface is unchanged (#2728 PR 5)", () => {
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
    const mod = await import("../scripts/combat-spell-executors.mjs");
    for (const n of EXPORTED) {
      expect(mod[n], n).toBeDefined(); // functions and frozen host consts alike (PR 5 exports the *_CORE tables)
      expect(core[n], n).toBe(mod[n]);
    }
  });
});

describe("combat-spell-executors.mjs: a leaf of the combat graph with no load-time effects (#2728 PR 5)", () => {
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
    // The one Hooks.on is the body of registerTriggerRuneWiring (module.mjs calls it at ready), never a load-time call.
    const uses = [...modSrc.matchAll(/\bHooks\s*\.\s*(on|once|callAll|call)\s*\(/g)].map((m) => m.index);
    const fnStart = modSrc.indexOf("export function registerTriggerRuneWiring()");
    const fnEnd = modSrc.indexOf("\n}\n", fnStart);
    expect(fnStart).toBeGreaterThan(0);
    expect(uses.filter((i) => i < fnStart || i > fnEnd)).toEqual([]);
    expect(statements(modSrc)).toEqual([]);
  });
});
