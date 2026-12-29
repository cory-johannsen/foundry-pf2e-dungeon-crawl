import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { spellRangeSquares, isDebuffSpellInScope, npcMeleeReachFeet } from "../scripts/combat-primitives.mjs";
import { minimumTierRangeSquares } from "../scripts/combat-leaves.mjs";

// #4199: a touch-range debuff spell (Ghoulish Cravings) was never a castDebuff candidate: spellRangeSquares parsed only "N feet" and returned null, and the candidate builder drops a null.
// RAW (Player Core, spell range): a touch spell needs the caster to touch the target, so the target must be within the caster's reach (5 feet, more for a creature with longer reach).
// Live shape (pf2e 8.7.2 pack, and the live item): `system.range = { value: "touch" }`, a lower-case string in `value`.
const touchSpell = (extra = {}) => ({ slug: "ghoulish-cravings", name: "Ghoulish Cravings", system: { range: { value: "touch" }, time: { value: "2" }, target: { value: "1 creature" }, defense: { save: { basic: false, statistic: "will" } }, damage: {}, traits: { value: ["curse", "mental"] }, description: { value: "<p>@UUID[Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg]{Frightened}</p>" }, ...extra } });

describe("spellRangeSquares: touch", () => {
  it("a touch spell reaches the caster's reach when the caller gives it (5 ft = 1 square, a reach-10 creature = 2)", () => {
    expect(spellRangeSquares(touchSpell(), 5, { touchSquares: 1 })).toBe(1);
    expect(spellRangeSquares(touchSpell(), 5, { touchSquares: 2 })).toBe(2);
    expect(spellRangeSquares({ system: { range: { value: "Touch " } } }, 5, { touchSquares: 1 })).toBe(1);
  });
  it("without a touch reach from the caller a touch spell stays unparseable (null): the other candidate families are unchanged", () => {
    expect(spellRangeSquares(touchSpell(), 5)).toBeNull();
    expect(spellRangeSquares(touchSpell(), 5, {})).toBeNull();
    expect(spellRangeSquares(touchSpell(), 5, { touchSquares: 0 })).toBeNull();
  });
  it("a feet range ignores the touch reach, and an unparseable range stays null", () => {
    expect(spellRangeSquares({ system: { range: { value: "30 feet" } } }, 5, { touchSquares: 1 })).toBe(6);
    expect(spellRangeSquares({ system: { range: { value: "varies" } } }, 5, { touchSquares: 1 })).toBeNull();
    expect(spellRangeSquares({ system: {} }, 5, { touchSquares: 1 })).toBeNull();
  });
  it("Ghoulish Cravings (live shape) is a debuff spell in scope", () => {
    expect(isDebuffSpellInScope(touchSpell())).toBe(true);
  });
  it("the heal/minimum-tier readers are unchanged", () => {
    expect(minimumTierRangeSquares(touchSpell(), 5)).toBe(1);
  });
});

describe("the debuff candidate builder passes the caster's reach", () => {
  const src = readFileSync(new URL("../scripts/combat-agent-turn.mjs", import.meta.url), "utf8");
  const block = src.slice(src.indexOf(".filter(isDebuffSpellInScope)"), src.indexOf(".filter(isDebuffSpellInScope)") + 900);
  it("castDebuff's range read gets touchSquares from npcMeleeReachFeet of the acting actor", () => {
    expect(block).toMatch(/spellRangeSquares\(spell, gridDistanceFt, \{ touchSquares: npcMeleeReachFeet\(combatant\.actor\) \/ gridDistanceFt \}\)/);
  });
  it("the chain and buff builders do not (a touch chain or buff spell is still not offered)", () => {
    expect(src.match(/touchSquares/g)).toHaveLength(1);
  });
  it("npcMeleeReachFeet: 5 ft by default, the longest melee reach trait otherwise", () => {
    expect(npcMeleeReachFeet({ itemTypes: { melee: [] } })).toBe(5);
    expect(npcMeleeReachFeet({ itemTypes: { melee: [{ system: { traits: { value: ["reach-10"] } } }, { system: { traits: { value: ["agile"] } } }] } })).toBe(10);
  });
});
