import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DIRECTIONS, directionForRoll, planHazardMove, nearestDirection } from "../scripts/hazard-move.mjs";

// #3447 capability D, the pure planner. Live shapes (checked against hazard-area.mjs / dungeon-follow.mjs): a TokenDocument has numeric x/y in
// PIXELS (top-left) and width/height in SQUARES; scene.walls is a Collection with `.contents` of WallDocuments (`c: [x1,y1,x2,y2]`, `move`,
// `door`, `ds`); a plain shape (`{x1,y1,x2,y2}` segments, bare token objects, arrays) is accepted beside it.
const G = 100;
const savedConst = globalThis.CONST;
beforeAll(() => { globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } }; });
afterAll(() => { globalThis.CONST = savedConst; });

const tok = (x, y, w = 1, h = 1) => ({ id: `t${x}-${y}`, x, y, width: w, height: h, actor: { type: "character" } });
const wallDoc = (x1, y1, x2, y2, over = {}) => ({ c: [x1, y1, x2, y2], move: 20, door: 0, ds: 0, ...over });
const scene = (walls = []) => ({ grid: { size: G, distance: 5 }, walls: { contents: walls } });
const creature = (id, x, y, w = 1, h = 1) => ({ id, token: tok(x, y, w, h) });
const pillar = tok(500, 500);

describe("directionForRoll (the 1d4 mapping, a specifier call: the pack gives none)", () => {
  it("maps 1..4 onto north, east, south, west in that order and throws outside 1..4", () => {
    expect(DIRECTIONS).toEqual(["north", "east", "south", "west"]);
    expect([1, 2, 3, 4].map(directionForRoll)).toEqual(["north", "east", "south", "west"]);
    for (const bad of [0, 5, 2.5, "2", null, undefined]) expect(() => directionForRoll(bad)).toThrow();
  });
});

describe("planHazardMove", () => {
  it("a 30 foot move on open ground crosses 6 squares; north is up (y falls), east is x rising", () => {
    const r = planHazardMove(scene(), pillar, { direction: "east", feet: 30 });
    expect(r.squares).toHaveLength(6);
    expect(r.squares[0]).toEqual({ x: 600, y: 500 });
    expect(r.final).toEqual({ x: 1100, y: 500 });
    expect(planHazardMove(scene(), pillar, { direction: "north", feet: 10 }).squares).toEqual([{ x: 500, y: 400 }, { x: 500, y: 300 }]);
    expect(planHazardMove(scene(), pillar, { direction: "south", feet: 5 }).final).toEqual({ x: 500, y: 600 });
    expect(planHazardMove(scene(), pillar, { direction: "west", feet: 5 }).final).toEqual({ x: 400, y: 500 });
  });
  it("a 10 foot move stops before a wall after 1 square (live WallDocument shape)", () => {
    const r = planHazardMove(scene([wallDoc(700, 500, 700, 600)]), pillar, { direction: "east", feet: 10 });
    expect(r.squares).toEqual([{ x: 600, y: 500 }]);
    expect(r.final).toEqual({ x: 600, y: 500 });
  });
  it("a wall at once leaves the hazard where it is (0 squares)", () => {
    const r = planHazardMove(scene([wallDoc(600, 500, 600, 600)]), pillar, { direction: "east", feet: 10 });
    expect(r).toEqual({ squares: [], final: { x: 500, y: 500 }, crossed: [] });
  });
  it("the plain wall shape (x1..y2) blocks too, from either scene.walls array or a Collection", () => {
    const plain = { grid: { size: G }, walls: [{ x1: 500, y1: 500, x2: 600, y2: 500 }] };
    expect(planHazardMove(plain, pillar, { direction: "north", feet: 10 }).squares).toEqual([]);
  });
  it("an open door and a wall with no movement restriction do not block; a closed door does", () => {
    const open = wallDoc(600, 500, 600, 600, { door: 1, ds: 1 });
    const ghost = wallDoc(600, 500, 600, 600, { move: 0 });
    expect(planHazardMove(scene([open]), pillar, { direction: "east", feet: 10 }).squares).toHaveLength(2);
    expect(planHazardMove(scene([ghost]), pillar, { direction: "east", feet: 10 }).squares).toHaveLength(2);
    expect(planHazardMove(scene([wallDoc(600, 500, 600, 600, { door: 1, ds: 0 })]), pillar, { direction: "east", feet: 10 }).squares).toHaveLength(0);
  });
  it("a scene with no walls data still plans a move", () => {
    expect(planHazardMove({ grid: { size: G } }, pillar, { direction: "east", feet: 10 }).squares).toHaveLength(2);
    expect(planHazardMove(null, pillar, { direction: "east", feet: 10 }).squares).toHaveLength(2);
  });
  it("stops before a creature's square, which blocks and is not crossed; combatant shape {id, token} and a bare token both work", () => {
    const r = planHazardMove(scene(), pillar, { direction: "east", feet: 30, creatures: [creature("c1", 700, 500)] });
    expect(r.squares).toEqual([{ x: 600, y: 500 }]);
    expect(r.crossed).toEqual([]);
    const bare = planHazardMove(scene(), pillar, { direction: "east", feet: 30, creatures: [{ ...tok(700, 500), id: "c2" }] });
    expect(bare.squares).toHaveLength(1);
  });
  it("stops before another hazard whatever the mode", () => {
    const other = { id: "h2", token: tok(700, 500) };
    expect(planHazardMove(scene(), pillar, { direction: "east", feet: 30, hazards: [other] }).squares).toHaveLength(1);
    expect(planHazardMove(scene(), pillar, { direction: "east", feet: 30, hazards: [other], throughCreatures: true }).squares).toHaveLength(1);
  });
  it("throughCreatures sweeps past creatures: each is crossed once in path order, and the hazard ends on the last free square", () => {
    const cs = [creature("far", 800, 500), creature("near", 600, 500)];
    const r = planHazardMove(scene(), pillar, { direction: "east", feet: 30, creatures: cs, throughCreatures: true });
    expect(r.crossed).toEqual(["near", "far"]);
    expect(r.squares).toHaveLength(6); // it passes over both creatures and ends on the free sixth square
    expect(r.final).toEqual({ x: 1100, y: 500 });
  });
  it("throughCreatures: a creature on the last square is crossed, and the hazard ends one square short of it (never overlapping)", () => {
    const r = planHazardMove(scene(), pillar, { direction: "east", feet: 10, creatures: [creature("c1", 700, 500)], throughCreatures: true });
    expect(r.crossed).toEqual(["c1"]);
    expect(r.squares).toEqual([{ x: 600, y: 500 }]);
    expect(r.final).toEqual({ x: 600, y: 500 });
  });
  it("throughCreatures still stops at a wall, and a creature beyond the wall is not crossed", () => {
    const r = planHazardMove(scene([wallDoc(700, 500, 700, 600)]), pillar, { direction: "east", feet: 30, creatures: [creature("c1", 800, 500)], throughCreatures: true });
    expect(r.crossed).toEqual([]);
    expect(r.squares).toHaveLength(1);
  });
  it("a 2x2 hazard sweeps a 1x1 creature beside its path (crossed) but is blocked by it in block mode; a wall beside its lower row blocks it", () => {
    const big = tok(500, 500, 2, 2);
    const beside = creature("c1", 800, 600); // row 6: the hazard's lower row, one square ahead of its leading edge after 1 step
    const swept = planHazardMove(scene(), big, { direction: "east", feet: 25, creatures: [beside], throughCreatures: true });
    expect(swept.crossed).toEqual(["c1"]);
    expect(swept.squares).toHaveLength(5);
    const blocked = planHazardMove(scene(), big, { direction: "east", feet: 25, creatures: [beside] });
    expect(blocked.squares).toHaveLength(1);
    expect(blocked.crossed).toEqual([]);
    const miss = planHazardMove(scene(), big, { direction: "east", feet: 15, creatures: [creature("c2", 800, 700)], throughCreatures: true });
    expect(miss.crossed).toEqual([]);
    const lowerWall = planHazardMove(scene([wallDoc(700, 600, 700, 700)]), big, { direction: "east", feet: 15 });
    expect(lowerWall.squares).toEqual([]); // the wall is on the east edge of the hazard's lower row
    expect(planHazardMove(scene([wallDoc(800, 600, 800, 700)]), big, { direction: "east", feet: 15 }).squares).toHaveLength(1);
  });
  it("rejects an unknown direction and reads no feet as a 0 square move", () => {
    expect(() => planHazardMove(scene(), pillar, { direction: "up", feet: 10 })).toThrow();
    expect(planHazardMove(scene(), pillar, { direction: "east", feet: 4 }).squares).toEqual([]);
  });
});

describe("nearestDirection", () => {
  it("heads along the axis with the larger gap to the nearest creature, and is null with no creature", () => {
    expect(nearestDirection(pillar, [creature("c", 900, 550)])).toBe("east");
    expect(nearestDirection(pillar, [creature("c", 100, 450)])).toBe("west");
    expect(nearestDirection(pillar, [creature("c", 550, 100)])).toBe("north");
    expect(nearestDirection(pillar, [creature("c", 500, 900)])).toBe("south");
    expect(nearestDirection(pillar, [])).toBeNull();
    expect(nearestDirection(pillar, [creature("diag", 700, 700)])).toBe("south"); // equal gaps: the vertical axis
    expect(nearestDirection(pillar, [creature("diag", 300, 300)])).toBe("north");
  });
  it("picks the nearest creature first (Chebyshev squares), ties keep list order, and a creature on the same square gives null", () => {
    expect(nearestDirection(pillar, [creature("far", 100, 500), creature("near", 500, 700)])).toBe("south");
    expect(nearestDirection(pillar, [creature("a", 700, 500), creature("b", 500, 300)])).toBe("east");
    expect(nearestDirection(pillar, [creature("same", 500, 500)])).toBeNull();
  });
});
