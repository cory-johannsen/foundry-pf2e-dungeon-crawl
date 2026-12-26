// #1880: the Leap planner and walker shared by Hit the Dirt! and Nightwave Springing Reload.
//
// The rule (pf2e 8.7.2 actions/basic/leap.json): "Jump up to 10 feet horizontally if your Speed is at least 15 feet, or
// up to 15 feet horizontally if your speed is at least 30 feet ... You can't make a horizontal Leap if your Speed is
// less than 15 feet." PF2e measures diagonals 5, 10, 5, 10 ..., so a 10-foot Leap reaches one diagonal square.
//
// LIVE shapes (read-only query of the 14.371 world): `actor.system.movement.speeds.land.value` is a number of feet
// (the derived Speed, not `attributes.speed`); a token's `x`/`y` are pixel coordinates on the grid (size 100).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { leapDistanceFeet, leapReachFeet, pickLeapCell } from "../scripts/leap-move.mjs";

const { planLeapMove, walkLeapMove } = await import("../scripts/dungeon-combat.mjs");
const { G } = await import("./helpers/feat-execution-fixture.mjs");

describe("leapReachFeet: 10 ft at Speed 15, 15 ft at Speed 30, none below 15", () => {
  it.each([[0, 0], [10, 0], [14, 0], [15, 10], [25, 10], [29, 10], [30, 15], [35, 15], [60, 15]])("Speed %i gives %i", (speed, reach) => {
    expect(leapReachFeet(speed)).toBe(reach);
  });
  it("an unreadable Speed gives no Leap", () => {
    for (const bad of [undefined, null, NaN, "30", {}]) expect(leapReachFeet(bad)).toBe(0);
  });
});

describe("leapDistanceFeet: the PF2e diagonal rule (5, 10, 5, 10 ...)", () => {
  it.each([[1, 0, 5], [2, 0, 10], [3, 0, 15], [1, 1, 5], [2, 2, 15], [3, 3, 20], [3, 1, 15], [2, 1, 10], [0, 0, 0]])("(%i, %i) is %i ft", (dx, dy, feet) => {
    expect(leapDistanceFeet(dx, dy, 5)).toBe(feet);
    expect(leapDistanceFeet(-dx, -dy, 5)).toBe(feet);
  });
  it("scales with the grid distance", () => {
    expect(leapDistanceFeet(2, 0, 10)).toBe(20);
  });
});

describe("pickLeapCell", () => {
  const origin = { gx: 5, gy: 5 };
  const cells = (list) => list.map(([gx, gy]) => ({ gx, gy }));
  it("away: the cell farthest from the threat, strictly farther than now; ties go to the shorter jump", () => {
    const pick = pickLeapCell(cells([[4, 5], [3, 5], [7, 5], [6, 5]]), { origin, awayFrom: { gx: 8, gy: 5 }, gridDistanceFt: 5 });
    expect(pick).toEqual({ gx: 3, gy: 5 }); // 25 ft from the threat; (4,5) is 20 ft
    expect(pickLeapCell(cells([[7, 5], [6, 5]]), { origin, awayFrom: { gx: 8, gy: 5 }, gridDistanceFt: 5 })).toBeNull(); // nothing farther than the 15 ft now
  });
  it("toward: the cell nearest the target, strictly nearer than now", () => {
    expect(pickLeapCell(cells([[6, 5], [7, 5], [4, 5]]), { origin, toward: { gx: 12, gy: 5 }, gridDistanceFt: 5 })).toEqual({ gx: 7, gy: 5 });
    expect(pickLeapCell(cells([[4, 5], [5, 4]]), { origin, toward: { gx: 12, gy: 5 }, gridDistanceFt: 5 })).toBeNull();
  });
  it("is deterministic: equal scores break on the shorter jump, then the straighter jump, then the true distance, then grid position", () => {
    // (3,4), (3,5) and (3,6) are all 25 ft from the threat and a 10 ft jump; the straight jump goes first
    const pick = pickLeapCell(cells([[3, 6], [3, 4], [3, 5]]), { origin, awayFrom: { gx: 8, gy: 5 }, gridDistanceFt: 5 });
    expect(pick).toEqual({ gx: 3, gy: 5 });
    expect(pickLeapCell(cells([[3, 5], [3, 4], [3, 6]]), { origin, awayFrom: { gx: 8, gy: 5 }, gridDistanceFt: 5 })).toEqual(pick);
    // two equally straight, equally distant cells: the true distance, then grid position
    expect(pickLeapCell(cells([[3, 6], [3, 4]]), { origin, awayFrom: { gx: 8, gy: 5 }, gridDistanceFt: 5 })).toEqual({ gx: 3, gy: 4 });
    expect(pickLeapCell(cells([[3, 4], [3, 6]]), { origin, awayFrom: { gx: 8, gy: 5 }, gridDistanceFt: 5 })).toEqual({ gx: 3, gy: 4 });
  });
  it("no candidates, or neither a threat nor a target, gives null", () => {
    expect(pickLeapCell([], { origin, awayFrom: { gx: 8, gy: 5 }, gridDistanceFt: 5 })).toBeNull();
    expect(pickLeapCell(cells([[4, 5]]), { origin, gridDistanceFt: 5 })).toBeNull();
  });
});

describe("planLeapMove and walkLeapMove", () => {
  const simple = ({ id, gx, gy, disposition = -1, speed = 30, conditions = [] }) => ({
    id, name: id, isDefeated: false,
    token: {
      id: `tok-${id}`, x: gx * G, y: gy * G, disposition, width: 1, height: 1, elevation: 0,
      update: vi.fn(async function (c) { Object.assign(this, c); }),
      move: vi.fn(async function ({ action: _action, ...c }) { Object.assign(this, c); }),
    },
    actor: { type: "character", conditions, system: { movement: { speeds: { land: { value: speed } } } } },
  });
  const board = ({ me = {}, others = [], walls = [], regions = [] } = {}) => {
    const reactor = simple({ id: "me", gx: 10, gy: 10, disposition: 1, ...me });
    const attacker = simple({ id: "atk", gx: 14, gy: 10, disposition: -1 });
    const combatants = [reactor, attacker, ...others];
    const combat = {
      round: 2, turn: 1, combatants,
      scene: { id: "s", grid: { size: G, distance: 5 }, width: 40 * G, height: 40 * G, tokens: [], walls: { contents: walls }, regions },
      getFlag: () => undefined, setFlag: async () => {},
    };
    return { reactor, attacker, combat };
  };
  beforeEach(() => {
    globalThis.foundry = { utils: {} };
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
    globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, i18n: { format: (k) => k }, messages: { contents: [] }, combats: { contents: [] }, modules: { get: () => ({ version: "9.9.9" }) } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("leaps away from the threat, to the farthest cell within 15 ft at Speed 30", () => {
    const { reactor, attacker, combat } = board();
    const plan = planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: leapReachFeet(30) });
    expect(plan.cell).toEqual({ gx: 7, gy: 10 }); // three squares west: 15 ft, 35 ft from the attacker
  });
  it("at Speed 15 the Leap is 10 ft, two squares", () => {
    const { reactor, attacker, combat } = board({ me: { speed: 15 } });
    expect(planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: leapReachFeet(15) }).cell).toEqual({ gx: 8, gy: 10 });
  });
  it("a Speed below 15 has no Leap", () => {
    const { reactor, attacker, combat } = board({ me: { speed: 10 } });
    expect(planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: leapReachFeet(10) })).toBeNull();
  });
  it("leaps toward a target, nearest first, and never beyond maxFeet", () => {
    const { reactor, attacker, combat } = board();
    const plan = planLeapMove(combat, reactor, { toward: attacker, maxFeet: 10 });
    expect(plan.cell).toEqual({ gx: 12, gy: 10 }); // two squares east, the nearest cell within 10 ft
  });
  it("never lands in an occupied cell", () => {
    const blocker = simple({ id: "b", gx: 7, gy: 10, disposition: 1 });
    const { reactor, attacker, combat } = board({ others: [blocker] });
    expect(planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: 15 }).cell).not.toEqual({ gx: 7, gy: 10 });
  });
  it("never across a wall", () => {
    const wall = { c: [9 * G, 0, 9 * G, 40 * G], move: 20, sight: 20, door: 0, ds: 0, getFlag: () => undefined };
    const { reactor, attacker, combat } = board({ walls: [wall] });
    const plan = planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: 15 });
    expect(plan.cell.gx).toBeGreaterThanOrEqual(9); // the wall on the 8/9 boundary cuts the line to column 8 and below
  });
  it("a creature that is Immobilized, Grabbed or Restrained cannot Leap", () => {
    for (const slug of ["immobilized", "grabbed", "restrained"]) {
      const { reactor, attacker, combat } = board({ me: { conditions: [{ slug }] } });
      expect(planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: 15 })).toBeNull();
    }
  });
  it("returns null when no cell is legal", () => {
    const boxed = [];
    for (let dx = -3; dx <= 3; dx += 1) for (let dy = -3; dy <= 3; dy += 1) if (dx || dy) boxed.push(simple({ id: `b${dx}_${dy}`, gx: 10 + dx, gy: 10 + dy, disposition: 1 }));
    const { reactor, attacker, combat } = board({ others: boxed });
    expect(planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: 15 })).toBeNull();
  });
  it("the walker places the token on the cell with a scripted displace move and reports arrival", async () => {
    const { reactor, attacker, combat } = board();
    const plan = planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: 15 });
    expect(await walkLeapMove(combat, reactor, plan)).toBe(true);
    expect([reactor.token.x / G, reactor.token.y / G]).toEqual([7, 10]);
    expect(reactor.token.move).toHaveBeenCalledWith(expect.objectContaining({ x: 7 * G, y: 10 * G, action: "displace" }), { pf2edcScripted: true });
  });
  it("a failed placement reports false and leaves the token on its cell", async () => {
    const { reactor, attacker, combat } = board();
    const plan = planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: 15 });
    reactor.token.move = vi.fn(async () => { throw new Error("blocked"); });
    expect(await walkLeapMove(combat, reactor, plan)).toBe(false);
    expect([reactor.token.x / G, reactor.token.y / G]).toEqual([10, 10]);
  });
  it("no plan walks nowhere", async () => {
    const { reactor, combat } = board();
    expect(await walkLeapMove(combat, reactor, null)).toBe(false);
  });
});
