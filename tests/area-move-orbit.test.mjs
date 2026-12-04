// tests/area-move-orbit.test.mjs
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { orbitPath, planOrbit, orbitToken } from "../scripts/area-move.mjs";
import { executeForcedMoveOutcome, pushTokenAway, pullTokenToward } from "../scripts/dungeon-combat.mjs";
import { describeOutcomeEffect } from "../scripts/npc-save-outcome-parse.mjs";

// #1104: the `orbit` forced-move operation -- a creature moved clockwise or
// counterclockwise around the source along the ring it stands on.
//
// Convention (stated once, tested below): grid coordinates have y increasing
// DOWNWARD, as on the map. "Clockwise" is clockwise as seen on the map, so a
// creature standing east of the source moves toward the south first
// (east -> south -> west -> north), counterclockwise toward the north.

const G = 100;
// A 1x1 source in cell (10, 10): its centre in pixels.
const CENTER = { x: 10.5 * G, y: 10.5 * G };
const cells = (list) => list.map(({ gx, gy }) => [gx, gy]);
const ring = (start, feet, direction, extra = {}) =>
  cells(orbitPath({ center: CENTER, start, feet, direction, gridSize: G, gridFeet: 5, ...extra }));

describe("orbitPath (#1104)", () => {
  it("radius 1, 20 ft: east of the source, clockwise goes south then west; counterclockwise goes north then west", () => {
    expect(ring({ gx: 11, gy: 10 }, 20, "clockwise")).toEqual([[11, 11], [10, 11], [9, 11], [9, 10]]);
    expect(ring({ gx: 11, gy: 10 }, 20, "counterclockwise")).toEqual([[11, 9], [10, 9], [9, 9], [9, 10]]);
  });

  it("radius 2, 20 ft: an arc of 4 cells (2 radians) discretized to the ring's cells in order, within the 4-square cost", () => {
    expect(ring({ gx: 12, gy: 10 }, 20, "clockwise")).toEqual([[12, 11], [11, 11], [11, 12], [10, 12]]);
    expect(ring({ gx: 12, gy: 10 }, 20, "counterclockwise")).toEqual([[12, 9], [11, 9], [11, 8], [10, 8]]);
  });

  it("radius 3, 10 ft: only 2 squares of the ring", () => {
    expect(ring({ gx: 13, gy: 10 }, 10, "clockwise")).toEqual([[13, 11], [13, 12]]);
    expect(ring({ gx: 13, gy: 10 }, 10, "counterclockwise")).toEqual([[13, 9], [13, 8]]);
  });

  it("moves the same way from other bearings (south of the source, clockwise, goes west)", () => {
    expect(ring({ gx: 10, gy: 12 }, 10, "clockwise")).toEqual([[9, 12], [9, 11]]);
    expect(ring({ gx: 10, gy: 12 }, 10, "counterclockwise")).toEqual([[11, 12], [11, 11]]);
  });

  it("never spends more than the feet given, counting every second diagonal double (PF2e)", () => {
    // 45 degrees off an axis the ring walks diagonals.
    const path = orbitPath({ center: CENTER, start: { gx: 13, gy: 13 }, feet: 20, direction: "clockwise", gridSize: G, gridFeet: 5 });
    let diagonals = 0;
    let cost = 0;
    let prev = { gx: 13, gy: 13 };
    for (const c of path) {
      const diagonal = c.gx !== prev.gx && c.gy !== prev.gy;
      if (diagonal) diagonals += 1;
      cost += diagonal ? (diagonals % 2 === 0 ? 2 : 1) : 1;
      expect(Math.max(Math.abs(c.gx - prev.gx), Math.abs(c.gy - prev.gy))).toBe(1); // every hop is to a neighbouring cell
      prev = c;
    }
    expect(cost).toBeLessThanOrEqual(4);
    expect(path.length).toBeGreaterThan(0);
  });

  it("a target sharing the source's cell does not move", () => {
    expect(ring({ gx: 10, gy: 10 }, 20, "clockwise")).toEqual([]);
  });

  it("clamps the radius to at least one cell so a too-close target still orbits the source's own ring", () => {
    // Source centre at the corner of cells (10..11); the target's centre is 0.7 cells away.
    const path = orbitPath({ center: { x: 11 * G, y: 11 * G }, start: { gx: 10, gy: 10 }, feet: 10, direction: "clockwise", gridSize: G, gridFeet: 5 });
    expect(path.length).toBeGreaterThan(0);
    for (const c of path) {
      const d = Math.hypot(c.gx + 0.5 - 11, c.gy + 0.5 - 11);
      expect(d).toBeGreaterThan(0.5);
      expect(d).toBeLessThan(1.6);
    }
  });

  it("a zero-length or non-positive move returns nothing", () => {
    expect(ring({ gx: 12, gy: 10 }, 0, "clockwise")).toEqual([]);
    expect(ring({ gx: 12, gy: 10 }, -5, "clockwise")).toEqual([]);
  });

  it("anchors a Large (2x2) mover by its own centre", () => {
    const path = orbitPath({ center: CENTER, start: { gx: 12, gy: 10 }, feet: 10, direction: "clockwise", gridSize: G, gridFeet: 5, footprint: { gw: 2, gh: 2 } });
    expect(path.length).toBeGreaterThan(0);
    for (const c of path) expect(Number.isInteger(c.gx) && Number.isInteger(c.gy)).toBe(true);
  });
});

const baseCtx = (over = {}) => ({
  gridSize: G,
  gridFeet: 5,
  centerPx: CENTER,
  start: { gx: 12, gy: 10 },
  moverFootprint: { gw: 1, gh: 1 },
  bounds: null,
  isBlocked: () => false,
  occupants: [],
  ...over,
});

describe("planOrbit (#1104)", () => {
  it("walks the whole ring path when nothing is in the way", () => {
    const plan = planOrbit(baseCtx(), 20, "clockwise");
    expect(cells(plan.steps)).toEqual([[12, 11], [11, 11], [11, 12], [10, 12]]);
    expect(plan).toMatchObject({ movedFeet: 20, requested: 20, stoppedBy: null });
  });

  it("stops at the last legal cell when a wall blocks a hop, and reports it", () => {
    const isBlocked = (a, b) => a.gx === 11 && a.gy === 11 && b.gx === 11 && b.gy === 12;
    const plan = planOrbit(baseCtx({ isBlocked }), 20, "clockwise");
    expect(cells(plan.steps)).toEqual([[12, 11], [11, 11]]);
    expect(plan).toMatchObject({ movedFeet: 10, requested: 20, stoppedBy: "wall" });
  });

  it("stops before an occupied cell and reports occupied", () => {
    const plan = planOrbit(baseCtx({ occupants: [{ gx: 11, gy: 12, gw: 1, gh: 1 }] }), 20, "clockwise");
    expect(cells(plan.steps)).toEqual([[12, 11], [11, 11]]);
    expect(plan).toMatchObject({ movedFeet: 10, stoppedBy: "occupied" });
  });

  it("a blocked first hop moves 0 and says why", () => {
    const plan = planOrbit(baseCtx({ isBlocked: () => true }), 20, "clockwise");
    expect(plan).toMatchObject({ steps: [], movedFeet: 0, stoppedBy: "wall" });
  });

  it("leaving the scene bounds counts as a wall", () => {
    const plan = planOrbit(baseCtx({ bounds: { gx0: 0, gy0: 0, gx1: 20, gy1: 11 } }), 20, "clockwise");
    expect(cells(plan.steps)).toEqual([[12, 11], [11, 11]]);
    expect(plan.stoppedBy).toBe("wall");
  });

  it("a target on the source's cell does not move and reports nothing blocked", () => {
    const plan = planOrbit(baseCtx({ start: { gx: 10, gy: 10 } }), 20, "clockwise");
    expect(plan).toMatchObject({ steps: [], movedFeet: 0, stoppedBy: null });
  });

  it("does not mutate its inputs", () => {
    const ctx = baseCtx();
    const snapshot = JSON.stringify(ctx);
    planOrbit(ctx, 20, "counterclockwise");
    expect(JSON.stringify(ctx)).toBe(snapshot);
  });
});

describe("orbitToken (#1104)", () => {
  it("snaps, plans against the live context, walks the steps and reports { moved, requested, stoppedBy }", async () => {
    const target = { token: { x: 1200, y: 1000 } };
    const deps = {
      snap: vi.fn(async () => {}),
      context: vi.fn(() => baseCtx()),
      walk: vi.fn(async () => {}),
    };
    const result = await orbitToken({ id: "c" }, { id: "s" }, target, 20, "clockwise", deps);
    expect(deps.snap).toHaveBeenCalledWith(target);
    expect(deps.walk).toHaveBeenCalledWith(target.token, expect.any(Array), G);
    expect(cells(deps.walk.mock.calls[0][1])).toEqual([[12, 11], [11, 11], [11, 12], [10, 12]]);
    expect(result).toMatchObject({ moved: 20, requested: 20, stoppedBy: null });
  });

  it("walks nothing when nothing can move (a zero move is not an error)", async () => {
    const deps = { snap: async () => {}, context: () => baseCtx({ isBlocked: () => true }), walk: vi.fn() };
    const result = await orbitToken({}, {}, { token: {} }, 20, "clockwise", deps);
    expect(deps.walk).not.toHaveBeenCalled();
    expect(result).toMatchObject({ moved: 0, requested: 20, stoppedBy: "wall" });
  });
});

describe("describeOutcomeEffect for orbit (#1104)", () => {
  it("names the direction", () => {
    expect(describeOutcomeEffect({ kind: "forcedMove", op: "orbit", direction: "clockwise", feet: 20 })).toBe("moved 20 ft clockwise around the source");
    expect(describeOutcomeEffect({ kind: "forcedMove", op: "orbit", direction: "counterclockwise", feet: 20 })).toBe("moved 20 ft counterclockwise around the source");
  });
});

// --- executeForcedMoveOutcome dispatch, through the real movement helpers ---

function makeCombatant({ id, x, y, disposition = -1 }) {
  return {
    id,
    name: id,
    isDefeated: false,
    token: {
      x, y, disposition, width: 1, height: 1,
      update: vi.fn(async function (c) { Object.assign(this, c); }),
      move: vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); }),
    },
    actor: { system: { movement: { speeds: { land: { value: 30 } } } } },
  };
}
function makeCombat(combatants) {
  return {
    round: 2, turn: 1, combatants,
    scene: { id: "s", grid: { size: G, distance: 5 }, tokens: [], walls: { contents: [] } },
    getFlag: () => undefined, setFlag: async () => {},
  };
}

describe("executeForcedMoveOutcome: orbit (#1104)", () => {
  beforeEach(() => {
    globalThis.foundry = { utils: {} };
    globalThis.CONST = {
      WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
      WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
      WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
    };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
    globalThis.game = {
      user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
      i18n: { format: (k) => k }, messages: { contents: [] }, combats: { contents: [] },
      modules: { get: () => ({ version: "9.9.9" }) },
    };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const run = async (promise) => { await vi.runAllTimersAsync(); return promise; };

  it("dispatches an orbit, moves the token around the source and reports the feet moved", async () => {
    const source = makeCombatant({ id: "s", x: 5 * G, y: 5 * G, disposition: 1 });
    const target = makeCombatant({ id: "t", x: 7 * G, y: 5 * G });
    const text = await run(executeForcedMoveOutcome(makeCombat([source, target]), source, target, { kind: "forcedMove", op: "orbit", direction: "clockwise", feet: 20 }));
    expect(text).toBe("moved 20 of 20 ft clockwise");
    expect([target.token.x / G, target.token.y / G]).toEqual([5, 7]);
  });

  it("counterclockwise goes the other way round", async () => {
    const source = makeCombatant({ id: "s", x: 5 * G, y: 5 * G, disposition: 1 });
    const target = makeCombatant({ id: "t", x: 7 * G, y: 5 * G });
    const text = await run(executeForcedMoveOutcome(makeCombat([source, target]), source, target, { kind: "forcedMove", op: "orbit", direction: "counterclockwise", feet: 20 }));
    expect(text).toBe("moved 20 of 20 ft counterclockwise");
    expect([target.token.x / G, target.token.y / G]).toEqual([5, 3]);
  });

  it("an occupied cell on the ring stops the orbit and the report says why", async () => {
    const source = makeCombatant({ id: "s", x: 5 * G, y: 5 * G, disposition: 1 });
    const target = makeCombatant({ id: "t", x: 7 * G, y: 5 * G });
    const blocker = makeCombatant({ id: "b", x: 6 * G, y: 7 * G, disposition: 1 });
    const text = await run(executeForcedMoveOutcome(makeCombat([source, target, blocker]), source, target, { kind: "forcedMove", op: "orbit", direction: "clockwise", feet: 20 }));
    expect(text).toBe("moved 10 of 20 ft clockwise (occupied)");
    expect([target.token.x / G, target.token.y / G]).toEqual([6, 6]);
  });

  it("regression: push and pull output and positions are unchanged", async () => {
    const source = makeCombatant({ id: "s", x: 0, y: 0, disposition: 1 });
    const target = makeCombatant({ id: "t", x: 1 * G, y: 0 });
    const combat = makeCombat([source, target]);
    expect(await run(executeForcedMoveOutcome(combat, source, target, { kind: "forcedMove", op: "push", feet: 10, directionFrom: "source" }))).toBe("pushed 10 of 10 ft");
    expect(target.token.x).toBe(3 * G);
    expect(await run(executeForcedMoveOutcome(combat, source, target, { kind: "forcedMove", op: "pull", feet: 5, directionFrom: "source" }))).toBe("pulled 5 of 5 ft");
    expect(target.token.x).toBe(2 * G);
    await run(pushTokenAway(combat, source, target, 1));
    expect(target.token.x).toBe(3 * G);
    expect(await run(pullTokenToward(combat, source, target, 10))).toEqual({ movedSquares: 2 });
  });
});
