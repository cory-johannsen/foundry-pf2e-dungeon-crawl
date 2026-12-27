// #2163, #2388: dungeon-combat.mjs gets call-through lines only for Chaotic Spell; the rules live in chaotic-spell.mjs. This pins
// exactly which lines the file carries, so a later edit that grows it (or moves logic into it) fails here. Source scan only.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const SRC = readCombatSource();
const lines = SRC.split("\n");
const withText = (re) => lines.map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => re.test(l));

describe("dungeon-combat.mjs carries only the Chaotic Spell call-through lines", () => {
  it("every line of the feature carries the #2163 marker or is one of the named edits (13 lines in all)", () => {
    const marked = withText(/#2163/);
    // 3 imports (#2728 PR 4: the import splits across the core and combat-ability-reactions.mjs; #2728 PR 8: applyChaoticEffect's import moves with its caller to combat-strike-executors.mjs), 3 ready-list `damageTypes`, 1 effect branch, 1 CORE doc line, 3 damage-seam lines
    expect(marked).toHaveLength(11); // #2728 PR 8: 10 -> 11, the one import line became two
    expect(withText(/^import \{ shapeDamageRoll \} from "\.\/chaotic-spell\.mjs"/)).toHaveLength(1); // #2728 PR 8: was `{ shapeDamageRoll, applyChaoticEffect }`
    expect(withText(/^import \{ applyChaoticEffect \} from "\.\/chaotic-spell\.mjs"/)).toHaveLength(1); // #2728 PR 8: moved with its caller
    expect(withText(/^import \{[^}]*\} from "\.\/chaotic-spell\.mjs"/)).toHaveLength(3); // any spelling: three imports in all (core, ability reactions, strike executors)
    expect(withText(/^import \{ rollChaoticD6, createChaoticSpeedEffect, applyChaoticPersistent \} from "\.\/chaotic-spell\.mjs"/)).toHaveLength(1);
    expect(withText(/damageTypes: spellDamageTypes\(spell\), \/\/ #2163/)).toHaveLength(3);
    expect(withText(/if \(cast\.chaotic\) await applyChaoticEffect\(/)).toHaveLength(1);
    expect(withText(/damageRoll = await shapeDamageRoll\(damageRoll, \{ castOptions, combatant, target, spell, core: CHAOTIC_CORE \}\); \/\/ #2163/)).toHaveLength(3);
    // the other edited lines: the one CORE constant, and the three `let damageRoll` declarations (`spellDamageTypes` is the existing combat-primitives helper)
    expect(withText(/^export const CHAOTIC_CORE = /)).toHaveLength(1);
    expect(withText(/^\s*let damageRoll = await spell\.rollDamage\?\.\(\{$/)).toHaveLength(3);
  });
  it("none of the rules are defined in the file", () => {
    for (const name of ["rowFor", "retypeRoll", "retypeInstances", "effectPlan", "chaoticLine", "hpTotal"]) expect(SRC).not.toMatch(new RegExp(`function ${name}\\b`));
    expect(SRC).not.toMatch(/chaotic-spell"/);
  });
});
