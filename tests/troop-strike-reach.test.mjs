// #4435: the reach tests a Strike is validated by (strikeInReach, inStrikeReach) measure from the nearest segment on each end, in step with the candidates that offered it.
import { describe, it, expect, beforeEach } from "vitest";
import { strikeInReach, inStrikeReach, strikeReachingTokens } from "../scripts/combat-leaves-2.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

const claw = { slug: "claw", label: "Claw", item: { slug: "claw", isRanged: false, system: {} }, variants: [{}], traits: [] };
const wall = (gx, gyLo, gyHi) => ({ move: 20, door: 0, ds: 0, c: [gx * G, gyLo * G, gx * G, gyHi * G] });
beforeEach(() => stubGlobals());

describe("strikeInReach", () => {
  it("a troop whose LATER segment is adjacent is in reach (distance 1), the primary alone is not", () => {
    const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
    const ogre = plainCombatant("ogre", 7, 0);
    const r = strikeInReach(ant.combatant, ogre, claw, G, 5);
    expect(r.inReach).toBe(true);
    expect(r.distance).toBe(1);
  });
  it("a troop TARGET whose later segment is adjacent is in reach", () => {
    const ant = troopCombatant("ant", [[9, 0], [1, 0]], { disposition: 1 });
    expect(strikeInReach(plainCombatant("g", 0, 0), ant.combatant, claw, G, 5).inReach).toBe(true);
  });
  it("a non-troop pair is unchanged: adjacent in, two apart out", () => {
    expect(strikeInReach(plainCombatant("a", 0, 0), plainCombatant("b", 1, 0), claw, G, 5).inReach).toBe(true);
    expect(strikeInReach(plainCombatant("a", 0, 0), plainCombatant("b", 2, 0), claw, G, 5).inReach).toBe(false);
  });
});

describe("inStrikeReach", () => {
  it("reach AND line of sight from the SAME segment: a later segment in reach with a clear line", () => {
    const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
    const ogre = plainCombatant("ogre", 7, 0);
    const combat = makeCombat([ant.combatant, ogre], [...ant.tokens, ogre.token]);
    expect(inStrikeReach(combat, ant.combatant, ogre, 1, G)).toBe(true);
  });
  it("the near segment is walled off and the clear segment is out of reach: NOT in reach (no pair has both)", () => {
    const ant = troopCombatant("ant", [[0, 0], [5, 0]]);
    const ogre = plainCombatant("ogre", 7, 0);
    const combat = makeCombat([ant.combatant, ogre], [...ant.tokens, ogre.token], { walls: [wall(7, 0, 2)] });
    expect(inStrikeReach(combat, ant.combatant, ogre, 1, G)).toBe(false);
  });
  it("a non-troop is unchanged", () => {
    const a = plainCombatant("a", 0, 0);
    const b = plainCombatant("b", 1, 0);
    const c = plainCombatant("c", 3, 0);
    const combat = makeCombat([a, b, c], [a.token, b.token, c.token]);
    expect(inStrikeReach(combat, a, b, 1, G)).toBe(true);
    expect(inStrikeReach(combat, a, c, 1, G)).toBe(false);
    expect(inStrikeReach(combat, a, { token: null }, 1, G)).toBe(false);
  });
});

describe("strikeReachingTokens", () => {
  it("keeps only the segments that reach the target with a clear line; a wall drops the near one", () => {
    const ant = troopCombatant("ant", [[0, 0], [5, 0], [5, 4]]);
    const ogre = plainCombatant("ogre", 7, 0);
    const combat = makeCombat([ant.combatant, ogre], [...ant.tokens, ogre.token]);
    expect(strikeReachingTokens(combat, claw, ant.tokens, ogre, G, 5).map((t) => t.id)).toEqual(["t-ant-1"]);
    const walled = makeCombat([ant.combatant, ogre], [...ant.tokens, ogre.token], { walls: [wall(7, 0, 2)] });
    expect(strikeReachingTokens(walled, claw, ant.tokens, ogre, G, 5)).toEqual([]);
  });
  it("a RANGED strike (range increment 30 ft) reaches from the later segment across a gap", () => {
    const ant = troopCombatant("ant", [[0, 0], [4, 0]]);
    const ogre = plainCombatant("ogre", 6, 0);
    const combat = makeCombat([ant.combatant, ogre], [...ant.tokens, ogre.token]);
    const bow = { ...claw, item: { slug: "bow", isRanged: true, system: { range: { increment: 30 } } } };
    expect(strikeReachingTokens(combat, bow, ant.tokens, ogre, G, 5).map((t) => t.id)).toEqual(["t-ant-0", "t-ant-1"]);
    const far = plainCombatant("far", 11, 0);
    expect(strikeReachingTokens(makeCombat([ant.combatant, far], [...ant.tokens, far.token]), bow, ant.tokens, far, G, 5).map((t) => t.id)).toEqual(["t-ant-1"]);
  });
  it("uses the strike's own reach: a reach-10 strike reaches from the second segment, a normal one does not", () => {
    const ant = troopCombatant("ant", [[0, 0], [4, 0]]);
    const ogre = plainCombatant("ogre", 7, 0);
    const combat = makeCombat([ant.combatant, ogre], [...ant.tokens, ogre.token]);
    const reach2 = { ...claw, traits: [{ name: "reach-10" }] };
    const short = strikeReachingTokens(combat, claw, ant.tokens, ogre, G, 5).map((t) => t.id);
    const long = strikeReachingTokens(combat, reach2, ant.tokens, ogre, G, 5).map((t) => t.id);
    expect(short).toEqual([]);
    expect(long).toEqual(["t-ant-1"]);
  });
});
