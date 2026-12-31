import { describe, it, expect, beforeEach, vi } from "vitest";
import { computeConePlacements } from "../scripts/combat-leaves.mjs";
import { buildBreathWeaponCandidates } from "../scripts/agent-candidates.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4422 (live, 0.134.767): a smoke breath caught a troop, but the smoke Region was aimed at an extra Ogre standing far away (out of the breath's range, in a direction whose cone also
// reaches the troop). Both placements caught the same one creature; the tie went to whichever foe was listed first, and the Region follows the placement's aim creature. A tie is now
// broken toward a placement whose own aim creature is inside its area.
beforeEach(() => {
  stubGlobals();
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.game.settings = { get: () => 0 };
  // both templates (the cone aimed at the far ogre, the cone aimed at the troop) contain the troop's squares (3 to 5 squares out) and not the ogre (9 out)
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx) => dx >= 150 && dx <= 550 } }) } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
const breath = (placements) => ({ itemId: "b", slug: "breath", label: "Breath", cost: 2, save: "reflex", dc: 26, damageFormula: "9d6", damageType: "fire", rechargeFormula: null, placements });

describe("a breath's aim on a tie (#4422)", () => {
  it("real cone geometry: a far foe whose cone clips the troop does not win the tie against the cone aimed at the troop", async () => {
    const src = plainCombatant("src", 0, 0, { disposition: -1 });
    const ogre = plainCombatant("ogre", 9, 9, { disposition: 1 }); // 9 squares out: beyond the 30-foot cone, listed FIRST
    const t = troopCombatant("tr", [[4, 2], [4, 3]], { size: 1, disposition: 1 });
    const combat = makeCombat([src, ogre, t.combatant], t.tokens);
    combat.scene.createEmbeddedDocuments = vi.fn(async (_t, rows) => rows.map((_r, i) => ({ id: `tpl${i}` })));
    combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
    combat.getFlag = () => undefined;
    const placements = await computeConePlacements(combat, src.token, [ogre, t.combatant], 30);
    const aimedOgre = placements.find((p) => p.centerId === "ogre");
    expect(aimedOgre.affected.map((a) => a.id)).toEqual(["tr"]); // the premise: the ogre's own cone catches only the troop
    const [cand] = buildBreathWeaponCandidates({ readyBreathWeapons: [breath(placements)], actionsRemaining: 3 });
    expect(cand.centerId).toBe("tr");
  });
  it("a placement whose aim is inside its area still wins a tie by order when both are (the first stays)", () => {
    const hit = (id) => ({ id, name: id });
    const placements = [
      { centerType: "opponent", centerId: "a", affected: [hit("a")], affectedAllies: [] },
      { centerType: "opponent", centerId: "b", affected: [hit("b")], affectedAllies: [] },
    ];
    expect(buildBreathWeaponCandidates({ readyBreathWeapons: [breath(placements)], actionsRemaining: 3 })[0].centerId).toBe("a");
  });
  it("more foes caught still beats the aim rule", () => {
    const hit = (id) => ({ id, name: id });
    const placements = [
      { centerType: "opponent", centerId: "far", affected: [hit("a"), hit("b")], affectedAllies: [] }, // aimed at a creature outside its own area, but catches two
      { centerType: "opponent", centerId: "a", affected: [hit("a")], affectedAllies: [] },
    ];
    expect(buildBreathWeaponCandidates({ readyBreathWeapons: [breath(placements)], actionsRemaining: 3 })[0].centerId).toBe("far");
  });
});
