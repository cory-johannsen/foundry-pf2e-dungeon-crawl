// #4459: the forced-route seam in planNpcMove, through the REAL planner helpers (movementBlockedEdges, buildMoverCellCost, otherCombatantFootprints, findPath's stepLegal) on the shared feat-execution fixture:
// a combat of tokens in grid squares (G = 100), hostile Large 2x2 segments, a speed-60 (12 squares) mover. Cells are { gx, gy } here (the hooks convert { col, row }).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { planNpcMove } from "../scripts/dungeon-combat.mjs";
import { forcedRouteDeps } from "../scripts/combat-leaves-4.mjs";

import { validateMoveSaveTable, moveSaveDescriptor, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { setRoute, clearRoute, clearRoutesOfCombat, routeFor, noteForcedRouteTurn, forcedWalkFor } from "../scripts/scratch-forced-route.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const itemFor = (hash) => { const f = slice.find((s) => s.descriptionHash === hash); return Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null }); };
const HEAVY_STRIDE = "0d3f871c774d6f"; // Medium and smaller may pass through
const DEVOUR_ALL = "065811d756f270"; // passes through any creature
const creature = (id, gx, gy, size, cells, disposition = 1) => {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.actor.system.traits.size.value = size;
  c.token.width = cells;
  c.token.height = cells;
  return c;
};
const cellsOf = (...pairs) => pairs.map(([gx, gy]) => ({ gx, gy }));

/** mover at (1,1); Large 2x2 segments at (3,0) and (5,0) (each fills x..x+1, 0..1); a far target at (10,2). */
function board(hash, { speed = 60, extra = [] } = {}) {
  const item = itemFor(hash);
  const mover = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, action: [item], speed });
  mover.actor.system.movement.speeds = { land: { value: speed }, fly: { value: speed }, swim: { value: speed } };
  const segA = creature("segA", 3, 0, "lg", 2);
  const segB = creature("segB", 5, 0, "lg", 2);
  const far = creature("far", 10, 2, "med", 1);
  const combat = makeCombat(mover, [segA, segB, far, ...extra], { picks: [], width: 16, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = 4 * G;
  combat.turns = [mover, segA, segB, far, ...extra];
  const descriptor = moveSaveDescriptor(mover, item);
  const plan = () => planNpcMove(combat, mover, descriptor, "approach", far);
  return { mover, combat, plan, far, segA, segB };
}
const PLANNER_STEPS = cellsOf([2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [8, 0], [9, 1]); // recorded by running this board against the planner BEFORE the seam existed
const THROUGH = cellsOf([2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 1]); // across both Large segments
const stepsOf = (planned) => planned.walk.waypoint.steps;

beforeEach(() => { installGlobals(); setMoveSaveTable(entries); clearRoutesOfCombat("combat-1"); });
afterEach(() => { setMoveSaveTable(null); clearRoutesOfCombat("combat-1"); vi.restoreAllMocks(); });

describe("planNpcMove with a forced route (the real planner helpers)", () => {
  it("a mover that may pass any creature crosses both Large segments along exactly the given cells", () => {
    const b = board(DEVOUR_ALL);
    setRoute("combat-1", "npc", THROUGH);
    const planned = b.plan();
    expect(planned).toMatchObject({ ok: true, kind: "move" });
    expect(stepsOf(planned)).toEqual(THROUGH);
    expect(planned.walk.waypoint.cell).toEqual({ gx: 7, gy: 1 });
    expect(planned.walk.forced).toBe(true);
  });
  it("Heavy Stride (Medium and smaller only) is refused across two Large segments: RAW is preserved", () => {
    const b = board(HEAVY_STRIDE);
    setRoute("combat-1", "npc", THROUGH);
    const planned = b.plan();
    expect(planned).toMatchObject({ ok: false, reason: "no-route" });
  });
  it("planning twice gives the same steps (the route is not consumed)", () => {
    const b = board(DEVOUR_ALL);
    setRoute("combat-1", "npc", THROUGH);
    expect(stepsOf(b.plan())).toEqual(stepsOf(b.plan()));
    expect(routeFor("combat-1", "npc")).toEqual(THROUGH);
  });
  it("another combatant's rule, or none, leaves the planner's own walk (no forced flag)", () => {
    const b = board(DEVOUR_ALL);
    setRoute("combat-1", "someone-else", THROUGH);
    const planned = b.plan();
    expect(planned.ok).toBe(true);
    expect(planned.walk.forced).toBeUndefined();
  });
  it("the path-set re-route of #4461 leaves a forced walk alone", () => {
    const b = board(DEVOUR_ALL);
    setRoute("combat-1", "npc", cellsOf([2, 2], [3, 2], [4, 2]));
    expect(stepsOf(b.plan())).toEqual(cellsOf([2, 2], [3, 2], [4, 2]));
  });
});

describe("forcedWalkFor refusals (each names its reason and nothing moves)", () => {
  it.each([
    ["the first cell is not adjacent to the mover", cellsOf([3, 1]), /first cell is not adjacent/],
    ["a gap between two cells", cellsOf([2, 1], [4, 1]), /cell 2 is not adjacent to cell 1/],
    ["a repeat of the mover's own cell", cellsOf([1, 1]), /first cell is not adjacent/],
    ["a route above the move budget", cellsOf([2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 1], [8, 1], [9, 1], [10, 1], [11, 1], [12, 1], [13, 1], [14, 1]), /more than the move budget \(12\)/],
    ["a last cell on a creature", cellsOf([2, 1], [3, 1], [4, 1], [5, 1], [6, 1]), /last cell is occupied/],
  ])("%s", async (_n, cells, re) => {
    const b = board(DEVOUR_ALL);
    setRoute("combat-1", "npc", cells);
    const walk = forcedWalkFor(b.combat, b.mover, { budget: { squares: 12, mode: "land" }, passThroughHostiles: true, deps: forcedRouteDeps() });
    expect(walk).toMatchObject({ status: "no-route", path: null, waypoint: null });
    expect(walk.forcedReason).toMatch(re);
    expect(b.mover.token.x).toBe(1 * G); // nothing moved
    expect(b.plan()).toMatchObject({ ok: false, reason: "no-route" });
  });
  it("a step off the scene refuses", () => {
    const b = board(DEVOUR_ALL);
    b.mover.token.x = 0;
    setRoute("combat-1", "npc", cellsOf([0, 0], [-1, 0]));
    const walk = forcedWalkFor(b.combat, b.mover, { budget: { squares: 12, mode: "land" }, passThroughHostiles: true, deps: forcedRouteDeps() });
    expect(walk).toMatchObject({ status: "no-route" });
    expect(walk.forcedReason).toMatch(/blocked/);
  });
  it("impassable terrain on a cell refuses; difficult terrain counts against the budget (the planner's terrain cost, injected here)", () => {
    const b = board(DEVOUR_ALL);
    const withCost = (cost) => ({ ...forcedRouteDeps(), buildMoverCellCost: () => cost });
    setRoute("combat-1", "npc", cellsOf([2, 2], [3, 2], [4, 2])); // under the Large segments, free cells
    const opts = (cost, squares = 12) => ({ budget: { squares, mode: "land" }, passThroughHostiles: true, deps: withCost(cost) });
    const wall = forcedWalkFor(b.combat, b.mover, opts((cell) => (cell.gx === 3 ? Infinity : 1)));
    expect(wall).toMatchObject({ status: "no-route" });
    expect(wall.forcedReason).toMatch(/impassable terrain/);
    expect(forcedWalkFor(b.combat, b.mover, opts((cell) => (cell.gx === 3 ? 2 : 1), 4))).toMatchObject({ status: "ok" }); // 1 + 2 + 1 = 4
    expect(forcedWalkFor(b.combat, b.mover, opts((cell) => (cell.gx === 3 ? 2 : 1), 3)).forcedReason).toMatch(/more than the move budget \(3\)/);
  });
  it("an ally on a MIDDLE cell is allowed; the same ally on the LAST cell refuses", async () => {
    const ally = creature("ally", 3, 3, "med", 1, -1);
    const b = board(DEVOUR_ALL, { extra: [ally] });
    setRoute("combat-1", "npc", cellsOf([2, 2], [3, 3], [4, 3]));
    expect(stepsOf(b.plan())).toEqual(cellsOf([2, 2], [3, 3], [4, 3]));
    setRoute("combat-1", "npc", cellsOf([2, 2], [3, 3]));
    expect(b.plan()).toMatchObject({ ok: false, reason: "no-route" });
  });
  it("a mover that moved since the route was set (the first cell is no longer adjacent) is refused, never a partial walk", () => {
    const b = board(DEVOUR_ALL);
    setRoute("combat-1", "npc", THROUGH);
    b.mover.token.x = 8 * G;
    expect(b.plan()).toMatchObject({ ok: false, reason: "no-route" });
  });
});

describe("planNpcMove with no forced route is what it was (#4459 pin)", () => {
  it("the planner's own walk for the board, recorded from the code before the seam", () => {
    const planned = board(DEVOUR_ALL).plan();
    expect(planned.ok).toBe(true);
    expect(planned.walk.forced).toBeUndefined();
    expect(planned.walk.waypoint.steps).toEqual(PLANNER_STEPS);
  });
});

describe("the store and its lifetime", () => {
  it("setRoute replaces, clearRoute reports, clearRoutesOfCombat removes only that combat", () => {
    setRoute("combat-1", "a", cellsOf([1, 1]));
    setRoute("combat-1", "a", cellsOf([2, 2]));
    setRoute("combat-2", "a", cellsOf([3, 3]));
    expect(routeFor("combat-1", "a")).toEqual(cellsOf([2, 2]));
    expect(clearRoute("combat-1", "a")).toBe(true);
    expect(clearRoute("combat-1", "a")).toBe(false);
    clearRoutesOfCombat("combat-2");
    expect(routeFor("combat-2", "a")).toBeNull();
  });
  it("the stored route is a copy of the cells given", () => {
    const cells = cellsOf([1, 1]);
    setRoute("combat-1", "a", cells);
    cells[0].gx = 9;
    expect(routeFor("combat-1", "a")).toEqual(cellsOf([1, 1]));
  });
  it("noteForcedRouteTurn keeps a route while the mover is current and when set before its turn, and drops it once the turn has passed", () => {
    const turn = (current) => ({ id: "combat-1", combatant: current ? { id: current } : null });
    setRoute("combat-1", "m", cellsOf([1, 1]));
    noteForcedRouteTurn(turn("other")); // set before the mover's turn: survives
    expect(routeFor("combat-1", "m")).not.toBeNull();
    noteForcedRouteTurn(turn("m")); // the mover's turn
    expect(routeFor("combat-1", "m")).not.toBeNull();
    noteForcedRouteTurn(turn("m"));
    expect(routeFor("combat-1", "m")).not.toBeNull();
    noteForcedRouteTurn(turn("other")); // the turn passed
    expect(routeFor("combat-1", "m")).toBeNull();
  });
  it("noteForcedRouteTurn ignores another combat and never throws on a bad argument", () => {
    setRoute("combat-1", "m", cellsOf([1, 1]));
    noteForcedRouteTurn({ id: "combat-9", combatant: { id: "m" } });
    noteForcedRouteTurn({ id: "combat-9", combatant: { id: "x" } });
    expect(routeFor("combat-1", "m")).not.toBeNull();
    expect(() => noteForcedRouteTurn(null)).not.toThrow();
    expect(() => noteForcedRouteTurn({})).not.toThrow();
  });
});
