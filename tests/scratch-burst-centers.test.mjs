// #4483: the legal burst centres and patches per executor. Placement shape as computeAreaPlacements returns it:
// { centerType: "opponent", centerId, affected: [{id,name}], affectedAllies: [{id,name}] }; a troop's placement carries every caught segment as one entry per combatant (affectedSegmentsOf reads tokenId).
import { describe, it, expect } from "vitest";
import { createBurstCenterProvider } from "../scripts/scratch-burst-centers.mjs";
import { buildAreaSpellCandidates } from "../scripts/agent-candidates.mjs";

const combat = {
  combatants: { contents: [
    { id: "f1", name: "Foe One", isDefeated: false },
    { id: "f2", name: "Victim", isDefeated: false },
    { id: "f3", name: "Troop", isDefeated: false },
    { id: "f4", name: "Dead", isDefeated: true },
    { id: "k1", name: "Caster", isDefeated: false },
  ] },
};
const P1 = { centerType: "opponent", centerId: "f1", affected: [{ id: "f1", name: "Foe One" }], affectedAllies: [] };
const P2 = { centerType: "opponent", centerId: "f2", affected: [{ id: "f2", name: "Victim" }, { id: "f3", name: "Troop" }], affectedAllies: [{ id: "k1", name: "Caster" }] };
const P4 = { centerType: "opponent", centerId: "f4", affected: [{ id: "f4", name: "Dead" }], affectedAllies: [] };

const provider = (placements = [P1, P2, P4]) => createBurstCenterProvider({
  basicBurstPlacements: async () => placements,
  areaPlacements: async () => placements,
});

describe("basicBurst", () => {
  const pick = { family: "basicBurst", type: "npcSelf", targetId: "f1", centerType: "opponent", centerId: "f1", affectedIds: ["f1"] };
  it("lists one entry per living foe centre, with the executor's patch and the allies (the caster too) caught", async () => {
    const out = await provider().burstCenters(combat, {}, pick);
    expect(out.legal.map((l) => l.id)).toEqual(["f1", "f2"]); // the defeated foe is absent
    const f2 = out.legal.find((l) => l.id === "f2");
    expect(f2.name).toBe("Victim");
    expect(f2.patch).toEqual({ targetId: "f2", centerType: "opponent", centerId: "f2", affectedIds: ["f2", "f3"] });
    expect(f2.alliesCaught).toEqual([{ id: "k1", name: "Caster" }]);
    expect(f2.affectedIds).toEqual(["f2", "f3"]);
  });
  it("a placement that is not centred on a foe (a self centre) is never listed", async () => {
    const out = await provider([P1, { ...P1, centerType: "self", centerId: "k1" }]).burstCenters(combat, {}, pick);
    expect(out.legal.map((l) => l.id)).toEqual(["f1"]);
  });
  it("a cone (the reader returns null) has no centre to choose", async () => {
    const p = createBurstCenterProvider({ basicBurstPlacements: async () => null });
    expect(await p.burstCenters(combat, {}, pick)).toBeNull();
  });
  it("a foe the placements do not list (out of range) is absent", async () => {
    const out = await provider([P1]).burstCenters(combat, {}, pick);
    expect(out.legal.map((l) => l.id)).toEqual(["f1"]);
  });
  it("one entry per centre even when a troop's segments give several placements (the one catching the most wins)", async () => {
    const out = await provider([P1, { ...P1, affected: [{ id: "f1", name: "Foe One" }, { id: "f3", name: "Troop" }] }]).burstCenters(combat, {}, pick);
    expect(out.legal).toHaveLength(1);
    expect(out.legal[0].affectedIds).toEqual(["f1", "f3"]);
  });
});

describe("castArea / castAreaTier", () => {
  const spell = { id: "s1", slug: "fireball", label: "Fireball", cost: 2, save: "reflex", basic: true, entryId: "e1", damageTypes: [], placements: [P2] };
  const built = buildAreaSpellCandidates({ readyAreaSpells: [spell], actionsRemaining: 3 })[0];
  it("the patch for a centre equals what the production builder carries for that placement (they share areaPatchOf)", async () => {
    const out = await provider().burstCenters(combat, {}, built);
    const f2 = out.legal.find((l) => l.id === "f2");
    const wanted = { centerType: built.centerType, centerId: built.centerId, affectedIds: built.affectedIds, affectedAllyIds: built.affectedAllyIds };
    expect(f2.patch).toMatchObject(wanted);
    expect(f2.patch.centerTokenId).toBeUndefined(); // a stale token of the old centre never survives
    expect("centerTokenId" in f2.patch).toBe(true);
  });
  it("works for castAreaTier too", async () => {
    const out = await provider().burstCenters(combat, {}, { ...built, type: "castAreaTier" });
    expect(out.legal.map((l) => l.id)).toEqual(["f1", "f2"]);
  });
  it("an emanation (centerType self) has no centre to choose", async () => {
    expect(await provider().burstCenters(combat, {}, { ...built, centerType: "self" })).toBeNull();
  });
});

describe("the alternate burst of a 'choice of' npcAbility (#4521)", () => {
  const alt = { type: "npcAbility", itemId: "ab1", slug: "behold--alternate", shapeKey: "alternate", centerType: "opponent", centerId: "f1", affectedIds: ["f1"], targetId: null };
  const p2 = (placements = [P1, P2, P4]) => createBurstCenterProvider({ npcBurstPlacements: async () => placements });
  it("lists one entry per living foe centre with the area patch and the allies caught", async () => {
    const out = await p2().burstCenters(combat, {}, alt);
    expect(out.legal.map((l) => l.id)).toEqual(["f1", "f2"]);
    const f2 = out.legal.find((l) => l.id === "f2");
    expect(f2.patch).toMatchObject({ centerType: "opponent", centerId: "f2", affectedIds: ["f2", "f3"], affectedAllyIds: ["k1"] });
    expect(f2.patch.targetId).toBeUndefined(); // an area ability's candidate keeps its null target
    expect(f2.alliesCaught).toEqual([{ id: "k1", name: "Caster" }]);
  });
  it("an npcAbility with no shapeKey (a one-shape burst, or the primary entry) is not this provider's: null even when it names an opponent centre", async () => {
    const plain = { ...alt, shapeKey: undefined, slug: "behold" };
    expect(await p2().burstCenters(combat, {}, plain)).toBeNull();
  });
  it("the patch clears the old centre's token and #4242 placement note (keys present, undefined), so a spread over the candidate drops them", async () => {
    const out = await p2().burstCenters(combat, {}, alt);
    for (const l of out.legal) {
      expect("centerTokenId" in l.patch && l.patch.centerTokenId === undefined).toBe(true);
      expect("placementNote" in l.patch && l.patch.placementNote === undefined).toBe(true);
    }
    expect({ ...{ placementNote: { stale: 1 } }, ...out.legal[0].patch }.placementNote).toBeUndefined();
  });
  it("the primary (emanation) entry of the same item has no centre to choose; neither has a self-centred or reader-less alternate", async () => {
    expect(await p2().burstCenters(combat, {}, { ...alt, shapeKey: undefined, slug: "behold", centerType: "self" })).toBeNull();
    expect(await p2().burstCenters(combat, {}, { ...alt, centerType: "self" })).toBeNull();
    expect(await createBurstCenterProvider({}).burstCenters(combat, {}, alt)).toBeNull();
    expect(await createBurstCenterProvider({ npcBurstPlacements: async () => null }).burstCenters(combat, {}, alt)).toBeNull();
  });
});

describe("unsupported", () => {
  it("any other candidate returns null", async () => {
    for (const c of [{ type: "strike" }, { type: "endTurn" }, { family: "ongoing", type: "npcSelf" }, null, undefined]) {
      expect(await provider().burstCenters(combat, {}, c)).toBeNull();
    }
  });
  it("without readers a burst returns null", async () => {
    const p = createBurstCenterProvider({});
    expect(await p.burstCenters(combat, {}, { family: "basicBurst" })).toBeNull();
    expect(await p.burstCenters(combat, {}, { type: "castArea", centerType: "opponent" })).toBeNull();
  });
});
