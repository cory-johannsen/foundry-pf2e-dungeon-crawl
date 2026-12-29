import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { creaturesInEmanation, creaturesInShapeAt, measuresOf, areaDistanceSquares } from "../scripts/combat-leaves-2.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #4190: the two area finders record, per caught view, which segment measured, the distance, the reach and the rule that applied, on a
// non-enumerable `measures` Map of the returned array. The array itself (contents, order, length) is what #2530 returned. Fixtures are the
// live troop shape (the combatant's own token repeated in `tokens`, one segment actor per segment) and plain tokens.
beforeEach(() => { stubGlobals(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

const params = (feet = 10) => ({ area: { distanceFeet: feet }, subjectFilter: null });
const center = (gx, gy) => ({ x: gx * G, y: gy * G, width: 1, height: 1 });

describe("creaturesInEmanation records its measurements", () => {
  it("a troop user: each caught view names the nearest measuring segment, its distance, the reach and the any-part rule", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const pc = plainCombatant("pc", 7, 0);
    const combat = makeCombat([ant.combatant, pc], [...ant.tokens, pc.token]);
    const out = creaturesInEmanation(combat, ant.combatant, params(10));
    expect(out).toEqual([pc]);
    const m = measuresOf(out).get(out[0]);
    expect(m).toEqual({ fromLabel: "segment 3 of 3 of Giant Ant Army", toLabel: "pc", feet: 10, reachFeet: 10, rule: "any-part", los: true });
  });
  it("a troop target segment caught by its far edge reports the fully-within rule and its own label", () => {
    const me = plainCombatant("me", 0, 0);
    const ant = troopCombatant("ant", [[2, 0], [12, 0]]);
    const combat = makeCombat([me, ant.combatant], [me.token, ...ant.tokens]);
    const out = creaturesInEmanation(combat, me, params(20));
    expect(out).toHaveLength(1);
    const m = measuresOf(out).get(out[0]);
    expect(m).toMatchObject({ fromLabel: "me", toLabel: "segment 1 of 2", rule: "fully-within", reachFeet: 20, feet: 15, los: true });
  });
  it("a segment half inside is not caught and records nothing", () => {
    const me = plainCombatant("me", 0, 0);
    const ant = troopCombatant("ant", [[4, 0], [12, 0]]); // near edge 20 ft, far edge 25 ft against a 20 ft reach
    const combat = makeCombat([me, ant.combatant], [me.token, ...ant.tokens]);
    const out = creaturesInEmanation(combat, me, params(20));
    expect(out).toEqual([]);
    expect(measuresOf(out).size).toBe(0);
  });
  it("no troop on either side: the array is what it was, and nothing is measured", () => {
    const me = plainCombatant("me", 0, 0);
    const a = plainCombatant("a", 2, 0);
    const b = plainCombatant("b", 0, 2);
    const combat = makeCombat([me, a, b], [me.token, a.token, b.token]);
    const out = creaturesInEmanation(combat, me, params(10));
    expect(out).toEqual([a, b]);
    expect(out[0]).toBe(a);
    expect(measuresOf(out).size).toBe(0);
    expect(Object.keys(out)).toEqual(["0", "1"]);
  });
});

describe("creaturesInShapeAt records its measurements", () => {
  it("a burst from a point: the from label is the centre cell, the rule any-part, the caught segment is named", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [8, 0]]);
    const combat = makeCombat([ant.combatant], ant.tokens);
    const out = creaturesInShapeAt(combat, center(4, 0), { feet: 10, shape: "burst" });
    expect(out.map((v) => v.segmentTokenId)).toEqual(["t-ant-1"]);
    const m = measuresOf(out).get(out[0]);
    expect(m).toMatchObject({ fromLabel: "cell E1", rule: "any-part", reachFeet: 10, los: true });
    expect(m).toMatchObject({ toLabel: "segment 2 of 3", feet: 5 });
  });
  it("a point emanation against a troop segment uses the far edge and says so", () => {
    const ant = troopCombatant("ant", [[0, 0]]);
    const other = troopCombatant("oth", [[0, 0], [10, 0]]);
    const combat = makeCombat([other.combatant], other.tokens);
    const out = creaturesInShapeAt(combat, center(0, 0), { feet: 20, shape: "emanation" });
    expect(out).toHaveLength(1);
    expect(measuresOf(out).get(out[0])).toMatchObject({ rule: "fully-within", toLabel: "segment 1 of 2" });
    void ant;
  });
  it("a plain target of a point area: no troop, no measurement, the same array", () => {
    const a = plainCombatant("a", 2, 0);
    const far = plainCombatant("far", 20, 0);
    const combat = makeCombat([a, far], [a.token, far.token]);
    const out = creaturesInShapeAt(combat, center(0, 0), { feet: 10, shape: "burst" });
    expect(out).toEqual([a]);
    expect(measuresOf(out).size).toBe(0);
  });
});

describe("measuresOf / areaDistanceSquares", () => {
  it("an array without measurements, or a non-array, gives an empty Map", () => {
    expect(measuresOf([]).size).toBe(0);
    expect(measuresOf(null).size).toBe(0);
    expect(measuresOf(undefined).size).toBe(0);
  });
  it("areaDistanceSquares: the near edge by default, the far edge with { far: true }", () => {
    const ant = troopCombatant("ant", [[3, 0]]);
    expect(areaDistanceSquares(center(0, 0), ant.tokens[0], G)).toBe(3);
    expect(areaDistanceSquares(center(0, 0), ant.tokens[0], G, { far: true })).toBe(4);
  });
});
