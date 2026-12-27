// #2543: every existing site that plays a Strike / attack-spell / spell-save / heal sound from module code must run
// its rolling under withModuleRoll, so the chat message it creates carries the marker and the human-combat-sound
// hook does not play it a second time. A NEW sound site that is not wrapped fails here, naming file and function.
//
// Convention: the top-level function that holds the sound call is named `<name>Marked`, and the same file holds a
// hoisted wrapper `function <name>(...args) { return withModuleRoll(() => <name>Marked(...args)); }` that keeps the
// public name and signature. The behavioural half proves each exported wrapper runs its body with the marker on.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { isModuleRolling } from "../scripts/module-roll-marker.mjs";

const SCRIPTS = new URL("../scripts/", import.meta.url);
const SOUND_CALLS = ["playStrikeSound", "playSpellSaveSound", "playAttackSpellSound", "playHealSound"];
// The explicit, sized list of wrapped functions (file -> function names). A site added or removed must change this list.
const EXPECTED = {
  // #2728 PR 10: castAttackSpellAndApplyRoll (wrapper and ...Marked body) and the three wrappers of the PR 9 bodies (applySaveSpellOutcome, castAreaSpellAndApplySaves, executeSpellstrikeSupport) moved here; dungeon-combat.mjs holds no wrapper any more
  "combat-self-and-casts.mjs": ["castAttackSpellAndApplyRoll"],
  // #2728 PR 9: the three `...Marked` bodies moved here (applySaveSpellOutcome, castAreaSpellAndApplySaves, executeSpellstrikeSupport); their wrappers stay in dungeon-combat.mjs, and this module holds the wrappers of the three PR 8 bodies in combat-strike-executors.mjs
  "combat-npc-abilities.mjs": ["applySaveSpellOutcome", "castAreaSpellAndApplySaves", "executeSpellstrikeSupport"],
  // #2728 PR 8: the three `...Marked` bodies moved here (rollAndApplyStrike, castTierScalingAreaSpellAndApplySaves, castAutoHitAreaSpellAndApplyDamage); their wrappers stay in dungeon-combat.mjs
  "combat-strike-executors.mjs": ["rollAndApplyStrike", "castTierScalingAreaSpellAndApplySaves", "castAutoHitAreaSpellAndApplyDamage"],
  // #2728 PR 5: the `...Marked` bodies moved here; their hoisted wrappers stayed in dungeon-combat.mjs until #2728 PR 6 moved them to combat-strike-reactions.mjs
  "combat-spell-executors.mjs": ["rollAndApplyStrikeAtVariant", "castHealSpellAndApply", "castDualHealAndApply", "castDualAreaAndApply", "castTargetCountSpellAndApply"],
  "combat-primitives.mjs": ["applyNpcSelfHeal"],
  "combat-leaves-4.mjs": ["applyNpcAllyEffect"],
  "combat-leaves.mjs": ["executeSustainingSteel"],
};
const EXPECTED_SITES = 17;
const EXPECTED_FUNCTIONS = 15;

/** Every call (not import, not comment) of a sound function in scripts/, with its enclosing top-level declaration. */
function soundSites() {
  const sites = [];
  for (const file of readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs") && f !== "dungeon-sound.mjs")) {
    const lines = readFileSync(new URL(file, SCRIPTS), "utf8").split("\n");
    let decl = null;
    let inImport = false;
    lines.forEach((line, i) => {
      const top = line.match(/^(?:export )?(?:async )?function\s+([A-Za-z0-9_$]+)/) ?? line.match(/^(?:export )?(?:const|let|var|class)\s+([A-Za-z0-9_$]+)/);
      if (top) decl = { name: top[1], isFunction: /function/.test(line) };
      else if (/^(?:export |import )/.test(line)) decl = null;
      if (/^import\b/.test(line)) inImport = !/from\s+["']/.test(line);
      else if (inImport) inImport = !/from\s+["']/.test(line);
      const code = line.replace(/\/\/.*$/, "");
      if (/^\s*(\*|\/\*)/.test(line) || /^import\b/.test(line) || inImport) return;
      for (const fn of SOUND_CALLS) {
        if (new RegExp(`(?<![A-Za-z0-9_$.])${fn}\\s*\\(`).test(code)) sites.push({ file, line: i + 1, call: fn, decl });
      }
    });
  }
  return sites;
}

describe("module-roll marker covers every sound site (#2543)", () => {
  const sites = soundSites();

  it("each sound call sits in a top-level function named <name>Marked with a hoisted withModuleRoll wrapper", () => {
    const problems = [];
    for (const s of sites) {
      const where = `${s.file}:${s.line} ${s.call}`;
      if (!s.decl?.isFunction) { problems.push(`${where}: not inside a top-level function (${s.decl?.name ?? "?"})`); continue; }
      const m = s.decl.name.match(/^(.+)Marked$/);
      if (!m) { problems.push(`${where}: in ${s.decl.name}(), which is not wrapped by withModuleRoll`); continue; }
      const src = readFileSync(new URL(s.file, SCRIPTS), "utf8") + "\n" + readFileSync(new URL("dungeon-combat.mjs", SCRIPTS), "utf8") + "\n" + readFileSync(new URL("combat-strike-reactions.mjs", SCRIPTS), "utf8") + "\n" + readFileSync(new URL("combat-npc-abilities.mjs", SCRIPTS), "utf8") + "\n" + readFileSync(new URL("combat-self-and-casts.mjs", SCRIPTS), "utf8"); // #2728 PR 10: + combat-self-and-casts.mjs (the PR 9 bodies' wrappers moved there); PR 9: + combat-npc-abilities.mjs, which holds the wrappers of the PR 8 bodies; // #2728 PR 5: the wrapper may sit in the core while the body moved; PR 6: or in combat-strike-reactions.mjs
      const wrapper = new RegExp(`function ${m[1]}\\(\\.\\.\\.args\\)\\s*\\{\\s*return withModuleRoll\\(\\(\\) => ${m[1]}Marked\\(\\.\\.\\.args\\)\\);?\\s*\\}`);
      if (!wrapper.test(src)) problems.push(`${where}: ${s.decl.name}() has no \`function ${m[1]}(...args) { return withModuleRoll(...) }\` wrapper`);
    }
    expect(problems).toEqual([]);
  });

  it("the wrapped functions are exactly the explicit list (a new or removed sound site changes the list on purpose)", () => {
    const found = {};
    for (const s of sites) {
      const name = s.decl?.name?.replace(/Marked$/, "");
      (found[s.file] ??= new Set()).add(name);
    }
    const norm = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [...v].sort()]).sort(([a], [b]) => a.localeCompare(b)));
    expect(norm(found)).toEqual(norm(Object.fromEntries(Object.entries(EXPECTED).map(([k, v]) => [k, new Set(v)]))));
    expect(Object.values(EXPECTED).flat().length).toBe(EXPECTED_FUNCTIONS);
    expect(sites.length).toBe(EXPECTED_SITES);
  });

  it("every file with a wrapper imports withModuleRoll from module-roll-marker.mjs exactly once", () => {
    for (const file of Object.keys(EXPECTED).filter((f) => f !== "combat-spell-executors.mjs" && f !== "combat-strike-executors.mjs" && f !== "combat-npc-abilities.mjs")) { // #2728 PR 10: so for combat-npc-abilities.mjs (its wrappers sit in combat-self-and-casts.mjs); // #2728 PR 8: so for combat-strike-executors.mjs; PR 5: its wrappers (and the import) stay in dungeon-combat.mjs
      const src = readFileSync(new URL(file, SCRIPTS), "utf8");
      const imports = src.match(/import\s*\{[^}]*\bwithModuleRoll\b[^}]*\}\s*from\s*"\.\/module-roll-marker\.mjs"/g) ?? [];
      expect(imports.length, file).toBe(1);
    }
  });
  it("combat-self-and-casts.mjs holds the four hoisted wrappers whose bodies play sounds there or in combat-npc-abilities.mjs (#2728 PR 10)", () => {
    const src = readFileSync(new URL("combat-self-and-casts.mjs", SCRIPTS), "utf8");
    for (const n of ["castAttackSpellAndApplyRoll", "applySaveSpellOutcome", "castAreaSpellAndApplySaves", "executeSpellstrikeSupport"]) expect(src, n).toMatch(new RegExp(`function ${n}\\(\\.\\.\\.args\\)\\s*\\{\\s*return withModuleRoll\\(\\(\\) => ${n}Marked\\(\\.\\.\\.args\\)\\);?\\s*\\}`));
  });
  it("combat-strike-reactions.mjs, which holds the five moved wrappers (#2728 PR 6), imports withModuleRoll exactly once", () => {
    const src = readFileSync(new URL("combat-strike-reactions.mjs", SCRIPTS), "utf8");
    expect(src.match(/import\s*\{[^}]*\bwithModuleRoll\b[^}]*\}\s*from\s*"\.\/module-roll-marker\.mjs"/g)?.length).toBe(1);
    for (const n of EXPECTED["combat-spell-executors.mjs"]) expect(src, n).toMatch(new RegExp(`function ${n}\\(\\.\\.\\.args\\) \\{ return withModuleRoll\\(\\(\\) => ${n}Marked\\(\\.\\.\\.args\\)\\); \\}`));
  });
});

describe("each exported wrapper runs its body with the marker on (#2543)", () => {
  // A Proxy argument records isModuleRolling() at the first property read; the wrapped body reads its arguments
  // before its first await, so the read happens inside the synchronous part of withModuleRoll.
  const probe = (seen) =>
    new Proxy(function () {}, {
      get: (_t, prop) => {
        if (prop === Symbol.toPrimitive || prop === "then") return undefined;
        seen.push(isModuleRolling());
        return undefined;
      },
      apply: () => { seen.push(isModuleRolling()); },
    });
  const CASES = [
    ["dungeon-combat.mjs", ["rollAndApplyStrike", "applySaveSpellOutcome", "castAreaSpellAndApplySaves", "castTierScalingAreaSpellAndApplySaves", "castAttackSpellAndApplyRoll", "castDualAreaAndApply", "castTargetCountSpellAndApply", "castAutoHitAreaSpellAndApplyDamage", "executeSpellstrikeSupport"]],
    ["combat-primitives.mjs", ["applyNpcSelfHeal"]],
    ["combat-leaves-4.mjs", ["applyNpcAllyEffect"]],
    ["combat-leaves.mjs", ["executeSustainingSteel"]],
  ];
  for (const [file, names] of CASES) {
    for (const name of names) {
      it(`${file} ${name}`, async () => {
        const mod = await import(`../scripts/${file}`);
        expect(typeof mod[name], `${name} exported`).toBe("function");
        const seen = [];
        try {
          await mod[name](probe(seen), probe(seen), probe(seen), probe(seen), probe(seen), probe(seen));
        } catch {
          /* the probe arguments are not real documents: only the marker state at the first read matters */
        }
        expect(seen.length, `${name} read an argument`).toBeGreaterThan(0);
        expect(seen[0]).toBe(true);
        expect(isModuleRolling()).toBe(false); // restored afterwards
      });
    }
  }
});
