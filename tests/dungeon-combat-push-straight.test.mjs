// tests/dungeon-combat-push-straight.test.mjs
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  pushTokenAway,
  planPushDestination,
  applyPushOnHit,
  executeForcedMoveOutcome,
} from "../scripts/dungeon-combat.mjs";

// #1631: a push moves the target in a straight line directly away from the
// source (PF2e forced movement). pushTokenAway used to project from the anchor
// cells with a +1 sign default, so a target due east/north was pushed
// diagonally. Every pushTokenAway caller shares the fix.

const G = 100;
function makeCombatant({ id, gx, gy, disposition = -1 }) {
  return {
    id, name: id, isDefeated: false,
    token: {
      x: gx * G, y: gy * G, disposition, width: 1, height: 1,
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
const setup = (tx, ty, extra = []) => {
  const source = makeCombatant({ id: "s", gx: 5, gy: 5, disposition: 1 });
  const target = makeCombatant({ id: "t", gx: tx, gy: ty });
  return { source, target, combat: makeCombat([source, target, ...extra]) };
};

describe("pushTokenAway pushes directly away (#1631)", () => {
  it("a target due east stays on its row", async () => {
    const { source, target, combat } = setup(6, 5);
    await run(pushTokenAway(combat, source, target, 2));
    expect(at(target)).toEqual([8, 5]);
  });
  it("a target due north stays on its column", async () => {
    const { source, target, combat } = setup(5, 4);
    await run(pushTokenAway(combat, source, target, 2));
    expect(at(target)).toEqual([5, 2]);
  });
  it("a target due west and due south stay on their axis", async () => {
    const w = setup(4, 5);
    await run(pushTokenAway(w.combat, w.source, w.target, 1));
    expect(at(w.target)).toEqual([3, 5]);
    const s = setup(5, 6);
    await run(pushTokenAway(s.combat, s.source, s.target, 1));
    expect(at(s.target)).toEqual([5, 7]);
  });
  it("a true diagonal target goes along the diagonal (feet-priced: 20 ft is 3 squares)", async () => {
    const { source, target, combat } = setup(7, 7);
    await run(pushTokenAway(combat, source, target, 4));
    expect(at(target)).toEqual([10, 10]);
  });
  it("stops at an occupied cell and does not detour around it", async () => {
    const blocker = makeCombatant({ id: "b", gx: 8, gy: 5, disposition: 1 });
    const { source, target, combat } = setup(6, 5, [blocker]);
    await run(pushTokenAway(combat, source, target, 3));
    expect(at(target)).toEqual([7, 5]);
  });
  it("stops at a wall", async () => {
    const { source, target, combat } = setup(6, 5);
    combat.scene.walls.contents = [{ move: 20, door: 0, c: [8 * G, 5 * G, 8 * G, 6 * G] }];
    await run(pushTokenAway(combat, source, target, 4));
    expect(at(target)).toEqual([7, 5]);
  });
  it("planPushDestination plans the same straight cell without moving", () => {
    const { source, target, combat } = setup(6, 5);
    const plan = planPushDestination(combat, source, target, 2);
    expect(plan.cell).toEqual({ gx: 8, gy: 5 });
    expect(at(target)).toEqual([6, 5]);
  });
});

describe("pushTokenAway callers (#1631)", () => {
  it("applyPushOnHit's default push goes directly away", async () => {
    const { source, target, combat } = setup(6, 5);
    await run(applyPushOnHit(combat, source, target, { feet: 10 }, "success", 5));
    expect(at(target)).toEqual([8, 5]);
  });
  it("a non-straight forcedMove push (the WithSteps fallback) goes directly away", async () => {
    const { source, target, combat } = setup(5, 4);
    const text = await run(executeForcedMoveOutcome(combat, source, target, { op: "push", feet: 10 }));
    expect(at(target)).toEqual([5, 2]);
    expect(text).toContain("pushed 10 of 10 ft");
  });
});
