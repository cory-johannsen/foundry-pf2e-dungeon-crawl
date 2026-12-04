// tests/area-move-straight.test.mjs
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { directionAway, straightMoveSquares, straightMoveFeet, planStraightLine } from "../scripts/area-move.mjs";
import { pushTokenStraight, planStraightPushDestination, moveTokenBy } from "../scripts/dungeon-combat.mjs";

// #1104: "directly away" is the eight-way direction closest to the vector
// between the two creatures' centres. (pushTokenAway projects from the
// anchor cells and sends a creature level with the pusher diagonally; the
// area push must not.)

describe("directionAway (#1104)", () => {
  const c = { x: 10.5, y: 10.5 };
  const dir = (dx, dy) => directionAway(c, { x: c.x + dx, y: c.y + dy });
  it("goes straight along a row or column when aligned", () => {
    expect(dir(2, 0)).toEqual({ dx: 1, dy: 0 });
    expect(dir(-3, 0)).toEqual({ dx: -1, dy: 0 });
    expect(dir(0, 2)).toEqual({ dx: 0, dy: 1 });
    expect(dir(0, -2)).toEqual({ dx: 0, dy: -1 });
  });
  it("goes diagonally on a true diagonal", () => {
    expect(dir(2, 2)).toEqual({ dx: 1, dy: 1 });
    expect(dir(-2, 2)).toEqual({ dx: -1, dy: 1 });
    expect(dir(2, -2)).toEqual({ dx: 1, dy: -1 });
  });
  it("snaps an oblique bearing to the nearest of the eight directions", () => {
    expect(dir(3.5, -0.5)).toEqual({ dx: 1, dy: 0 }); // 8 degrees off east
    expect(dir(3, 1)).toEqual({ dx: 1, dy: 0 }); // 18 degrees: still east
    expect(dir(3, 2)).toEqual({ dx: 1, dy: 1 }); // 34 degrees: the diagonal
    expect(dir(1, 3)).toEqual({ dx: 0, dy: 1 });
  });
  it("is null for coincident centres", () => {
    expect(directionAway(c, c)).toBeNull();
  });
});

describe("straightMoveSquares / straightMoveFeet (#1104)", () => {
  it("20 ft is 4 squares straight but 3 diagonal squares (5 + 10 + 5)", () => {
    expect(straightMoveSquares(20, 5, { dx: 1, dy: 0 })).toBe(4);
    expect(straightMoveSquares(20, 5, { dx: 1, dy: 1 })).toBe(3);
    expect(straightMoveSquares(10, 5, { dx: -1, dy: 1 })).toBe(1);
    expect(straightMoveSquares(15, 5, { dx: 1, dy: 1 })).toBe(2);
    expect(straightMoveSquares(0, 5, { dx: 1, dy: 0 })).toBe(0);
  });
  it("prices a run of squares by the same rule", () => {
    expect(straightMoveFeet(4, { dx: 0, dy: 1 }, 5)).toBe(20);
    expect(straightMoveFeet(3, { dx: 1, dy: 1 }, 5)).toBe(20);
    expect(straightMoveFeet(2, { dx: 1, dy: 1 }, 5)).toBe(15);
    expect(straightMoveFeet(0, { dx: 1, dy: 1 }, 5)).toBe(0);
  });
});

const lineCtx = (over = {}) => ({
  gridSize: 100, gridFeet: 5, centerPx: { x: 550, y: 550 }, start: { gx: 7, gy: 5 },
  moverFootprint: { gw: 1, gh: 1 }, bounds: null, isBlocked: () => false, occupants: [], ...over,
});

describe("planStraightLine (#1104)", () => {
  it("walks straight away from the source for the whole distance", () => {
    const plan = planStraightLine(lineCtx(), 20);
    expect(plan.steps).toEqual([{ gx: 8, gy: 5 }, { gx: 9, gy: 5 }, { gx: 10, gy: 5 }, { gx: 11, gy: 5 }]);
    expect(plan).toMatchObject({ movedFeet: 20, stoppedBy: null, requested: 20 });
  });
  it("walks 3 squares on a diagonal", () => {
    const plan = planStraightLine(lineCtx({ start: { gx: 7, gy: 7 } }), 20);
    expect(plan.steps).toEqual([{ gx: 8, gy: 8 }, { gx: 9, gy: 9 }, { gx: 10, gy: 10 }]);
    expect(plan.movedFeet).toBe(20);
  });
  it("never detours: an occupied cell stops the push before it", () => {
    const plan = planStraightLine(lineCtx({ occupants: [{ gx: 10, gy: 5, gw: 1, gh: 1 }] }), 20);
    expect(plan.steps).toEqual([{ gx: 8, gy: 5 }, { gx: 9, gy: 5 }]);
    expect(plan).toMatchObject({ movedFeet: 10, stoppedBy: "occupied" });
  });
  it("a wall edge stops it and reports wall; the scene edge counts as a wall", () => {
    const wall = planStraightLine(lineCtx({ isBlocked: (a, b) => b.gx === 9 }), 20);
    expect(wall.steps).toHaveLength(1);
    expect(wall.stoppedBy).toBe("wall");
    const edge = planStraightLine(lineCtx({ bounds: { gx0: 0, gy0: 0, gx1: 9, gy1: 20 } }), 20);
    expect(edge.steps).toHaveLength(2);
    expect(edge.stoppedBy).toBe("wall");
  });
  it("a mover on the source's centre does not move", () => {
    expect(planStraightLine(lineCtx({ start: { gx: 5, gy: 5 } }), 20)).toMatchObject({ steps: [], movedFeet: 0, stoppedBy: null });
  });
});

const G = 100;
function makeCombatant({ id, gx, gy, disposition = -1, size = 1 }) {
  return {
    id, name: id, isDefeated: false,
    token: {
      x: gx * G, y: gy * G, disposition, width: size, height: size,
      update: vi.fn(async function (c) { Object.assign(this, c); }),
      move: vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); }),
    },
    actor: { system: { movement: { speeds: { land: { value: 30 } } } } },
  };
}
const makeCombat = (combatants) => ({
  round: 2, turn: 1, combatants,
  scene: { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, tokens: [], walls: { contents: [] } },
  getFlag: () => undefined, setFlag: async () => {},
});

describe("pushTokenStraight (#1104)", () => {
  beforeEach(() => {
    globalThis.foundry = { utils: {} };
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
    globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, i18n: { format: (k) => k }, messages: { contents: [] }, combats: { contents: [] }, modules: { get: () => ({ version: "9.9.9" }) } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.useFakeTimers();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
  const run = async (promise) => { await vi.runAllTimersAsync(); return promise; };
  const at = (c) => [c.token.x / G, c.token.y / G];

  it("a creature level with the source is pushed straight along the row, not diagonally", async () => {
    const source = makeCombatant({ id: "s", gx: 5, gy: 5, disposition: 1 });
    const target = makeCombatant({ id: "t", gx: 7, gy: 5 });
    const result = await run(pushTokenStraight(makeCombat([source, target]), source, target, 20));
    expect(at(target)).toEqual([11, 5]);
    expect(result).toMatchObject({ movedFeet: 20, stoppedBy: null });
  });

  it("a creature on a diagonal is pushed along it for 3 squares (20 ft)", async () => {
    const source = makeCombatant({ id: "s", gx: 5, gy: 5, disposition: 1 });
    const target = makeCombatant({ id: "t", gx: 7, gy: 7 });
    const result = await run(pushTokenStraight(makeCombat([source, target]), source, target, 20));
    expect(at(target)).toEqual([10, 10]);
    expect(result.movedFeet).toBe(20);
  });

  it("stops short at an occupied cell and reports the blocked move", async () => {
    const source = makeCombatant({ id: "s", gx: 5, gy: 5, disposition: 1 });
    const target = makeCombatant({ id: "t", gx: 7, gy: 5 });
    const blocker = makeCombatant({ id: "b", gx: 10, gy: 5, disposition: 1 });
    const result = await run(pushTokenStraight(makeCombat([source, target, blocker]), source, target, 20));
    expect(target.token.x / G).toBeLessThan(10);
    expect(result.movedFeet).toBeLessThan(20);
    expect(result.stoppedBy).toBe("occupied");
  });

  it("a fully boxed-in target moves 0 and is not an error", async () => {
    const source = makeCombatant({ id: "s", gx: 5, gy: 5, disposition: 1 });
    const target = makeCombatant({ id: "t", gx: 6, gy: 5 });
    const wall = makeCombatant({ id: "w", gx: 7, gy: 5, disposition: 1 });
    const result = await run(pushTokenStraight(makeCombat([source, target, wall]), source, target, 20));
    expect(at(target)).toEqual([6, 5]);
    expect(result).toMatchObject({ movedFeet: 0, steps: [] });
  });

  it("planStraightPushDestination plans without moving the token", () => {
    const source = makeCombatant({ id: "s", gx: 5, gy: 5, disposition: 1 });
    const target = makeCombatant({ id: "t", gx: 7, gy: 5 });
    const plan = planStraightPushDestination(makeCombat([source, target]), source, target, 20);
    expect(plan.cell).toEqual({ gx: 11, gy: 5 });
    expect(at(target)).toEqual([7, 5]);
    expect(target.token.move).not.toHaveBeenCalled();
  });

  it("regression: moveTokenBy still moves a fixed direction and shortens for an occupied cell", async () => {
    const mover = makeCombatant({ id: "m", gx: 2, gy: 2 });
    const blocker = makeCombatant({ id: "b", gx: 2, gy: 4, disposition: 1 });
    const result = await run(moveTokenBy(makeCombat([mover, blocker]), mover, { dx: 0, dy: 1 }, 4));
    expect(result.movedSquares).toBeGreaterThan(0);
    expect(mover.token.y).not.toBe(4 * G);
  });
});
