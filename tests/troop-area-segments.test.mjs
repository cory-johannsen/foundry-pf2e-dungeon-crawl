import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { creaturesInEmanation, creaturesInShapeAt } from "../scripts/combat-leaves-2.mjs";
import { troopCombatant, plainCombatant, makeCombat, makeToken, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #2530: pack text (Troop Defenses, pf2e 8.7.2): "An ability that affects all creatures in a certain range affects
// all segments in range (make any checks or saves separately for each segment)." The real area finders measure from
// and against every segment of a live-shaped troop (the combatant's own token repeated in `tokens`).

beforeEach(() => { stubGlobals(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

const params = (feet = 10) => ({ area: { distanceFeet: feet }, subjectFilter: null });
const center = (gx, gy) => ({ x: gx * G, y: gy * G, width: 1, height: 1 });
const sceneOf = (...parts) => parts.flatMap((p) => (p.tokens ? p.tokens : [p.token]));
const keys = (list) => list.map((c) => `${c.id}@${c.token.id}`);

describe("creaturesInEmanation: non-troop behaviour is unchanged", () => {
  it("returns the same combatant objects in the same order", () => {
    const me = plainCombatant("me", 0, 0);
    const a = plainCombatant("a", 2, 0);
    const far = plainCombatant("far", 9, 0);
    const b = plainCombatant("b", 0, 2);
    const combat = makeCombat([me, a, far, b], [me.token, a.token, far.token, b.token]);
    const out = creaturesInEmanation(combat, me, params(10));
    expect(out).toHaveLength(2);
    expect(out[0]).toBe(a);
    expect(out[1]).toBe(b);
  });
  it("a plain user catches a single-segment troop as the combatant itself", () => {
    const me = plainCombatant("me", 0, 0);
    const solo = troopCombatant("solo", [[2, 0]]);
    const combat = makeCombat([me, solo.combatant], [me.token, ...solo.tokens]);
    const out = creaturesInEmanation(combat, me, params(10));
    expect(out).toEqual([solo.combatant]);
    expect(out[0]).toBe(solo.combatant);
  });
});

describe("creaturesInEmanation from a troop", () => {
  it("catches an enemy near only the last segment, once", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const pc = plainCombatant("pc", 7, 0);
    const combat = makeCombat([ant.combatant, pc], [...ant.tokens, pc.token]);
    const out = creaturesInEmanation(combat, ant.combatant, params(10));
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(pc);
  });
  it("an enemy within range of two segments appears once", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const pc = plainCombatant("pc", 3, 2);
    const combat = makeCombat([ant.combatant, pc], [...ant.tokens, pc.token]);
    expect(creaturesInEmanation(combat, ant.combatant, params(10))).toEqual([pc]);
  });
  it("an enemy outside every segment's range is not caught", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const pc = plainCombatant("pc", 9, 0);
    const combat = makeCombat([ant.combatant, pc], [...ant.tokens, pc.token]);
    expect(creaturesInEmanation(combat, ant.combatant, params(10))).toEqual([]);
  });
  it("the user's own segments are never caught (only the other combatants are returned)", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const combat = makeCombat([ant.combatant], ant.tokens);
    expect(creaturesInEmanation(combat, ant.combatant, params(30))).toEqual([]);
  });
  it("a segment whose line to the enemy is blocked does not count, another segment's clear line does", () => {
    // pc at (7,0): in range of the third segment only; a wall on x=6 between them blocks that one
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const pc = plainCombatant("pc", 7, 0);
    const wall = { move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0, c: [6 * G, -2 * G, 6 * G, 3 * G] };
    const blocked = makeCombat([ant.combatant, pc], [...ant.tokens, pc.token], { walls: [wall] });
    expect(creaturesInEmanation(blocked, ant.combatant, params(10))).toEqual([]);
    // a fourth segment below the wall's reach with a clear line catches the same enemy
    const ant4 = troopCombatant("ant", [[0, 0], [2, 0], [4, 0], [6, 2]]);
    const shortWall = { ...wall, c: [6 * G, -2 * G, 6 * G, 2 * G] };
    const open = makeCombat([ant4.combatant, pc], [...ant4.tokens, pc.token], { walls: [shortWall] });
    expect(creaturesInEmanation(open, ant4.combatant, params(10))).toEqual([pc]);
  });
  it("a plain user's emanation catches a troop target once per caught segment", () => {
    const me = plainCombatant("me", 3, 2);
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0], [6, 0]]);
    const combat = makeCombat([me, ant.combatant], [me.token, ...ant.tokens]);
    // squares 2 from (3,2): a segment is caught only when FULLY within (#2530 ruling): segments 1 (x 2..3) and 2 (x 4..5) are; 0 (x 0..1, far edge 3 away) is half inside
    const out = creaturesInEmanation(combat, me, params(10));
    expect(out.map((v) => v.token.id)).toEqual(["t-ant-1", "t-ant-2"]);
    expect(out.every((v) => v.id === "ant")).toBe(true);
  });
  it("a defeated troop is not returned; a defeated user's segments still measure", () => {
    const me = plainCombatant("me", 3, 2);
    const ant = troopCombatant("ant", [[0, 0], [2, 0]], { defeated: true });
    const combat = makeCombat([me, ant.combatant], [me.token, ...ant.tokens]);
    expect(creaturesInEmanation(combat, me, params(10))).toEqual([]);
  });
  it("a troop whose tokens getter throws is caught by its first token only, never throws", () => {
    const me = plainCombatant("me", 3, 2);
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    Object.defineProperty(ant.combatant, "tokens", { get() { throw new Error("gone"); } });
    const combat = makeCombat([me, ant.combatant], [me.token, ...ant.tokens]);
    const out = creaturesInEmanation(combat, me, params(10));
    expect(out).toEqual([ant.combatant]);
    expect(out[0]).toBe(ant.combatant);
  });
  it("a segment token off the scene (null in tokens) is skipped", () => {
    const me = plainCombatant("me", 3, 2);
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0], null, ant.tokens[1], undefined] });
    const combat = makeCombat([me, ant.combatant], [me.token, ...ant.tokens]);
    expect(creaturesInEmanation(combat, me, params(10)).map((v) => v.token.id)).toEqual(["t-ant-1"]); // segment 0 is only half inside the 10-ft emanation
  });
});

describe("creaturesInEmanation: a troop segment is caught only when FULLY within the range (#2530 ruling)", () => {
  // pack text: "an ability that Demoralizes all creatures within 30 feet of you would affect all segments that are fully within that range"
  const user = () => plainCombatant("me", 0, 0);
  it("a segment half inside is not caught; fully inside is", () => {
    const me = user();
    const half = troopCombatant("half", [[2, 0]]); // x 2..3: near edge 2 (in), far edge 3 (out) of a 2-square emanation
    const two = troopCombatant("two", [[2, 0], [8, 8]]);
    const full = troopCombatant("full", [[1, 0], [8, 8]]); // x 1..2: far edge 2
    expect(creaturesInEmanation(makeCombat([me, two.combatant], [me.token, ...two.tokens]), me, params(10))).toEqual([]);
    const out = creaturesInEmanation(makeCombat([me, full.combatant], [me.token, ...full.tokens]), me, params(10));
    expect(out.map((v) => v.token.id)).toEqual(["t-full-0"]);
    // a single-segment troop is a plain creature for the area code: any part in range, as before
    expect(creaturesInEmanation(makeCombat([me, half.combatant], [me.token, ...half.tokens]), me, params(10))).toEqual([half.combatant]);
  });
  it("one segment fully inside and one half inside gives ONE entry", () => {
    const me = user();
    const ant = troopCombatant("ant", [[1, 0], [2, 2], [8, 8]]);
    const out = creaturesInEmanation(makeCombat([me, ant.combatant], [me.token, ...ant.tokens]), me, params(10));
    expect(out.map((v) => v.token.id)).toEqual(["t-ant-0"]);
  });
  it("a plain creature is still caught by any part in range (the rule is about segments)", () => {
    const me = user();
    const pc = plainCombatant("pc", 2, 0); // distance exactly 2
    expect(creaturesInEmanation(makeCombat([me, pc], [me.token, pc.token]), me, params(10))).toEqual([pc]);
  });
  it("a troop user's source segment: fully-within is measured from each source segment, a segment fully inside any one counts", () => {
    const user2 = troopCombatant("u", [[0, 0], [0, 4]]);
    const target = troopCombatant("t", [[2, 4], [9, 9]]); // x2..3,y4..5; from source seg 1 (0..1,4..5): far (3,5) is 2 away
    const combat = makeCombat([user2.combatant, target.combatant], [...user2.tokens, ...target.tokens]);
    expect(creaturesInEmanation(combat, user2.combatant, params(10)).map((v) => v.token.id)).toEqual(["t-t-0"]);
  });
  it("a segment with a blocked line is not caught even when fully inside", () => {
    const me = user();
    const full = troopCombatant("full", [[1, 0], [8, 8]]);
    const wall = { move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0, c: [1 * G, -2 * G, 1 * G, 4 * G] };
    expect(creaturesInEmanation(makeCombat([me, full.combatant], [me.token, ...full.tokens], { walls: [wall] }), me, params(10))).toEqual([]);
  });
});

describe("creaturesInShapeAt against a troop", () => {
  it("three segments inside and one outside give three views, each a distinct segment, the combatant's id", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [4, 0], [6, 0]]);
    const combat = makeCombat([ant.combatant], ant.tokens);
    const out = creaturesInShapeAt(combat, center(3, 0), { shape: "burst", feet: 10 });
    expect(out.map((v) => v.token.id)).toEqual(["t-ant-0", "t-ant-1", "t-ant-2"]);
    expect(out.every((v) => v.id === "ant" && v.segmentTokenId === v.token.id)).toBe(true);
  });
  it("all four inside gives four; none inside gives none", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [0, 2], [2, 2]]);
    const combat = makeCombat([ant.combatant], ant.tokens);
    expect(creaturesInShapeAt(combat, center(1, 1), { shape: "burst", feet: 10 })).toHaveLength(4);
    expect(creaturesInShapeAt(combat, center(15, 15), { shape: "burst", feet: 10 })).toHaveLength(0);
  });
  it("a non-troop gives the combatant objects themselves, in order", () => {
    const a = plainCombatant("a", 1, 0);
    const b = plainCombatant("b", 0, 1);
    const combat = makeCombat([a, b], [a.token, b.token]);
    const out = creaturesInShapeAt(combat, center(0, 0), { shape: "burst", feet: 10 });
    expect(out[0]).toBe(a);
    expect(out[1]).toBe(b);
  });
  it("exclude by combatant id or by a segment token id", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    const combat = makeCombat([ant.combatant], ant.tokens);
    expect(creaturesInShapeAt(combat, center(1, 1), { shape: "burst", feet: 10, exclude: ["ant"] })).toEqual([]);
    expect(creaturesInShapeAt(combat, center(1, 1), { shape: "burst", feet: 10, exclude: ["t-ant-1"] }).map((v) => v.token.id)).toEqual(["t-ant-0"]);
  });
  it("a segment behind a wall is not caught while another segment in the open is", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0], [2, 2]]);
    const wall = { move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0, c: [-2 * G, 2 * G, 6 * G, 2 * G] }; // a horizontal wall under row 1: shuts off the lower segment from a point above it
    const combat = makeCombat([ant.combatant], ant.tokens, { walls: [wall] });
    expect(creaturesInShapeAt(combat, center(1, 0), { shape: "burst", feet: 20 }).map((v) => v.token.id)).toEqual(["t-ant-0", "t-ant-1"]);
  });
  it("a TEMPLATE area (burst, or no shape) catches a half-inside segment: the text gives no template rule, so any part in the area (a named reading)", () => {
    const ant = troopCombatant("ant", [[2, 0], [8, 8]]); // x 2..3 from a point at (0,0): near 2, far 3
    const combat = makeCombat([ant.combatant], ant.tokens);
    expect(creaturesInShapeAt(combat, center(0, 0), { shape: "burst", feet: 10 }).map((v) => v.token.id)).toEqual(["t-ant-0"]);
    expect(creaturesInShapeAt(combat, center(0, 0), { feet: 10 }).map((v) => v.token.id)).toEqual(["t-ant-0"]);
  });
  it("an emanation from a point is distance-based: only segments fully within are caught", () => {
    const ant = troopCombatant("ant", [[2, 0], [1, 2], [8, 8]]); // seg0 half inside, seg1 (x1..2,y2..3) far corner (2,3) is 3 away: half; none full
    const full = troopCombatant("full", [[1, 0], [8, 8]]);
    expect(creaturesInShapeAt(makeCombat([ant.combatant], ant.tokens), center(0, 0), { shape: "emanation", feet: 10 })).toEqual([]);
    expect(creaturesInShapeAt(makeCombat([full.combatant], full.tokens), center(0, 0), { shape: "emanation", feet: 10 }).map((v) => v.token.id)).toEqual(["t-full-0"]);
  });
  it("a plain creature in a point emanation is caught by any part in range", () => {
    const pc = plainCombatant("pc", 2, 0);
    expect(creaturesInShapeAt(makeCombat([pc], [pc.token]), center(0, 0), { shape: "emanation", feet: 10 })).toEqual([pc]);
  });
  it("a large (2x2) plain creature half inside a point emanation is caught (only troop segments need to be fully within)", () => {
    const big = plainCombatant("big", 2, 0);
    big.token.width = 2; big.token.height = 2;
    expect(creaturesInShapeAt(makeCombat([big], [big.token]), center(0, 0), { shape: "emanation", feet: 10 })).toEqual([big]);
  });
  it("a defeated troop combatant is not returned", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]], { defeated: true });
    const combat = makeCombat([ant.combatant], ant.tokens);
    expect(creaturesInShapeAt(combat, center(1, 1), { shape: "burst", feet: 10 })).toEqual([]);
  });
  it("a troop whose tokens getter throws falls back to its first token", () => {
    const ant = troopCombatant("ant", [[0, 0], [2, 0]]);
    Object.defineProperty(ant.combatant, "tokens", { get() { throw new Error("gone"); } });
    const combat = makeCombat([ant.combatant], ant.tokens);
    const out = creaturesInShapeAt(combat, center(1, 1), { shape: "burst", feet: 10 });
    expect(out).toEqual([ant.combatant]);
  });
});
