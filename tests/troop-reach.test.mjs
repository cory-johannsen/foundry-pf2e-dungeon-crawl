// #4435: a troop's reach, range and line of sight are measured from the nearest segment on each end. Real Giant Ant Army pack data through the troop fixture;
// both live token shapes (`combatant.tokens` holding every segment, #2530, and holding ONE entry with the others only through `actor.otherSegments`, #3047).
import { describe, it, expect, vi } from "vitest";
import { segmentTokensOf, nearestSquares, anySegmentSees, segmentsInReach } from "../scripts/troop-reach.mjs";
import { chebyshevSquares } from "../scripts/combat-leaves.mjs";
import { troopCombatant, plainCombatant, G } from "./helpers/troop-fixture.mjs";

const cheb = (a, b) => chebyshevSquares(a, b, G);
/** The live #3047 shape: `combatant.tokens` holds ONE entry; the other segments are reachable through `actor.otherSegments` (their own tokens by `actor.token`). */
function oneEntryShape(ant) {
  ant.actors.forEach((a, i) => { a.token = ant.tokens[i]; });
  Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]], configurable: true });
  return ant;
}

describe("segmentTokensOf", () => {
  it("a non-troop: its one token", () => {
    const pc = plainCombatant("pc", 0, 0);
    expect(segmentTokensOf(pc)).toEqual([pc.token]);
  });
  it("a troop with every segment on combatant.tokens: each segment once, the own token first", () => {
    const ant = troopCombatant("ant", [[6, 0], [6, 4], [10, 0]]);
    expect(segmentTokensOf(ant.combatant).map((t) => t.id)).toEqual(["t-ant-0", "t-ant-1", "t-ant-2"]);
  });
  it("a troop whose combatant.tokens holds ONE entry: the others through actor.otherSegments", () => {
    const ant = oneEntryShape(troopCombatant("ant", [[6, 0], [6, 4], [10, 0]]));
    expect(segmentTokensOf(ant.combatant).map((t) => t.id).sort()).toEqual(["t-ant-0", "t-ant-1", "t-ant-2"]);
  });
  it("a combatant with no token: an empty list, never a throw", () => {
    expect(segmentTokensOf({ actor: null })).toEqual([]);
    expect(segmentTokensOf(null)).toEqual([]);
  });
});

describe("nearestSquares", () => {
  it("a non-troop pair: exactly chebyshevSquares of the two tokens", () => {
    const a = plainCombatant("a", 0, 0);
    const b = plainCombatant("b", 4, 2);
    expect(nearestSquares(a, b, G, cheb)).toBe(cheb(a.token, b.token));
  });
  it("a troop attacker whose LATER segment is adjacent: 1, not the primary's distance", () => {
    const ant = troopCombatant("ant", [[0, 0], [5, 0]]); // primary at 0..1, later at 5..6
    const ogre = plainCombatant("ogre", 7, 0);
    expect(cheb(ant.combatant.token, ogre.token)).toBeGreaterThan(1);
    expect(nearestSquares(ant.combatant, ogre, G, cheb)).toBe(1);
  });
  it("the same with the one-entry live shape", () => {
    const ant = oneEntryShape(troopCombatant("ant", [[0, 0], [5, 0]]));
    expect(nearestSquares(ant.combatant, plainCombatant("ogre", 7, 0), G, cheb)).toBe(1);
  });
  it("a troop TARGET whose later segment is the near one", () => {
    const ant = troopCombatant("ant", [[9, 0], [1, 0]], { disposition: 1 });
    const goblin = plainCombatant("g", 0, 0);
    expect(nearestSquares(goblin, ant.combatant, G, cheb)).toBe(1);
  });
  it("troop on both ends: the nearest pair", () => {
    const a = troopCombatant("a", [[0, 0], [6, 0]]);
    const b = troopCombatant("b", [[20, 0], [8, 0]]);
    expect(nearestSquares(a.combatant, b.combatant, G, cheb)).toBe(1);
  });
  it("a combatant with no token: Infinity (nothing is in reach)", () => {
    expect(nearestSquares({ actor: null }, plainCombatant("b", 1, 1), G, cheb)).toBe(Infinity);
  });
});

describe("nearestSquares with seesFrom (one consistent answer with anySegmentSees)", () => {
  it("prefers the nearest pair that SEES: a near segment behind a wall does not hide a seeing segment", () => {
    const ant = troopCombatant("ant", [[0, 0], [4, 0]]);
    const ogre = plainCombatant("ogre", 2, 0); // adjacent to seg0 (distance 1) and 2 from seg1 (4-3=... distance 2)
    const plain = nearestSquares(ant.combatant, ogre, G, cheb);
    const seeing = nearestSquares(ant.combatant, ogre, G, cheb, (a) => a.id === "t-ant-1");
    expect(plain).toBe(1);
    expect(seeing).toBe(cheb(ant.tokens[1], ogre.token));
    expect(seeing).toBeGreaterThan(plain);
  });
  it("no pair sees: the plain minimum", () => {
    const ant = troopCombatant("ant", [[0, 0], [4, 0]]);
    const ogre = plainCombatant("ogre", 2, 0);
    expect(nearestSquares(ant.combatant, ogre, G, cheb, () => false)).toBe(nearestSquares(ant.combatant, ogre, G, cheb));
  });
});

describe("anySegmentSees", () => {
  it("true when any pair sees; the seesFrom test is asked with segment TOKENS", () => {
    const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
    const ogre = plainCombatant("ogre", 7, 0);
    const sees = vi.fn((from) => from.id === "t-ant-1");
    expect(anySegmentSees(ant.combatant, ogre, sees)).toBe(true);
    expect(sees.mock.calls.every(([from, to]) => from.id && to.id)).toBe(true);
  });
  it("false when no pair sees", () => {
    const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
    expect(anySegmentSees(ant.combatant, plainCombatant("o", 7, 0), () => false)).toBe(false);
  });
  it("a non-troop pair asks exactly once", () => {
    const sees = vi.fn(() => true);
    anySegmentSees(plainCombatant("a", 0, 0), plainCombatant("b", 1, 0), sees);
    expect(sees).toHaveBeenCalledTimes(1);
  });
});

describe("segmentsInReach", () => {
  const ant = () => troopCombatant("ant", [[0, 0], [5, 0], [5, 4]]);
  it("only the segments within `squares` of some target segment AND seeing it", () => {
    const a = ant();
    const ogre = plainCombatant("ogre", 7, 0);
    const seg = segmentsInReach(a.combatant, ogre, { squares: 1, gridSize: G, measure: cheb, seesFrom: () => true });
    expect(seg.map((t) => t.id)).toEqual(["t-ant-1"]);
  });
  it("a segment in reach without line of sight is left out", () => {
    const a = ant();
    const ogre = plainCombatant("ogre", 7, 0);
    expect(segmentsInReach(a.combatant, ogre, { squares: 1, gridSize: G, measure: cheb, seesFrom: () => false })).toEqual([]);
  });
  it("a non-troop: its own token when in reach, else none", () => {
    const pc = plainCombatant("pc", 0, 0);
    const near = plainCombatant("n", 1, 0);
    const far = plainCombatant("f", 5, 0);
    expect(segmentsInReach(pc, near, { squares: 1, gridSize: G, measure: cheb, seesFrom: () => true })).toEqual([pc.token]);
    expect(segmentsInReach(pc, far, { squares: 1, gridSize: G, measure: cheb, seesFrom: () => true })).toEqual([]);
  });
  it("the boundary: exactly `squares` away is in reach; a hair more is not (epsilon given by the caller)", () => {
    const pc = plainCombatant("pc", 0, 0);
    const two = plainCombatant("t", 2, 0); // distance 2 squares
    const o = { squares: 2, gridSize: G, measure: cheb, seesFrom: () => true };
    expect(segmentsInReach(pc, two, o)).toEqual([pc.token]);
    expect(segmentsInReach(pc, two, { ...o, squares: 1.9 })).toEqual([]);
    expect(segmentsInReach(pc, two, { ...o, squares: 1.9, epsilon: 0.2 })).toEqual([pc.token]);
  });
});
