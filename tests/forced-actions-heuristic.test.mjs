import { describe, it, expect, vi, afterEach } from "vitest";
import { playHeuristicTurn } from "../scripts/dungeon-combat.mjs";

// #3450: the heuristic (non-service) turn plans with the actions a dancing creature has left (forced-actions.mjs dancingActionsUsed reads the
// record's spend stamp for this exact round and turn). Same stand-ins as dungeon-combat-heuristic-turn-pacing.test.mjs.
const GRID = 100;
const MODULE_ID = "pf2e-dungeon-crawl";
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function scene({ used }) {
  globalThis.game = { combats: { has: () => true } };
  const record = used === null ? undefined : { source: "h", count: 2, kind: "stride", fraction: 0.5, spent: { stamp: "combat-1:2:1", spent: 2, used } };
  const mover = { id: "mover", isDefeated: false, token: { x: 0, y: 0, disposition: -1 }, actor: { getFlag: (m, k) => (m === MODULE_ID && k === "forcedActions" ? record : undefined) } };
  const target = { id: "target", isDefeated: false, token: { x: GRID * 6, y: 0, disposition: 1 } };
  const combat = { id: "combat-1", round: 2, turn: 1, combatant: mover, combatants: [mover, target], scene: { grid: { size: GRID, distance: 5 } }, nextTurn: vi.fn() };
  return { mover, target, combat };
}
const play = async (s) => {
  const move = vi.fn().mockResolvedValue("moved");
  const strike = vi.fn().mockResolvedValue(undefined);
  vi.useFakeTimers();
  const p = playHeuristicTurn(s.combat, s.mover, { move, strike });
  await vi.runAllTimersAsync();
  await p;
  return { move, strike };
};

describe("playHeuristicTurn with a dancing creature", () => {
  it("a creature with no dancing record plays its full turn (a move and a strike)", async () => {
    const s = scene({ used: null });
    const { move, strike } = await play(s);
    expect(move).toHaveBeenCalledOnce();
    expect(strike).toHaveBeenCalledOnce();
  });
  it("with 2 of its actions spent dancing it has 1 left: it moves (the target is out of reach) and does not strike", async () => {
    const s = scene({ used: 2 });
    const { move, strike } = await play(s);
    expect(move).toHaveBeenCalledOnce();
    expect(strike).not.toHaveBeenCalled();
    expect(s.combat.nextTurn).toHaveBeenCalled();
  });
  it("with all 3 spent dancing it does nothing more and the turn ends", async () => {
    const s = scene({ used: 3 });
    const { move, strike } = await play(s);
    expect(move).not.toHaveBeenCalled();
    expect(strike).not.toHaveBeenCalled();
    expect(s.combat.nextTurn).toHaveBeenCalled();
  });
});
