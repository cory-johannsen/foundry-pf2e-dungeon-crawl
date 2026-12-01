import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  pullTokenToward,
  moveTokenBy,
  pushTokenAway,
  executeForcedMoveOutcome,
} from "../scripts/dungeon-combat.mjs";

// #987: forced movement for the forcedMove save outcome (harness from
// dungeon-combat-move-overlap-diagnostic.test.mjs).

const G = 100;

function makeCombatant({ id, x, y, disposition = -1 }) {
  return {
    id,
    name: id,
    isDefeated: false,
    token: {
      x,
      y,
      disposition,
      width: 1,
      height: 1,
      update: vi.fn(async function (c) { Object.assign(this, c); }),
      move: vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); }),
    },
    actor: { system: { movement: { speeds: { land: { value: 30 } } } } },
  };
}

function makeCombat(combatants, { walls = [] } = {}) {
  return {
    round: 2,
    turn: 1,
    combatants,
    scene: { id: "s", grid: { size: G, distance: 5 }, tokens: [], walls: { contents: walls } },
    getFlag: () => undefined,
    setFlag: async () => {},
  };
}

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
    i18n: { format: (k) => k },
    messages: { contents: [] },
    combats: { contents: [] },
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

async function run(promise) {
  await vi.runAllTimersAsync();
  return promise;
}

describe("pullTokenToward / moveTokenBy (#987)", () => {
  it("pulls the target toward the source up to the given distance, stopping adjacent", async () => {
    const source = makeCombatant({ id: "s", x: 0, y: 0, disposition: 1 });
    const target = makeCombatant({ id: "t", x: 8 * G, y: 0 });
    const combat = makeCombat([source, target]);
    const result = await run(pullTokenToward(combat, source, target, 3));
    expect(result).toEqual({ movedSquares: 3 });
    expect(target.token.x).toBe(5 * G);
    // a long pull stops next to the source, never on it
    const far = await run(pullTokenToward(combat, source, target, 10));
    expect(far.movedSquares).toBe(4);
    expect(target.token.x).toBe(1 * G);
  });

  it("reports zero distance moved (not an error) when the pull is blocked immediately", async () => {
    const source = makeCombatant({ id: "s", x: 0, y: 0, disposition: 1 });
    const target = makeCombatant({ id: "t", x: 1 * G, y: 0 });
    const combat = makeCombat([source, target]);
    const result = await run(pullTokenToward(combat, source, target, 3));
    expect(result).toEqual({ movedSquares: 0 });
    expect(target.token.x).toBe(1 * G);
  });

  it("moveTokenBy moves a fixed direction and stops short when the way is occupied", async () => {
    const mover = makeCombatant({ id: "m", x: 2 * G, y: 2 * G });
    const blocker = makeCombatant({ id: "b", x: 2 * G, y: 4 * G, disposition: 1 });
    const combat = makeCombat([mover, blocker]);
    const result = await run(moveTokenBy(combat, mover, { dx: 0, dy: 1 }, 4));
    expect(result.movedSquares).toBeGreaterThan(0);
    expect(result.movedSquares).toBeLessThanOrEqual(4);
    expect(mover.token.y).not.toBe(4 * G);
    expect(await run(moveTokenBy(combat, mover, { dx: 0, dy: 0 }, 4))).toEqual({ movedSquares: 0 });
  });

  it("executeForcedMoveOutcome reports the feet actually moved, push and pull", async () => {
    const source = makeCombatant({ id: "s", x: 0, y: 0, disposition: 1 });
    const target = makeCombatant({ id: "t", x: 1 * G, y: 0 });
    const combat = makeCombat([source, target]);
    const pushed = await run(executeForcedMoveOutcome(combat, source, target, { kind: "forcedMove", op: "push", feet: 10, directionFrom: "source" }));
    expect(pushed).toBe("pushed 10 of 10 ft");
    expect(target.token.x).toBe(3 * G);
    const pulled = await run(executeForcedMoveOutcome(combat, source, target, { kind: "forcedMove", op: "pull", feet: 5, directionFrom: "source" }));
    expect(pulled).toBe("pulled 5 of 5 ft");
    const blocked = await run(executeForcedMoveOutcome(combat, source, { ...target, token: Object.assign(target.token, { x: 1 * G }) }, { kind: "forcedMove", op: "pull", feet: 5, directionFrom: "source" }));
    expect(blocked).toBe("pulled 0 of 5 ft (blocked)");
  });

  it("pushTokenAway is unchanged (regression)", async () => {
    const attacker = makeCombatant({ id: "a", x: 0, y: 0, disposition: 1 });
    const victim = makeCombatant({ id: "v", x: 1 * G, y: 0 });
    await run(pushTokenAway(makeCombat([attacker, victim]), attacker, victim, 1));
    expect(victim.token.x).toBe(2 * G);
  });
});
