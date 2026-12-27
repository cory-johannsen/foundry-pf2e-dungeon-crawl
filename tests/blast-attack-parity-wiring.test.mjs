// #3011: source pins for the wiring (dungeon-combat.mjs is frozen, #2388: one core line, one call-site argument, one guard line).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { readScriptText } from "./helpers/combat-source.mjs";

const read = (f) => readScriptText(new URL(`../${f}`, import.meta.url), "utf8");

describe("#3011 wiring", () => {
  const dc = read("scripts/dungeon-combat.mjs");
  it("BLAST_PARITY_CORE hands the five combat functions to the leaf, and the blast call passes it as `parity`", () => {
    expect(dc).toMatch(/const BLAST_PARITY_CORE = Object\.freeze\(\{ lightFlatCheckMisses, withCoverBonus, preAttackAssist, applyOtherTriggeredReactions, resolveShieldBlockForHit \}\);/);
    expect(dc).toMatch(/executeElementalBlast\(combat, combatant, candidate, \{ defeat: applyDefeatIfReducedToZero, finish: finishDamageBy, parity: BLAST_PARITY_CORE \}\)/);
    expect(dc).not.toMatch(/applyAllyAssistReactions[^\n]*BLAST_PARITY_CORE|BLAST_PARITY_CORE[^\n]*applyAllyAssistReactions/); // Instant Return / Redirecting Shot: not applicable
  });
  it("applyOtherTriggeredReactions accepts a blast's message (the collector filters rows by onImpulseAttack)", () => {
    expect(dc).toMatch(/if \(!isStrikeOrImpulseAttackMessage\(attackMessage\)\) return outcome;/);
    const l3 = read("scripts/combat-leaves-3.mjs");
    expect(l3).toMatch(/action === "strike" \|\| action === "elemental-blast"/);
    expect(read("scripts/combat-leaves-3.mjs")).toMatch(/if \(isImpulse && def\.onImpulseAttack !== true\) continue;/);
  });
  it("the blast's damage seam passes shieldBlockRequest when blocked", () => {
    expect(read("scripts/elemental-blast.mjs")).toMatch(/\.\.\.\(shieldBlocked \? \{ shieldBlockRequest: true \} : \{\}\)/);
  });
  it("the leaf imports no combat module (#2388)", () => {
    expect([...read("scripts/blast-attack-parity.mjs").matchAll(/^import .*from "(.*)"/gm)].map((m) => m[1])).toEqual(["./blast-reactions.mjs"]);
  });
});
