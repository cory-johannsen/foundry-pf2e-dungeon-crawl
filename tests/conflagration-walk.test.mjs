/**
 * #2168: Walk Through the Conflagration -- the pure rules (scripts/conflagration-walk.mjs): the reviewed-text pin, the whorl dice,
 * persistent-fire detection on live-shaped actors, and the destination search. The feat text is the real pf2e 8.7.2 pack item.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  CONFLAGRATION_SLUG, CONFLAGRATION_HASH, WHORL_FEET, RANGE_FEET,
  isReviewedConflagration, whorlDice, whorlFormula, hasPersistentFire, feetBetween, pickDestination, conflagrationNote,
} from "../scripts/conflagration-walk.mjs";

const data = checkPf2eDataDir();
const realFeat = () => JSON.parse(readFileSync(`${data.packsDir}/feats/class/kineticist/level-14/walk-through-the-conflagration.json`, "utf8"));

describe.skipIf(!data.ok)("the reviewed text pin", () => {
  it("accepts the real 8.7.2 description and nothing else", () => {
    const text = realFeat().system.description.value;
    expect(CONFLAGRATION_SLUG).toBe("walk-through-the-conflagration");
    expect(CONFLAGRATION_HASH).toBe("1f535871cc4696");
    expect(isReviewedConflagration(text)).toBe(true);
    for (const drifted of [text.replace("120 feet", "60 feet"), text.replace("+3", "+2"), text + "x", "", null, undefined, 5]) expect(isReviewedConflagration(drifted)).toBe(false);
  });
  it("the pack item is the 2-action level-14 impulse the module reads the cost from", () => {
    const doc = realFeat();
    expect(doc.system.actions.value).toBe(2);
    expect(doc.system.level.value).toBe(14);
    expect(doc.system.traits.value).toContain("teleportation");
    expect(WHORL_FEET).toBe(5);
    expect(RANGE_FEET).toBe(120);
  });
});

describe("whorl dice: (floor((level - 14) / 3) + 4)d6", () => {
  it("is 4d6 at 14 to 16, 5d6 at 17 to 19 and 6d6 at 20", () => {
    expect([14, 15, 16, 17, 19, 20].map(whorlDice)).toEqual([4, 4, 4, 5, 5, 6]);
    expect(whorlFormula(14)).toBe("4d6");
    expect(whorlFormula(17)).toBe("5d6");
    expect(whorlFormula(20)).toBe("6d6");
  });
  it("an unreadable level falls back to the base 4d6", () => {
    expect(whorlDice(undefined)).toBe(4);
    expect(whorlDice(NaN)).toBe(4);
  });
});

describe("hasPersistentFire", () => {
  const cond = (damageType, slug = "persistent-damage") => ({ slug, system: { persistent: { damageType } } });
  it("is true for a persistent-damage condition item of the fire type, in the plain (Array) and live (itemTypes + Set-like conditions) shape", () => {
    expect(hasPersistentFire({ itemTypes: { condition: [cond("fire")] } })).toBe(true);
    expect(hasPersistentFire({ conditions: [cond("fire")] })).toBe(true);
    const live = { conditions: { [Symbol.iterator]: () => new Set([cond("acid"), cond("fire")]).values() } };
    expect(hasPersistentFire(live)).toBe(true);
  });
  it("is false for persistent acid, a non-persistent condition, no conditions or an unreadable actor", () => {
    expect(hasPersistentFire({ itemTypes: { condition: [cond("acid")] } })).toBe(false);
    expect(hasPersistentFire({ itemTypes: { condition: [cond("fire", "frightened")] } })).toBe(false);
    expect(hasPersistentFire({ itemTypes: { condition: [] }, conditions: [] })).toBe(false);
    expect(hasPersistentFire(null)).toBe(false);
    expect(hasPersistentFire({})).toBe(false);
    expect(hasPersistentFire({ conditions: 5 })).toBe(false);
  });
});

describe("feetBetween: the PF2e 5-10-5 diagonal count", () => {
  it("counts a diagonal pair as 5 then 10", () => {
    expect(feetBetween({ gx: 0, gy: 0 }, { gx: 3, gy: 0 }, 5)).toBe(15);
    expect(feetBetween({ gx: 0, gy: 0 }, { gx: 2, gy: 2 }, 5)).toBe(15);
    expect(feetBetween({ gx: 0, gy: 0 }, { gx: 24, gy: 0 }, 5)).toBe(120);
    expect(feetBetween({ gx: 0, gy: 0 }, { gx: 24, gy: 24 }, 5)).toBe(180);
  });
});

describe("pickDestination", () => {
  const all = { free: ({ gx, gy }) => gx >= 0 && gy >= 0, visible: () => true }; // the scene starts at the origin
  const base = { start: { gx: 0, gy: 0 }, footprint: { gw: 1, gh: 1 }, gridDistanceFt: 5, rangeFeet: 120, flameCells: [], burningCells: [], ...all };
  it("is the nearest free, visible cell adjacent to a lit flame (ties: lowest row, then column)", () => {
    // flame at (5,3): the nearest neighbours are (4,2),(4,3),(4,4) at the same distance 4; the lowest row then column is (4,2).
    expect(pickDestination({ ...base, flameCells: [{ gx: 5, gy: 3 }] })).toEqual({ gx: 4, gy: 2 });
  });
  it("never stands on the flame itself (nor on the cell it already holds)", () => {
    expect(pickDestination({ ...base, start: { gx: 5, gy: 3 }, flameCells: [{ gx: 5, gy: 3 }] })).toEqual({ gx: 4, gy: 2 });
  });
  it("uses a creature taking persistent fire damage as an anchor too", () => {
    expect(pickDestination({ ...base, burningCells: [{ gx: 0, gy: 6 }] })).toEqual({ gx: 0, gy: 5 });
  });
  it("is null with no anchor, or when every neighbour is occupied, unseen or out of range", () => {
    expect(pickDestination(base)).toBeNull();
    const flame = [{ gx: 5, gy: 3 }];
    expect(pickDestination({ ...base, flameCells: flame, free: () => false })).toBeNull();
    expect(pickDestination({ ...base, flameCells: flame, visible: () => false })).toBeNull();
    expect(pickDestination({ ...base, flameCells: [{ gx: 30, gy: 0 }] })).toBeNull(); // 150 ft away, neighbours at 145 ft
  });
  it("accepts a cell exactly 120 ft away and rejects 125 ft", () => {
    expect(pickDestination({ ...base, flameCells: [{ gx: 25, gy: 0 }] })).toEqual({ gx: 24, gy: 0 });
    expect(pickDestination({ ...base, flameCells: [{ gx: 26, gy: 0 }] })).toBeNull(); // neighbours 25 squares = 125 ft
  });
  it("skips an occupied or unseen neighbour for the next nearest", () => {
    const flame = [{ gx: 5, gy: 3 }];
    expect(pickDestination({ ...base, flameCells: flame, free: ({ gx, gy }) => !(gx === 4 && gy === 2) })).toEqual({ gx: 4, gy: 3 });
    expect(pickDestination({ ...base, flameCells: flame, visible: ({ gx }) => gx !== 4 })).toEqual({ gx: 5, gy: 2 });
  });
  it("is footprint-aware: a 2x2 mover is adjacent through its ring and its footprint never covers the flame", () => {
    const pick = pickDestination({ ...base, footprint: { gw: 2, gh: 2 }, flameCells: [{ gx: 6, gy: 6 }] });
    expect(pick).toEqual({ gx: 4, gy: 4 }); // covers (4..5, 4..5); the flame at (6,6) is on its diagonal ring
    const asked = [];
    pickDestination({ ...base, footprint: { gw: 2, gh: 2 }, flameCells: [{ gx: 6, gy: 6 }], free: (cell) => { asked.push(cell); return true; } });
    expect(asked.every((c) => !(c.gx <= 6 && c.gx + 1 >= 6 && c.gy <= 6 && c.gy + 1 >= 6))).toBe(true);
  });
  it("ties on distance break on the lowest row, then the lowest column", () => {
    expect(pickDestination({ ...base, flameCells: [{ gx: 0, gy: 0 }] })).toEqual({ gx: 1, gy: 0 }); // (1,0), (0,1) and (1,1) are 5 ft away: row 0 wins
  });
  it("never stands on any flame square when several are adjacent (the other flame is skipped)", () => {
    expect(pickDestination({ ...base, flameCells: [{ gx: 0, gy: 0 }, { gx: 1, gy: 0 }] })).toEqual({ gx: 0, gy: 1 });
  });
  it("rejects a far diagonal: 24 squares each way is 180 ft by the 5-10-5 count", () => {
    expect(pickDestination({ ...base, flameCells: [{ gx: 24, gy: 24 }] })).toBeNull();
    expect(pickDestination({ ...base, flameCells: [{ gx: 13, gy: 13 }] })).toEqual({ gx: 12, gy: 12 }); // 90 ft
  });
  it("never offers the current cell", () => {
    expect(pickDestination({ ...base, start: { gx: 4, gy: 3 }, flameCells: [{ gx: 5, gy: 3 }] })).not.toEqual({ gx: 4, gy: 3 });
  });
  it("conflagrationNote says another creature makes the action fail", () => {
    expect(conflagrationNote()).toMatch(/another creature/i);
  });
});
