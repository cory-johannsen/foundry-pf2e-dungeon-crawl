// #2163, #2388: dungeon-combat.mjs gets call-through lines only for Chaotic Spell; the rules live in chaotic-spell.mjs. This pins
// exactly which lines the file carries, so a later edit that grows it (or moves logic into it) fails here. Source scan only.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8");
const lines = SRC.split("\n");
const withText = (re) => lines.map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => re.test(l));

describe("dungeon-combat.mjs carries only the Chaotic Spell call-through lines", () => {
  it("every line of the feature carries the #2163 marker or is one of the named edits (14 lines in all)", () => {
    const marked = withText(/#2163/);
    // 1 import, 3 ready-list `damageTypes`, 1 effect branch, 1 CORE doc line, 3 damage-seam lines
    expect(marked).toHaveLength(9);
    expect(withText(/^import \{ shapeDamageRoll, applyChaoticEffect, rollChaoticD6, createChaoticSpeedEffect, applyChaoticPersistent \} from "\.\/chaotic-spell\.mjs"/)).toHaveLength(1);
    expect(withText(/damageTypes: spellDamageTypes\(spell\), \/\/ #2163/)).toHaveLength(3);
    expect(withText(/if \(cast\.chaotic\) await applyChaoticEffect\(/)).toHaveLength(1);
    expect(withText(/damageRoll = await shapeDamageRoll\(damageRoll, \{ castOptions, combatant, target, spell, core: CHAOTIC_CORE \}\); \/\/ #2163/)).toHaveLength(3);
    // the other edited lines: the one CORE constant, the three `let damageRoll` declarations and the import list symbol
    expect(withText(/^export const CHAOTIC_CORE = /)).toHaveLength(1);
    expect(withText(/^\s*let damageRoll = await spell\.rollDamage\?\.\(\{$/)).toHaveLength(3);
    expect(withText(/^import \{ applyModificationToCast, .*spellDamageTypes.* \} from "\.\/spellshape-state\.mjs";/)).toHaveLength(1);
  });
  it("none of the rules are defined in the file", () => {
    for (const name of ["rowFor", "retypeRoll", "retypeInstances", "effectPlan", "chaoticLine", "hpTotal"]) expect(SRC).not.toMatch(new RegExp(`function ${name}\\b`));
    expect(SRC).not.toMatch(/chaotic-spell"/);
  });
});
