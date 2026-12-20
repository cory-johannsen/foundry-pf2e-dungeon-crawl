import { describe, it, expect } from "vitest";
import { combatSideStatus, combatantOpponents } from "../scripts/combat-leaves.mjs";

// #2664: live shape: combatant.getFlag(scope,key), token.disposition (-1 hostile, 1 friendly), isDefeated boolean.
const MODULE = "pf2e-dungeon-crawl";
const mk = (id, disposition, { defeated = false, hazard = false } = {}) => ({
  id, isDefeated: defeated, token: { disposition },
  getFlag: (s, k) => (s === MODULE && k === "hazardCombatant" && hazard ? true : undefined),
  flags: hazard ? { [MODULE]: { hazardCombatant: true } } : {},
});

describe("a hazard combatant is not a side or a target", () => {
  it("the fight ends with the hazard alive and hostile-disposition", () => {
    const combat = { combatants: [mk("pc", 1), mk("orc", -1, { defeated: true }), mk("trap", -1, { hazard: true })] };
    expect(combatSideStatus(combat).hostilesDefeated).toBe(true);
  });
  it("a hazard alone on the hostile side does not make a hostile side", () => {
    const combat = { combatants: [mk("pc", 1), mk("trap", -1, { hazard: true })] };
    expect(combatSideStatus(combat).hostilesDefeated).toBe(false);
  });
  it("never among a creature's opponents, from either side", () => {
    const combat = { combatants: [mk("pc", 1), mk("orc", -1), mk("trap", -1, { hazard: true })] };
    expect(combatantOpponents(combat, combat.combatants[0]).map((c) => c.id)).toEqual(["orc"]);
    expect(combatantOpponents(combat, combat.combatants[1]).map((c) => c.id)).toEqual(["pc"]);
  });
});
