import { describe, it, expect } from "vitest";
import { linePlacements } from "../scripts/npc-ongoing-execute.mjs";
import { affectedSegmentsOf } from "../scripts/troop-area-fanout.mjs";
import { buildBreathWeaponCandidates } from "../scripts/agent-candidates.mjs";
import { troopCombatant, plainCombatant, G } from "./helpers/troop-fixture.mjs";

// #4393 (live: Chimera Dragon Breath, a LINE breath, vs a 2-segment troop gave ONE save, no affectedSegments): a line placement tests every troop SEGMENT token and records which segments it caught
// (the cone placements do the same, #4391), so the candidate fans the save out per segment (Troop Defenses, NPC Core p. 231).
const source = () => plainCombatant("src", 0, 5, { disposition: -1 });
describe("linePlacements against a troop (#4393)", () => {
  it("a segment on the line is caught, the segment off the line is not; the entry names the caught segment tokens", () => {
    const t = troopCombatant("tr", [[4, 5], [4, 9]], { size: 1 });
    const out = linePlacements(source(), [t.combatant], [], 60, G, 5);
    expect(out).toHaveLength(1);
    expect(out[0].affected.map((a) => a.id)).toEqual(["tr"]);
    expect(out[0].affected[0].segmentTokenIds).toEqual([t.tokens[0].id]);
    expect(affectedSegmentsOf(out[0].affected)).toEqual({ affectedSegments: { tr: [t.tokens[0].id] } });
  });
  it("both segments on the line: both named", () => {
    const t = troopCombatant("tr", [[4, 5], [7, 5]], { size: 1 });
    const out = linePlacements(source(), [t.combatant], [], 60, G, 5);
    expect(out[0].affected[0].segmentTokenIds).toEqual([t.tokens[0].id, t.tokens[1].id]);
  });
  it("only the combatant's own token is on the line? the troop is caught through ANY segment (the combatant's own token is off the line)", () => {
    const t = troopCombatant("tr", [[4, 9], [4, 5]], { size: 1 }); // own token (index 0) is off the line
    const aim = plainCombatant("aim", 6, 5);
    const out = linePlacements(source(), [aim, t.combatant], [], 60, G, 5);
    const aimed = out.find((p) => p.centerId === "aim");
    expect(aimed.affected.map((a) => a.id).sort()).toEqual(["aim", "tr"]);
    expect(aimed.affected.find((a) => a.id === "tr").segmentTokenIds).toEqual([t.tokens[1].id]);
  });
  it("a non-troop entry stays the bare { id, name }", () => {
    const foe = plainCombatant("foe", 4, 5);
    const out = linePlacements(source(), [foe], [], 60, G, 5);
    expect(out[0].affected).toEqual([{ id: "foe", name: "foe" }]);
  });
  it("end to end: the line breath candidate built from the placement carries affectedSegments (the live Chimera Dragon Breath had none)", () => {
    const t = troopCombatant("tr", [[4, 5], [7, 5]], { size: 1 });
    const placements = linePlacements(source(), [t.combatant], [], 60, G, 5);
    const breath = { itemId: "b", slug: "dragon-breath", label: "Dragon Breath", cost: 2, save: "reflex", dc: 26, damageFormula: "9d6", damageType: "fire", rechargeFormula: null, areaType: "line", placements };
    const [cand] = buildBreathWeaponCandidates({ readyBreathWeapons: [breath], actionsRemaining: 3 });
    expect(cand.areaType).toBe("line");
    expect(cand.affectedSegments).toEqual({ tr: [t.tokens[0].id, t.tokens[1].id] });
  });
});
