// #3610: the actionsTaken predicate and the reusable Tumble Through step.
// Live shapes: the creature log is the combat flag `{ current: Event[], previous: Event[] }`; the system action's callback outcome is the string
// "criticalSuccess" | "success" | "failure" | "criticalFailure"; the target's Reflex DC is `actor.getStatistic("reflex").dc.value` (a number);
// `system.attributes.speed.value` is a number of feet; walls are `combat.scene.walls.contents` with `c: [x1,y1,x2,y2]` and a `move` sense.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { actionsTaken, predicateProblems, PREDICATE_TYPES } from "../scripts/creature-events.mjs";
import { tumbleThroughStep, farSideSquare } from "../scripts/tumble-through.mjs";

const ev = (n, round = 2) => Array.from({ length: n }, (_, i) => ({ round, index: i, kind: i % 2 ? "move" : "strike", name: "x", targetIds: [], turnKey: `${round}:c1` }));

describe("actionsTaken", () => {
  it("counts this turn's actions only", () => {
    expect(actionsTaken({ current: ev(1), previous: ev(3, 1) }, { atLeast: 2 })).toBe(false);
    expect(actionsTaken({ current: ev(2), previous: [] }, { atLeast: 2 })).toBe(true);
    expect(actionsTaken({ current: ev(3), previous: [] }, { atLeast: 2 })).toBe(true);
    expect(actionsTaken({ current: [], previous: ev(5, 1) }, { atLeast: 2 })).toBe(false);
  });
  it("an unreadable log or predicate is false (closed world)", () => {
    expect(actionsTaken(null, { atLeast: 2 })).toBe(false);
    expect(actionsTaken({ current: "no" }, { atLeast: 1 })).toBe(false);
    expect(actionsTaken({ current: ev(5) }, {})).toBe(false);
  });
  it("is in the predicate vocabulary and validated", () => {
    expect(PREDICATE_TYPES).toContain("actionsTaken");
    expect(predicateProblems({ type: "actionsTaken", atLeast: 2 })).toEqual([]);
    expect(predicateProblems({ type: "actionsTaken" })).not.toEqual([]);
    expect(predicateProblems({ type: "actionsTaken", atLeast: 0 })).not.toEqual([]);
    expect(predicateProblems({ type: "actionsTaken", atLeast: 1.5 })).not.toEqual([]);
    expect(predicateProblems({ type: "actionsTaken", atLeast: "2" })).not.toEqual([]);
    expect(predicateProblems({ type: "actionsTaken", atLeast: 2, extra: 1 })).not.toEqual([]);
  });
});

describe("tumbleThroughStep", () => {
  const target = (dc = 18) => ({ id: "t", actor: { getStatistic: (s) => (s === "reflex" ? { dc: { value: dc } } : null) }, token: {} });
  it("passes the target's Reflex DC explicitly and maps the degrees", async () => {
    for (const [outcome, success] of [["criticalSuccess", true], ["success", true], ["failure", false], ["criticalFailure", false]]) {
      const runCheck = vi.fn(async () => outcome);
      const r = await tumbleThroughStep({}, { id: "k" }, target(21), { runCheck });
      expect(r).toEqual({ degree: outcome, success });
      expect(runCheck).toHaveBeenCalledWith("tumbleThrough", { id: "k" }, expect.anything(), { dc: 21 });
    }
  });
  it("a null outcome (timeout) or a throwing check is null; an unreadable DC passes null", async () => {
    expect(await tumbleThroughStep({}, { id: "k" }, target(), { runCheck: async () => null })).toBeNull();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await tumbleThroughStep({}, { id: "k" }, target(), { runCheck: async () => { throw new Error("x"); } })).toBeNull();
    err.mockRestore();
    const runCheck = vi.fn(async () => "success");
    await tumbleThroughStep({}, { id: "k" }, { id: "t", actor: { getStatistic: () => null } }, { runCheck });
    expect(runCheck.mock.calls[0][3]).toEqual({ dc: null });
  });
});

describe("farSideSquare", () => {
  const G = 100;
  beforeAll(() => { globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0 }, WALL_DOOR_TYPES: { NONE: 0 }, WALL_DOOR_STATES: { OPEN: 1 } }; }); // the wall predicate reads Foundry's CONST
  afterAll(() => { delete globalThis.CONST; });
  const tok = (gx, gy) => ({ x: gx * G, y: gy * G, width: 1, height: 1 });
  const cmb = (id, gx, gy, extra = {}) => ({ id, isDefeated: false, token: tok(gx, gy), actor: { system: { attributes: { speed: { value: 25 } } } }, ...extra });
  const sceneOf = (walls = []) => ({ grid: { size: G, distance: 5 }, width: 2000, height: 2000, walls: { contents: walls } });
  const krellAt = (gx, gy) => cmb("k", gx, gy);
  it("is the square on the far side of the target, within Speed", () => {
    const k = krellAt(1, 5), t = cmb("t", 2, 5);
    const combat = { scene: sceneOf(), combatants: [k, t] };
    const sq = farSideSquare(combat, k, t);
    expect(sq.x / G).toBe(3);
    expect([4, 5, 6]).toContain(sq.y / G);
  });
  it("skips an occupied square and a walled-off one, and is null when none is free or in reach", () => {
    const k = krellAt(1, 5), t = cmb("t", 2, 5);
    const blockers = [3, 4, 5, 6].flatMap((_, i) => []).concat([cmb("a", 3, 4), cmb("b", 3, 5), cmb("c", 3, 6)]);
    expect(farSideSquare({ scene: sceneOf(), combatants: [k, t, ...blockers] }, k, t)).toBeNull();
    const wall = { move: 20, door: 0, ds: 0, c: [3 * G, 4 * G, 3 * G, 7 * G] }; // closes the east side of the target's column
    expect(farSideSquare({ scene: sceneOf([wall]), combatants: [k, t] }, k, t)).toBeNull();
    const lowWall = { move: 20, door: 0, ds: 0, c: [3 * G, 6 * G, 3 * G, 7 * G] }; // closes only the edge into (3,6)
    const open = farSideSquare({ scene: sceneOf([lowWall]), combatants: [k, t, cmb("a", 3, 4)] }, k, t);
    expect(open).toEqual({ x: 3 * G, y: 5 * G }); // (3,4) is taken and (3,6) is walled off
    const midWall = { move: 20, door: 0, ds: 0, c: [3 * G, 5 * G, 3 * G, 6 * G] }; // closes (3,5) and, by the conservative diagonal rule, the two diagonals too
    expect(farSideSquare({ scene: sceneOf([midWall]), combatants: [k, t] }, k, t)).toBeNull();
    const slow = { ...k, actor: { system: { attributes: { speed: { value: 5 } } } } };
    const far = krellAt(0, 5);
    expect(farSideSquare({ scene: sceneOf(), combatants: [{ ...far, actor: slow.actor }, t] }, { ...far, actor: slow.actor }, t)).toBeNull(); // two squares away at 5 ft Speed
  });
  it("#3610 (live): a live NPC has only the prepared system.movement.speeds.land.value, no attributes.speed", () => {
    const live = (feet) => ({ system: { attributes: {}, movement: { speeds: { land: { value: feet, type: "land" } } } } });
    const t = cmb("t", 2, 5);
    const k = { ...krellAt(1, 5), actor: live(25) };
    expect(farSideSquare({ scene: sceneOf(), combatants: [k, t] }, k, t)).not.toBeNull();
    const far = { ...krellAt(0, 5), actor: live(5) };
    expect(farSideSquare({ scene: sceneOf(), combatants: [far, t] }, far, t)).toBeNull();
  });
  it("a defeated creature does not block, the mover's own square is free, and unreadable inputs are null", () => {
    const k = krellAt(1, 5), t = cmb("t", 2, 5);
    const dead = cmb("d", 3, 5, { isDefeated: true });
    expect(farSideSquare({ scene: sceneOf(), combatants: [k, t, dead, cmb("a", 3, 4), cmb("c", 3, 6)] }, k, t)).toEqual({ x: 3 * G, y: 5 * G });
    expect(farSideSquare({ scene: sceneOf(), combatants: [k, t] }, { id: "k" }, t)).toBeNull();
    expect(farSideSquare({ scene: sceneOf(), combatants: [k, t] }, k, cmb("t2", 1, 5))).toBeNull(); // same square: no direction
    expect(farSideSquare(null, k, t)).toBeNull();
  });
  it("a diagonal approach places on the diagonal side", () => {
    const k = krellAt(1, 1), t = cmb("t", 2, 2);
    const sq = farSideSquare({ scene: sceneOf(), combatants: [k, t] }, k, t);
    expect(sq.x / G).toBeGreaterThanOrEqual(2);
    expect(sq.y / G).toBeGreaterThanOrEqual(2);
    expect(`${sq.x},${sq.y}`).not.toBe(`${2 * G},${2 * G}`);
  });
});
