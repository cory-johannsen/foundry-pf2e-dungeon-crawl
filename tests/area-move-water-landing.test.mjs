import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolveForcedMoveHazards, fallPhrase } from "../scripts/area-move.mjs";
import { landingKindsAtCell, softLandingReduction } from "../scripts/carry-landing.mjs";

// #4243: a creature forced off a drop-off into water takes the 20 ft water landing reduction (Player Core "Falling"; a forced move is never a dive), added to Cat Fall's.
const water = (testPoint = () => true) => ({ behaviors: { contents: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water" } }] }, testPoint });
const target = { id: "t", name: "Tom", token: { elevation: 0 }, actor: {} };
const steps = [{ gx: 1, gy: 1 }, { gx: 2, gy: 1 }];
const base = (over = {}) => ({
  dropOffs: () => [{ gx: 2, gy: 1, feet: 30 }],
  isHazardousCell: () => false, untriggeredTrapsAt: () => [], isPartyActor: () => false,
  applyFall: vi.fn(async () => {}),
  ...over,
});
beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

describe("resolveForcedMoveHazards with a landingReduction dep (#4243)", () => {
  it.each([["Set (live)", () => softLandingReduction(new Set(["water"]))], ["Array", () => softLandingReduction(["water"])]])("30 ft into water, no Cat Fall (%s): 10 ft effective, 5 damage", async (_n, red) => {
    const deps = base({ landingReduction: vi.fn(red) });
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.landingReduction).toHaveBeenCalledWith(target, { gx: 2, gy: 1 }, 30);
    expect(deps.applyFall).toHaveBeenCalledWith(target, expect.objectContaining({ damage: 5, formula: "5" }), { feet: 30, cell: { gx: 2, gy: 1 } });
    expect(notes).toEqual(["Tom falls 30 ft, treated as 10 ft by the water landing: 5 bludgeoning damage and lands Prone."]);
  });
  it("15 ft into water: no damage, no applyFall, the note says 0 ft", async () => {
    const deps = base({ dropOffs: () => [{ gx: 2, gy: 1, feet: 15 }], landingReduction: () => 20 });
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.applyFall).not.toHaveBeenCalled();
    expect(notes).toEqual(["Tom falls 15 ft, treated as 0 ft by the water landing: no damage."]);
  });
  it("adds to Cat Fall's reduction and names both sources", async () => {
    const deps = base({ fallReduction: () => ({ reduction: 5, landsOnFeet: false }), landingReduction: () => 20 });
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.applyFall).not.toHaveBeenCalled();
    expect(notes).toEqual(["Tom falls 30 ft, treated as 5 ft by Cat Fall and the water landing: no damage."]);
    const deps2 = base({ dropOffs: () => [{ gx: 2, gy: 1, feet: 60 }], fallReduction: () => ({ reduction: 10, landsOnFeet: false }), landingReduction: () => 20 });
    const n2 = await resolveForcedMoveHazards({}, target, steps, deps2);
    expect(n2).toEqual(["Tom falls 60 ft, treated as 30 ft by Cat Fall and the water landing: 15 bludgeoning damage and lands Prone."]);
  });
  it("Cat Fall alone keeps the existing text exactly; no reduction at all is the plain fall", async () => {
    const cat = base({ fallReduction: () => ({ reduction: 10, landsOnFeet: false }), landingReduction: () => 0 });
    expect(await resolveForcedMoveHazards({}, target, steps, cat)).toEqual(["Tom falls 30 ft, treated as 20 ft by Cat Fall: 10 bludgeoning damage and lands Prone."]);
    const none = base({ landingReduction: () => 0 });
    expect(await resolveForcedMoveHazards({}, target, steps, none)).toEqual(["Tom falls 30 ft: 15 bludgeoning damage and lands Prone."]);
  });
  it("never below 0: the total reduction past the fall is no damage, not a negative", async () => {
    const deps = base({ dropOffs: () => [{ gx: 2, gy: 1, feet: 10 }], fallReduction: () => ({ reduction: 50, landsOnFeet: false }), landingReduction: () => 20 });
    await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.applyFall).not.toHaveBeenCalled();
  });
  it("landsOnFeet still takes no damage and keeps its text", async () => {
    const deps = base({ fallReduction: () => ({ reduction: 0, landsOnFeet: true }), landingReduction: () => 20 });
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.applyFall).not.toHaveBeenCalled();
    expect(notes[0]).toMatch(/^Tom falls 30 ft but lands on its feet \(Cat Fall\)/);
  });
  it("a throwing or non-numeric landingReduction is a normal fall and the move is not undone", async () => {
    for (const landingReduction of [() => { throw new Error("x"); }, () => NaN, () => "20", () => null, () => -5]) {
      const deps = base({ landingReduction });
      const notes = await resolveForcedMoveHazards({}, target, steps, deps);
      expect(notes).toEqual(["Tom falls 30 ft: 15 bludgeoning damage and lands Prone."]);
    }
  });
  it("without the dep nothing changes (existing callers)", async () => {
    expect(await resolveForcedMoveHazards({}, target, steps, base())).toEqual(["Tom falls 30 ft: 15 bludgeoning damage and lands Prone."]);
  });
});

describe("fallPhrase sources (#4243)", () => {
  it("defaults to Cat Fall when sources is absent, and joins named sources", () => {
    expect(fallPhrase(30, { reduction: 10, landsOnFeet: false })).toBe("falls 30 ft, treated as 20 ft by Cat Fall");
    expect(fallPhrase(30, { reduction: 20, landsOnFeet: false, sources: ["the water landing"] })).toBe("falls 30 ft, treated as 10 ft by the water landing");
    expect(fallPhrase(30, { reduction: 25, landsOnFeet: false, sources: ["Cat Fall", "the water landing"] })).toBe("falls 30 ft, treated as 5 ft by Cat Fall and the water landing");
  });
});

describe("landingKindsAtCell (#4243)", () => {
  it("reads water at the centre of the cell, at the given elevation", () => {
    const testPoint = vi.fn(() => true);
    expect(landingKindsAtCell({ grid: { size: 100 }, regions: { contents: [water(testPoint)] } }, { gx: 3, gy: 2 }, 15)).toEqual(new Set(["water"]));
    expect(testPoint).toHaveBeenCalledWith({ x: 350, y: 250, elevation: 15 });
  });
  it("is an empty Set for no water, no scene, or a broken scene", () => {
    expect(landingKindsAtCell({ grid: { size: 100 }, regions: [water(() => false)] }, { gx: 0, gy: 0 }, 0).size).toBe(0);
    expect(landingKindsAtCell(null, { gx: 0, gy: 0 }, 0).size).toBe(0);
    expect(landingKindsAtCell({ grid: { size: 100 }, regions: [{ get behaviors() { throw new Error("x"); } }] }, { gx: 0, gy: 0 }, 0).size).toBe(0);
    expect(landingKindsAtCell({ grid: { size: 100 }, regions: [water()] }, null, 0).size).toBe(0);
  });
});

describe("the wiring in forcedMoveHazardDeps (#4243)", () => {
  it("supplies landingReduction from softLandingReduction over the landing cell at the lowered elevation (source pin)", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(new URL("../scripts/combat-base-reactions.mjs", import.meta.url), "utf8");
    expect(text).toMatch(/landingReduction: \(target, cell, feet\) => softLandingReduction\(landingKindsAtCell\(combat\?\.scene, cell, Math\.max\(0, \(Number\(target\?\.token\?\.elevation\) \|\| 0\) - feet\)\)\)/);
    expect(text).toMatch(/import \{[^}]*landingKindsAtCell[^}]*softLandingReduction[^}]*\} from "\.\/carry-landing\.mjs"|import \{[^}]*softLandingReduction[^}]*landingKindsAtCell[^}]*\} from "\.\/carry-landing\.mjs"/);
  });
});
