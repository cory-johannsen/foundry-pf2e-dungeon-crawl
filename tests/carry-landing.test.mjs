// tests/carry-landing.test.mjs
import { describe, it, expect, vi } from "vitest";
import {
  WATER_SOFT_LANDING_FEET,
  softLandingReduction,
  landingKinds,
  landingOccupant,
  landingDamage,
  landOnCreature,
} from "../scripts/carry-landing.mjs";
import { fallDamage } from "../scripts/area-move.mjs";

// #2220. pf2e GM screen, Falling: "If you fall into water or a soft substance, calculate damage as though the
// fall were 20 feet shorter" and "Falling on a Creature": Reflex DC 15; critical success no damage, success one
// quarter of the falling damage you took, failure half, critical failure the same amount.

const water = (testPoint = () => true) => ({ behaviors: { contents: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water" } }] }, testPoint });

describe("softLandingReduction", () => {
  it("is 20 ft over water, for a Set (live shape) or an Array", () => {
    expect(WATER_SOFT_LANDING_FEET).toBe(20);
    expect(softLandingReduction(new Set(["water"]))).toBe(20);
    expect(softLandingReduction(["rubble", "water"])).toBe(20);
  });
  it("is 0 for anything else, including unreadable input", () => {
    for (const k of [new Set(["lava"]), new Set(), [], null, undefined, "water"]) expect(softLandingReduction(k)).toBe(0);
  });
  it("feeds the real fall seam: 15 ft is no fall, 30 ft is treated as 10 ft", () => {
    expect(fallDamage(15, { reduction: softLandingReduction(new Set(["water"])) }).damage).toBe(0);
    expect(fallDamage(30, { reduction: softLandingReduction(new Set(["water"])) })).toMatchObject({ damage: 5, prone: true });
  });
});

describe("landingKinds (terrain under the captive's token centre)", () => {
  const token = { x: 300, y: 200, width: 1, height: 1 };
  it("reads the Set of kinds at the centre of the token's footprint, at the given elevation", () => {
    const testPoint = vi.fn(() => true);
    const kinds = landingKinds({ grid: { size: 100 }, regions: { contents: [water(testPoint)] } }, token, 0);
    expect(kinds).toEqual(new Set(["water"]));
    expect(testPoint).toHaveBeenCalledWith({ x: 350, y: 250, elevation: 0 });
  });
  it("uses the centre of a 2x2 footprint", () => {
    const testPoint = vi.fn(() => true);
    landingKinds({ grid: { size: 100 }, regions: [water(testPoint)] }, { x: 300, y: 200, width: 2, height: 2 }, 0);
    expect(testPoint).toHaveBeenCalledWith({ x: 400, y: 300, elevation: 0 });
  });
  it("is empty for no Region at the point, no Regions, or an unreadable scene", () => {
    expect(landingKinds({ grid: { size: 100 }, regions: [water(() => false)] }, token, 0).size).toBe(0);
    expect(landingKinds({ grid: { size: 100 }, regions: [] }, token, 0).size).toBe(0);
    expect(landingKinds(null, token, 0).size).toBe(0);
    expect(landingKinds({ grid: { size: 100 }, regions: [{ get behaviors() { throw new Error("x"); } }] }, token, 0).size).toBe(0);
  });
});

function who(id, { x = 300, y = 200, elevation = 0, defeated = false, width = 1, height = 1 } = {}) {
  return { id, name: id, isDefeated: defeated, token: { id: `t-${id}`, x, y, width, height, elevation } };
}
class FakeCollection extends Map { constructor(items) { super(items.map((i) => [i.id, i])); } [Symbol.iterator]() { return this.values(); } }

describe("landingOccupant", () => {
  const faller = who("faller");
  const carrier = who("carrier");
  const pick = (others, opts = {}) => landingOccupant({ combatants: new FakeCollection([faller, carrier, ...others]), scene: { grid: { size: 100 } } }, faller, "carrier", 0, opts);
  it("finds a living creature whose footprint overlaps the faller's, at the same elevation", () => {
    const g = who("g");
    expect(pick([g])).toBe(g);
  });
  it("overlaps a larger occupant's footprint", () => {
    const big = who("big", { x: 200, y: 100, width: 2, height: 2 });
    expect(pick([big])).toBe(big);
  });
  it("ignores another square, an elevation more than 5 ft away, the defeated, the carrier and the faller", () => {
    expect(pick([who("far", { x: 500 })])).toBeNull();
    expect(pick([who("up", { elevation: 10 })])).toBeNull();
    expect(pick([who("down", { elevation: -10 })])).toBeNull();
    expect(pick([who("dead", { defeated: true })])).toBeNull();
    expect(pick([])).toBeNull(); // the carrier shares the faller's cell here and is skipped
  });
  it("takes an occupant 5 ft above or below", () => {
    const near = who("near", { elevation: 5 });
    expect(pick([near])).toBe(near);
  });
  it("is null for a token-less combatant and an unreadable combat", () => {
    expect(pick([{ id: "x", isDefeated: false, token: null }])).toBeNull();
    expect(landingOccupant(null, faller, "carrier", 0)).toBeNull();
    expect(landingOccupant({ combatants: [faller], scene: null }, faller, "carrier", 0)).toBeNull();
  });
});

describe("landingDamage (pf2e Falling on a Creature)", () => {
  it.each([
    ["criticalSuccess", 15, 0],
    ["success", 15, 3],
    ["failure", 15, 7],
    ["criticalFailure", 15, 15],
    ["success", 5, 1],
    ["failure", 5, 2],
    ["criticalFailure", 0, 0],
    ["bogus", 15, null],
    [null, 15, null],
  ])("%s on %s fall damage -> %s", (outcome, damage, expected) => {
    expect(landingDamage(outcome, damage)).toBe(expected);
  });
});

describe("landOnCreature", () => {
  const fall = fallDamage(30);
  const occ = { id: "occ", name: "occ" };
  const faller = { id: "f", name: "f" };
  it("rolls Reflex DC 15 and applies the by-degree bludgeoning damage with no Prone", async () => {
    const rollSave = vi.fn(async () => "failure");
    const applyDamage = vi.fn(async () => {});
    await landOnCreature({}, faller, occ, fall, { rollSave, applyDamage });
    expect(rollSave).toHaveBeenCalledWith({}, faller, occ, "reflex", 15);
    expect(applyDamage).toHaveBeenCalledWith({}, occ, { formula: "7", damage: 7, damageType: "bludgeoning", prone: false });
  });
  it("applies nothing on a critical success", async () => {
    const applyDamage = vi.fn();
    await landOnCreature({}, faller, occ, fall, { rollSave: async () => "criticalSuccess", applyDamage });
    expect(applyDamage).not.toHaveBeenCalled();
  });
  it("throws on a missing save result so the caller leaves a GM note", async () => {
    await expect(landOnCreature({}, faller, occ, fall, { rollSave: async () => null, applyDamage: vi.fn() })).rejects.toThrow(/save/);
  });
  it("does nothing for a fall that did no damage", async () => {
    const rollSave = vi.fn();
    await landOnCreature({}, faller, occ, fallDamage(15, { reduction: 20 }), { rollSave, applyDamage: vi.fn() });
    expect(rollSave).not.toHaveBeenCalled();
  });
});
