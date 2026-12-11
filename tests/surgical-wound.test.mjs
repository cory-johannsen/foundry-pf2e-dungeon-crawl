import { describe, it, expect, vi } from "vitest";
import { hasOrgansAndMuscle, woundShouldRemain, woundEffects, removeHealedWounds, SURGICAL_WOUND_EXCLUDED_TRAITS } from "../scripts/surgical-wound.mjs";

const MID = "pf2e-dungeon-crawl";
const actorWith = (traits, extra = {}) => ({ system: { traits: { value: traits } }, ...extra });

describe("hasOrgansAndMuscle (#1763)", () => {
  for (const trait of ["undead", "construct", "ooze", "plant", "fungus", "elemental", "incorporeal"]) {
    it(`a ${trait} has no organs and muscle to wound`, () => {
      expect(SURGICAL_WOUND_EXCLUDED_TRAITS).toContain(trait);
      expect(hasOrgansAndMuscle(actorWith(["humanoid", trait]), SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(false);
    });
  }
  it("a living creature does", () => {
    expect(hasOrgansAndMuscle(actorWith(["humanoid", "human"]), SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(true);
    expect(hasOrgansAndMuscle(actorWith([]), SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(true);
  });
  it("reads the live traits Set and a non-living mode of being too", () => {
    expect(hasOrgansAndMuscle({ traits: new Set(["undead"]) }, SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(false);
    expect(hasOrgansAndMuscle({ ...actorWith(["humanoid"]), modeOfBeing: "object" }, SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(false);
    expect(hasOrgansAndMuscle({ ...actorWith(["humanoid"]), modeOfBeing: "living" }, SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(true);
  });
  it("no actor, no wound", () => {
    expect(hasOrgansAndMuscle(null, SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(false);
  });
});

describe("woundShouldRemain (#1763)", () => {
  it("stays below maximum Hit Points, closes at maximum", () => {
    expect(woundShouldRemain({ value: 19, max: 20 })).toBe(true);
    expect(woundShouldRemain({ value: 20, max: 20 })).toBe(false);
    expect(woundShouldRemain({ value: 25, max: 20 })).toBe(false);
  });
  it("missing HP data keeps the wound", () => {
    expect(woundShouldRemain(undefined)).toBe(true);
    expect(woundShouldRemain({ value: 5 })).toBe(true);
  });
});

describe("removeHealedWounds (#1763)", () => {
  const wound = (id) => ({ id, flags: { [MID]: { surgicalWound: { sourceId: "x" } } } });
  const other = { id: "o", flags: {} };
  const actor = (hp, items) => ({ system: { attributes: { hp } }, items, deleteEmbeddedDocuments: vi.fn(async () => []) });

  it("finds only wound-flagged effects", () => {
    expect(woundEffects(actor({ value: 1, max: 2 }, [wound("w"), other])).map((e) => e.id)).toEqual(["w"]);
  });
  it("deletes the wound at maximum HP", async () => {
    const a = actor({ value: 20, max: 20 }, [wound("w"), other]);
    expect(await removeHealedWounds(a)).toBe(1);
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["w"]);
  });
  it("keeps it just under maximum", async () => {
    const a = actor({ value: 19, max: 20 }, [wound("w")]);
    expect(await removeHealedWounds(a)).toBe(0);
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
