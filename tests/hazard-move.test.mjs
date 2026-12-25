import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DIRECTIONS, directionForRoll, planHazardMove, planHazardMoveToward, nearestDirection } from "../scripts/hazard-move.mjs";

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

// #3581 live: the verifier's geometry. Three UNLINKED w1/h1 cloud tokens at grid squares (8,8) anchor, (6,6), (10,6); Stone Giants (2x2 tokens) at (14,8) and (8,14).
const sq = (gx, gy, w = 1, h = 1, id) => ({ id: id ?? `t${gx}-${gy}`, x: gx * G, y: gy * G, width: w, height: h });
const giantE = { id: "gE", token: sq(14, 8, 2, 2, "tokE") };
const giantS = { id: "gS", token: sq(8, 14, 2, 2, "tokS") };
const sized = (w, h, walls = []) => ({ ...scene(walls), width: w * G, height: h * G });
const fpOf = (p, w = 1, h = 1) => ({ gx: p.x / G, gy: p.y / G, gw: w, gh: h });
const touches = (a, b) => Math.max(b.gx - (a.gx + a.gw - 1), a.gx - (b.gx + b.gw - 1), b.gy - (a.gy + a.gh - 1), a.gy - (b.gy + b.gh - 1)) <= 1;
const inside = (f, wSq, hSq) => f.gx >= 0 && f.gy >= 0 && f.gx + f.gw <= wSq && f.gy + f.gh <= hSq;

describe("planHazardMoveToward (a cloud not in line with its designated creature)", () => {
  const cloud2 = sq(6, 6);
  it("(6,6) toward the Giant at (14,8): ends beside it in <= 40 squares, never past it, never off the scene, never on a creature, as a staircase", () => {
    const r = planHazardMoveToward(sized(20, 20), cloud2, giantE, { feet: 200, creatures: [giantE, giantS] });
    expect(r.squares.length).toBeGreaterThan(0);
    expect(r.squares.length).toBeLessThanOrEqual(40);
    const end = fpOf(r.final);
    expect(touches(end, fpOf({ x: 1400, y: 800 }, 2, 2))).toBe(true);
    expect(end.gx).toBeLessThanOrEqual(13);
    expect(r.squares.every((p) => inside(fpOf(p), 20, 20))).toBe(true);
    expect(r.squares.some((p) => [giantE, giantS].some((c) => overlapsFp(fpOf(p), c)))).toBe(false);
    let prev = { x: 600, y: 600 };
    for (const p of r.squares) { expect(Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y)).toBe(G); prev = p; } // every step one cardinal square
  });
  it("the old straight walk of 40 squares would leave a 20 wide scene; the straight planner now stops at the edge, the toward planner does not reach it", () => {
    const old = planHazardMove(sized(20, 20), cloud2, { direction: "east", feet: 200 });
    expect(old.squares).toHaveLength(13); // x 6 -> 19, the last inside square
    expect(old.final).toEqual({ x: 1900, y: 600 });
    expect(planHazardMove(sized(20, 20), cloud2, { direction: "north", feet: 200 }).squares).toHaveLength(6);
  });
  it("the anchor (8,8) and the third cloud (10,6) also end beside the giant at (14,8); (6,6)-style walks of the second cloud toward (8,14) end beside that one", () => {
    for (const [from, to, w, h] of [[sq(8, 8), giantE, 2, 2], [sq(10, 6), giantE, 2, 2], [sq(6, 6), giantS, 2, 2]]) {
      const r = planHazardMoveToward(sized(20, 20), from, to, { feet: 200, creatures: [giantE, giantS] });
      expect(touches(fpOf(r.final), fpOf(to.token, 2, 2))).toBe(true);
      expect(r.squares.length * 5).toBeLessThanOrEqual(200);
    }
  });
  it("is limited by the feet: 15 ft is 3 squares", () => {
    expect(planHazardMoveToward(sized(20, 20), cloud2, giantE, { feet: 15, creatures: [giantE] }).squares).toHaveLength(3);
    expect(planHazardMoveToward(sized(20, 20), cloud2, giantE, { feet: 4, creatures: [giantE] }).squares).toEqual([]);
  });
  it("already beside the target: no squares, final is its own place", () => {
    const r = planHazardMoveToward(sized(20, 20), sq(13, 7), giantE, { feet: 200, creatures: [giantE] });
    expect(r).toEqual({ squares: [], final: { x: 1300, y: 700 }, crossed: [] });
  });
  it("a wall edge stops it; the other axis is tried once", () => {
    const wallEast = [wallDoc(700, 0, 700, 2000)]; // a full-height wall east of column 6
    const r = planHazardMoveToward(sized(20, 20, wallEast), cloud2, giantE, { feet: 200, creatures: [giantE] });
    expect(r.final.x).toBeLessThanOrEqual(600);
    expect(r.squares.length).toBeLessThan(6); // slides south along the wall until the row gap is spent, then stops
  });
  it("another hazard's footprint blocks it (a blocker on the preferred axis tries the other, else stops)", () => {
    const blockers = [{ id: "h2", token: sq(7, 6, 1, 1, "h2tok") }];
    const r = planHazardMoveToward(sized(20, 20), cloud2, giantE, { feet: 200, creatures: [giantE], hazards: blockers });
    expect(r.squares.every((p) => !(p.x === 700 && p.y === 600))).toBe(true);
    expect(touches(fpOf(r.final), fpOf(giantE.token, 2, 2))).toBe(true);
    const boxed = [{ id: "a", token: sq(7, 6) }, { id: "b", token: sq(6, 7) }];
    expect(planHazardMoveToward(sized(20, 20), cloud2, giantE, { feet: 200, creatures: [giantE], hazards: boxed }).squares).toEqual([]);
  });
  it("another creature blocks it and it never ends on a creature's square", () => {
    const pc = { id: "pc", token: sq(7, 6) };
    const r = planHazardMoveToward(sized(20, 20), cloud2, giantE, { feet: 200, creatures: [giantE, pc] });
    expect(r.squares.some((p) => p.x === 700 && p.y === 600)).toBe(false);
    const swept = planHazardMoveToward(sized(20, 20), cloud2, giantE, { feet: 200, creatures: [giantE, { id: "pc", token: sq(6, 7) }, pc], throughCreatures: true });
    expect(swept.squares.some((p) => [{ x: 700, y: 600 }, { x: 600, y: 700 }].some((b) => b.x === p.x && b.y === p.y))).toBe(true);
    expect(swept.crossed.length).toBeGreaterThan(0);
    expect(swept.crossed).not.toContain("gE");
    expect(touches(fpOf(swept.final), fpOf(giantE.token, 2, 2))).toBe(true);
  });
  it("sweeping over creatures (throughCreatures) still never ends on one: a walk cut short on a creature's square is trimmed back", () => {
    const pc = { id: "pc", token: sq(7, 6) };
    const r = planHazardMoveToward(sized(20, 20), cloud2, giantE, { feet: 5, creatures: [giantE, pc], throughCreatures: true });
    expect(r.squares).toEqual([]);
    expect(r.final).toEqual({ x: 600, y: 600 });
  });
  it("never leaves the scene: a target in the scene's far corner is approached but a clipped scene stops the walk; sceneRect (padding) is honoured", () => {
    const tight = { ...scene(), dimensions: { sceneRect: { x: 500, y: 500, width: 800, height: 800 } } };
    const r = planHazardMoveToward(tight, sq(6, 6), { id: "far", token: sq(30, 30) }, { feet: 200 });
    expect(r.squares.length).toBeGreaterThan(0);
    expect(r.squares.every((p) => p.x >= 500 && p.y >= 500 && p.x + G <= 1300 && p.y + G <= 1300)).toBe(true);
  });
  it("no scene dimensions: nothing is clipped (existing fixtures)", () => {
    expect(planHazardMoveToward(scene(), sq(0, 0), { id: "far", token: sq(80, 0) }, { feet: 200 }).squares).toHaveLength(40);
  });
});
const overlapsFp = (f, c) => { const g = fpOf(c.token, c.token.width, c.token.height); return f.gx < g.gx + g.gw && f.gx + f.gw > g.gx && f.gy < g.gy + g.gh && f.gy + f.gh > g.gy; };

describe("planHazardMove with a scene size (#3581: a straight walk never leaves the scene)", () => {
  it("in-bounds behaviour is unchanged (a scene big enough, or one without dimensions, gives the same plan)", () => {
    const a = planHazardMove(scene(), pillar, { direction: "east", feet: 30 });
    const b = planHazardMove(sized(40, 40), pillar, { direction: "east", feet: 30 });
    expect(b).toEqual(a);
    expect(planHazardMove(sized(40, 40), pillar, { direction: "south", feet: 100 }).squares).toHaveLength(20);
  });
  it("stops at the last inside square for each direction, and a 2x2 hazard needs its whole footprint inside", () => {
    expect(planHazardMove(sized(10, 10), sq(5, 5), { direction: "east", feet: 200 }).final).toEqual({ x: 900, y: 500 });
    expect(planHazardMove(sized(10, 10), sq(5, 5), { direction: "west", feet: 200 }).final).toEqual({ x: 0, y: 500 });
    expect(planHazardMove(sized(10, 10), sq(5, 5), { direction: "north", feet: 200 }).final).toEqual({ x: 500, y: 0 });
    expect(planHazardMove(sized(10, 10), sq(5, 5), { direction: "south", feet: 200 }).final).toEqual({ x: 500, y: 900 });
    expect(planHazardMove(sized(10, 10), sq(5, 5, 2, 2), { direction: "east", feet: 200 }).final).toEqual({ x: 800, y: 500 });
  });
});
