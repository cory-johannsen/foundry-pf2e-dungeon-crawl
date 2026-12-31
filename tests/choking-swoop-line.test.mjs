import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { validateMoveSaveTable, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #4461: Choking Swoop "Each breathing creature it passes through must attempt a Fortitude save": every creature on the line saves, Large Ogres included.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const itemOf = (name, holder) => { const f = slice.find((s) => s.name === name && s.actor === holder); return Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) }); };
const withSave = (c, degree, type = "fortitude") => { c.actor.saves = { [type]: { roll: vi.fn(async () => ({ degreeOfSuccess: degree })) } }; return c; };
const foe = (id, gx, gy, size = "lg", cells = 2) => { const c = makeCombatant({ id, gx, gy, disposition: 1 }); c.actor.system.traits.size.value = size; c.token.width = cells; c.token.height = cells; c.token.elevation = 0; return c; };
const candidate = (targetId) => ({ itemId: "ab1", posture: "approach", targetId, cost: 3 });
function setup(item, foes, { speed = 60, rows = 12, gy = 5 } = {}) {
  const mover = makeCombatant({ id: "npc", gx: 1, gy, disposition: -1, action: [item], speed });
  mover.actor.system.movement.speeds = { land: { value: speed }, fly: { value: speed } };
  const combat = makeCombat(mover, foes, { picks: [], width: 30, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = rows * G;
  combat.turns = [mover, ...foes];
  return { mover, combat };
}
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  setMoveSaveTable(entries);
});
afterEach(() => { setMoveSaveTable(null); });

describe("Choking Swoop saves every creature on the line (#4461)", () => {
  const swoop = () => itemOf("Choking Swoop", "Smoke Creeper");
  it("two Large Ogres on the row and a farther target: both Ogres save (the planner's equal-length diagonal route crossed neither)", async () => {
    const a = withSave(foe("a", 6, 5), 1), b = withSave(foe("b", 11, 5), 1), far = withSave(foe("far", 22, 5), 1);
    const { mover, combat } = setup(swoop(), [a, b, far]);
    const r = await executeNpcMoveCandidate(combat, mover, candidate("far"));
    expect(r.performed).toBe(true);
    expect(a.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(b.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(far.actor.saves.fortitude.roll).not.toHaveBeenCalled(); // the walk stops short of it
  });
  it("the near Ogre is the target: the walk ends beside it and nothing beyond is rolled", async () => {
    const a = withSave(foe("a", 6, 5), 1), b = withSave(foe("b", 11, 5), 1);
    const { mover, combat } = setup(swoop(), [a, b]);
    await executeNpcMoveCandidate(combat, mover, candidate("a"));
    expect(b.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });
  it("three Medium creatures on the row and a farther target: all three save", async () => {
    const a = withSave(foe("a", 5, 5, "med", 1), 1), b = withSave(foe("b", 8, 5, "med", 1), 1), c = withSave(foe("c", 12, 5, "med", 1), 1), far = withSave(foe("far", 25, 5, "med", 1), 1);
    const { mover, combat } = setup(swoop(), [a, b, c, far]);
    await executeNpcMoveCandidate(combat, mover, candidate("far"));
    expect([a, b, c].map((x) => x.actor.saves.fortitude.roll.mock.calls.length)).toEqual([1, 1, 1]);
  });
  it("a creature only the planner's own route crosses (the straight line has none) still saves: the better of the two routes is kept", async () => {
    const onRoute = withSave(foe("onRoute", 4, 2, "med", 1), 1), target = withSave(foe("target", 11, 5, "med", 1), 1);
    const { mover, combat } = setup(swoop(), [onRoute, target]);
    await executeNpcMoveCandidate(combat, mover, candidate("target"));
    expect(onRoute.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });
  it("a route with no creature on it still plans (nothing to pass through: the planner's own route is kept)", async () => {
    const off = withSave(foe("off", 8, 1), 1), far = withSave(foe("far", 25, 5, "med", 1), 1);
    const { mover, combat } = setup(swoop(), [off, far]);
    const r = await executeNpcMoveCandidate(combat, mover, candidate("far"));
    expect(r.performed).toBe(true);
  });
});

import { routeThroughMost } from "../scripts/move-save-route.mjs";
describe("routeThroughMost", () => {
  const w = (status, n, waypoint = {}) => ({ status, waypoint, n });
  const count = (x) => x.n;
  it("takes the walk entering more creatures; a tie keeps the first (the planner's own)", () => {
    const first = w("ok", 1), second = w("ok", 3), tie = w("ok", 3);
    expect(routeThroughMost([first, second], count)).toBe(second);
    expect(routeThroughMost([second, tie], count)).toBe(second);
  });
  it("skips a walk that is not ok or has no waypoint; none ok -> null; a counter that throws counts as 0", () => {
    expect(routeThroughMost([w("blocked", 9), w("ok", 1, null)], count)).toBeNull();
    const good = w("ok", 1);
    expect(routeThroughMost([w("blocked", 9), good], count)).toBe(good);
    const boom = w("ok", 5);
    expect(routeThroughMost([boom, good], (x) => { if (x === boom) throw new Error("x"); return x.n; })).toBe(good);
  });
});
