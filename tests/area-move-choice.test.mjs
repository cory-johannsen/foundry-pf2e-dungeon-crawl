// tests/area-move-choice.test.mjs
import { describe, it, expect } from "vitest";
import {
  AREA_MOVE_WEIGHTS,
  areaMoveOptionLabel,
  areaMoveSummary,
  chooseAreaMove,
  planPush,
  scoreAreaMove,
} from "../scripts/area-move.mjs";

// #1104: the AI picks Hurricane Blast's direction (away / clockwise /
// counterclockwise) by simulating each for every creature in the aura and
// scoring enemy vs. ally displacement; the ability is not offered when the
// best direction is not a net gain.

const G = 100;
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });
const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, token: { x: gx * G, y: gy * G, width: 1, height: 1 }, actor: {} });
const same = (a, b) => a.gx === b.gx && a.gy === b.gy;

/** A deps table for a hand-built layout: `dest[option][memberId]` is where each
 * option sends that member (absent = it cannot move), `hazards`, `friends` and
 * `aura` are cell lists the geometry predicates consult. */
function layoutDeps({ dest = {}, hazards = [], friends = [], aura = () => true, ranged = false, enemyIds = [] } = {}) {
  return {
    cellOf,
    isEnemy: (_source, member) => enemyIds.includes(member.id),
    destination: (option, _source, member) => dest[option]?.[member.id] ?? null,
    adjacentToFriendly: (cell) => friends.some((f) => Math.max(Math.abs(f.gx - cell.gx), Math.abs(f.gy - cell.gy)) <= 1),
    inAura: (cell) => aura(cell),
    isHazardCell: (cell) => hazards.some((h) => same(h, cell)),
    isRangedAttacker: () => ranged,
  };
}

const source = mk("src", 10, 10);

describe("scoreAreaMove (#1104)", () => {
  const e1 = mk("e1", 11, 10);
  const a1 = mk("a1", 9, 10);
  const move = (member, from, to, enemy) => ({ member, enemy, from, to });

  it("exposes its weights as named constants (the spec leaves the exact numbers open)", () => {
    expect(AREA_MOVE_WEIGHTS).toEqual({ enemyDisplaced: 3, enemyMovedRanged: 1, allyDisplaced: -3, allyMoved: -1 });
    expect(Object.isFrozen(AREA_MOVE_WEIGHTS)).toBe(true);
  });

  it("an enemy moved out of melee reach of the source's allies scores +3", () => {
    const deps = layoutDeps({ friends: [{ gx: 10, gy: 10 }] });
    expect(scoreAreaMove({ moves: [move(e1, { gx: 11, gy: 10 }, { gx: 15, gy: 10 }, true)], source, deps })).toBe(3);
  });

  it("an enemy moved out of the source's aura scores +3", () => {
    const deps = layoutDeps({ aura: (c) => c.gx <= 12 });
    expect(scoreAreaMove({ moves: [move(e1, { gx: 11, gy: 10 }, { gx: 14, gy: 10 }, true)], source, deps })).toBe(3);
  });

  it("an enemy moved into a hazard scores +3 (a hazard destination is positive for enemies)", () => {
    const deps = layoutDeps({ hazards: [{ gx: 13, gy: 10 }] });
    expect(scoreAreaMove({ moves: [move(e1, { gx: 11, gy: 10 }, { gx: 13, gy: 10 }, true)], source, deps })).toBe(3);
  });

  it("an enemy moved with no tactical gain scores 0, +1 while the source is a ranged attacker", () => {
    const m = [move(e1, { gx: 11, gy: 10 }, { gx: 12, gy: 10 }, true)];
    expect(scoreAreaMove({ moves: m, source, deps: layoutDeps() })).toBe(0);
    expect(scoreAreaMove({ moves: m, source, deps: layoutDeps({ ranged: true }) })).toBe(1);
  });

  it("the ranged bonus stacks on a displacement (3 + 1)", () => {
    const deps = layoutDeps({ friends: [{ gx: 10, gy: 10 }], ranged: true });
    expect(scoreAreaMove({ moves: [move(e1, { gx: 11, gy: 10 }, { gx: 15, gy: 10 }, true)], source, deps })).toBe(4);
  });

  it("an ally moved at all costs 1; moved the same way (out of aura, into a hazard, out of reach) costs 3 more", () => {
    const calm = [move(a1, { gx: 9, gy: 10 }, { gx: 8, gy: 10 }, false)];
    expect(scoreAreaMove({ moves: calm, source, deps: layoutDeps() })).toBe(-1);
    const hazard = [move(a1, { gx: 9, gy: 10 }, { gx: 8, gy: 10 }, false)];
    expect(scoreAreaMove({ moves: hazard, source, deps: layoutDeps({ hazards: [{ gx: 8, gy: 10 }] }) })).toBe(-4);
    const out = [move(a1, { gx: 9, gy: 10 }, { gx: 3, gy: 10 }, false)];
    expect(scoreAreaMove({ moves: out, source, deps: layoutDeps({ aura: (c) => c.gx >= 5 }) })).toBe(-4);
  });

  it("a member that does not actually move (blocked) contributes nothing", () => {
    const stay = [move(e1, { gx: 11, gy: 10 }, { gx: 11, gy: 10 }, true), move(a1, { gx: 9, gy: 10 }, { gx: 9, gy: 10 }, false)];
    expect(scoreAreaMove({ moves: stay, source, deps: layoutDeps({ ranged: true }) })).toBe(0);
  });
});

describe("chooseAreaMove (#1104)", () => {
  const OPTIONS = ["push", "orbit-cw", "orbit-ccw"];
  const e1 = mk("e1", 11, 10);
  const e2 = mk("e2", 11, 11);
  const e3 = mk("e3", 11, 9);
  const a1 = mk("a1", 9, 10);
  const run = (set, deps, extra = {}) => chooseAreaMove({ combat: {}, source, set, options: OPTIONS, feet: 20, deps, ...extra });

  it("away wins: pushing three engaged enemies out of reach beats orbiting them", () => {
    const deps = layoutDeps({
      enemyIds: ["e1", "e2", "e3"],
      friends: [{ gx: 10, gy: 10 }],
      dest: {
        push: { e1: { gx: 15, gy: 10 }, e2: { gx: 15, gy: 12 }, e3: { gx: 15, gy: 8 } },
        "orbit-cw": { e1: { gx: 11, gy: 11 }, e2: { gx: 10, gy: 11 }, e3: { gx: 12, gy: 9 } },
        "orbit-ccw": { e1: { gx: 11, gy: 9 }, e2: { gx: 12, gy: 11 }, e3: { gx: 10, gy: 9 } },
      },
    });
    const best = run([e1, e2, e3], deps);
    expect(best.option).toBe("push");
    expect(best.score).toBe(9);
    expect(best.moved).toEqual({ enemies: 3, allies: 0 });
  });

  it("orbit wins when pushing would shove an ally and the orbit moves only enemies", () => {
    const deps = layoutDeps({
      enemyIds: ["e1", "e2"],
      friends: [{ gx: 10, gy: 10 }],
      aura: (c) => c.gx <= 14,
      dest: {
        push: { e1: { gx: 15, gy: 10 }, a1: { gx: 3, gy: 10 } },
        "orbit-cw": { e1: { gx: 14, gy: 12 }, e2: { gx: 13, gy: 13 } },
      },
    });
    const best = run([e1, e2, a1], deps);
    expect(best.option).toBe("orbit-cw");
    expect(best.moved).toEqual({ enemies: 2, allies: 0 });
  });

  it("an option that moves two allies into trouble loses even though it moves an enemy", () => {
    const a2 = mk("a2", 9, 11);
    const deps = layoutDeps({
      enemyIds: ["e1"],
      friends: [{ gx: 10, gy: 10 }],
      hazards: [{ gx: 5, gy: 10 }, { gx: 5, gy: 11 }],
      dest: {
        push: { e1: { gx: 15, gy: 10 }, a1: { gx: 5, gy: 10 }, a2: { gx: 5, gy: 11 } },
        "orbit-ccw": { e1: { gx: 12, gy: 9 } },
      },
    });
    const best = run([e1, a1, a2], deps);
    expect(best.option).toBe("orbit-ccw");
  });

  it("is not offered (null) when every direction scores <= 0", () => {
    const deps = layoutDeps({
      enemyIds: ["e1"],
      dest: {
        push: { e1: { gx: 12, gy: 10 }, a1: { gx: 8, gy: 10 } },
        "orbit-cw": { a1: { gx: 9, gy: 11 } },
      },
    });
    expect(run([e1, a1], deps)).toBeNull();
  });

  it("is not offered when nobody would move at all, or the set is empty", () => {
    expect(run([e1], layoutDeps({ enemyIds: ["e1"] }))).toBeNull();
    expect(run([], layoutDeps())).toBeNull();
  });

  it("breaks a tie by the option order given (deterministic)", () => {
    const deps = layoutDeps({
      enemyIds: ["e1"],
      friends: [{ gx: 10, gy: 10 }],
      dest: { "orbit-cw": { e1: { gx: 15, gy: 15 } }, "orbit-ccw": { e1: { gx: 15, gy: 5 } } },
    });
    expect(run([e1], deps).option).toBe("orbit-cw");
    expect(chooseAreaMove({ combat: {}, source, set: [e1], options: ["orbit-ccw", "orbit-cw"], feet: 20, deps }).option).toBe("orbit-ccw");
  });

  it("never mutates tokens or the set while planning", () => {
    const set = [e1, a1];
    const before = JSON.stringify(set);
    run(set, layoutDeps({ enemyIds: ["e1"], friends: [{ gx: 10, gy: 10 }], dest: { push: { e1: { gx: 15, gy: 10 } } } }));
    expect(JSON.stringify(set)).toBe(before);
  });

  it("builds the candidate summary naming the choice and the counts", () => {
    const deps = layoutDeps({
      enemyIds: ["e1", "e2", "e3"],
      friends: [{ gx: 10, gy: 10 }],
      dest: { "orbit-cw": { e1: { gx: 15, gy: 15 }, e2: { gx: 15, gy: 16 }, e3: { gx: 15, gy: 17 }, a1: { gx: 9, gy: 12 } } },
    });
    const best = run([e1, e2, e3, a1], deps);
    expect(areaMoveSummary("Hurricane Blast", best)).toBe("Hurricane Blast: orbit clockwise, moves 3 enemies, 1 ally");
    expect(areaMoveSummary("Hurricane Blast", { option: "push", moved: { enemies: 1, allies: 0 } })).toBe("Hurricane Blast: push away, moves 1 enemy");
    expect(areaMoveOptionLabel("orbit-ccw")).toBe("orbit counterclockwise");
  });
});

describe("planPush / default destination planning (#1104)", () => {
  it("planPush returns the destination cell of the non-mutating push planner (or null when nothing moves)", () => {
    const calls = [];
    const planner = (src, member, squares) => { calls.push([src.id, member.id, squares]); return { cell: { gx: 15, gy: 10 }, steps: [] }; };
    expect(planPush({ source, member: mk("m", 11, 10), feet: 20, planner })).toEqual({ gx: 15, gy: 10 });
    expect(calls).toEqual([["src", "m", 20]]);
    expect(planPush({ source, member: mk("m", 11, 10), feet: 20, planner: () => null })).toBeNull();
  });

  it("the default destination of an orbit option comes from planOrbit's last step, with no token touched", () => {
    const target = mk("t", 12, 10);
    const ctx = {
      gridSize: G, gridFeet: 5, centerPx: { x: 1050, y: 1050 }, start: { gx: 12, gy: 10 },
      moverFootprint: { gw: 1, gh: 1 }, bounds: null, isBlocked: () => false, occupants: [],
    };
    const deps = {
      cellOf,
      isEnemy: () => true,
      context: () => ctx,
      adjacentToFriendly: () => true,
      inAura: (c) => c.gx <= 14,
      isHazardCell: () => false,
      isRangedAttacker: () => false,
      planPush: () => null,
      gridFeet: 5,
    };
    const before = JSON.stringify(target);
    const best = chooseAreaMove({ combat: {}, source, set: [target], options: ["orbit-cw"], feet: 20, deps });
    expect(JSON.stringify(target)).toBe(before);
    // Clockwise from (12,10) ends at (10,12); it leaves the friendly contact (all adjacent -> adjacent here), so no gain:
    expect(best).toBeNull();
    const depsOut = { ...deps, adjacentToFriendly: (c) => c.gx >= 12 && c.gy <= 10 };
    const gained = chooseAreaMove({ combat: {}, source, set: [target], options: ["orbit-cw"], feet: 20, deps: depsOut });
    expect(gained.option).toBe("orbit-cw");
    expect(gained.moved).toEqual({ enemies: 1, allies: 0 });
  });
});
