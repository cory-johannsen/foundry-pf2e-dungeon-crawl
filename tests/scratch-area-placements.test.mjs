// #4483: areaCentersOf / areaSpellPlacementsForCandidate (scratch-area-placements.mjs), the readers behind runCandidate's centerId for a cast area spell.
// Troop fixture as tests/troop-spell-centres.test.mjs (live shapes); the real areaSpellCenters and computeAreaPlacements.
import { describe, it, expect, beforeEach } from "vitest";
import { areaCentersOf, areaSpellPlacementsForCandidate } from "../scripts/scratch-area-placements.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

beforeEach(() => stubGlobals());
const spell = (over = {}) => ({ id: "s1", slug: "fireball", system: { range: { value: "60 feet" }, area: { type: "burst", value: 10 }, ...over } });

describe("areaCentersOf", () => {
  it("an emanation is centred on the caster", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const combat = makeCombat([caster], [caster.token]);
    expect(areaCentersOf(combat, caster, spell({ area: { type: "emanation", value: 10 } }), [], 5, G)).toEqual([{ centerType: "self", centerId: null, originToken: caster.token }]);
  });
  it("a burst is centred on each in-range foe (the production areaSpellCenters)", () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    const foe = plainCombatant("foe", 4, 0, { disposition: 1 });
    const combat = makeCombat([caster, foe], [caster.token, foe.token]);
    const centers = areaCentersOf(combat, caster, spell(), [foe], 5, G);
    expect(centers.map((c) => c.centerId)).toEqual(["foe"]);
  });
});

describe("areaSpellPlacementsForCandidate", () => {
  it("null when the caster has no such spell or entry", async () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    caster.actor.spellcasting = { contents: [{ id: "e1", spells: { contents: [] } }] };
    const combat = makeCombat([caster], [caster.token]);
    expect(await areaSpellPlacementsForCandidate(combat, caster, { type: "castArea", spellId: "s1", entryId: "e1" })).toBeNull();
    expect(await areaSpellPlacementsForCandidate(combat, caster, { type: "castArea", spellId: "s1", entryId: "other" })).toBeNull();
  });
  it("a castAreaTier whose cost matches no tier is null (a stale offer)", async () => {
    const caster = plainCombatant("caster", 0, 0, { disposition: -1 });
    caster.actor.spellcasting = { contents: [{ id: "e1", spells: { contents: [{ ...spell(), id: "s1" }] } }] };
    const combat = makeCombat([caster], [caster.token]);
    expect(await areaSpellPlacementsForCandidate(combat, caster, { type: "castAreaTier", spellId: "s1", entryId: "e1", cost: 9 })).toBeNull();
  });
});
