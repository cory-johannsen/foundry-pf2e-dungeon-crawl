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
    const out = creaturesInEmanation(combat, me, params(10)); // squares 2: segments 0 (x 0..1), 1 (2..3), 2 (4..5) are within 2
    expect(out.map((v) => v.token.id)).toEqual(["t-ant-0", "t-ant-1", "t-ant-2"]);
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
    expect(creaturesInEmanation(combat, me, params(10)).map((v) => v.token.id)).toEqual(["t-ant-0", "t-ant-1"]);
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
