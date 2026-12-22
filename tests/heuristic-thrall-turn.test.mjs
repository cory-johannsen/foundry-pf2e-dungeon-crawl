import { describe, it, expect, vi, beforeEach } from "vitest";
import { combatant, combatOf, M } from "./helpers/controlled-fixture.mjs";

// #3531: the real playHeuristicTurn with the thrall filter's verdict scripted (the filter itself is covered in controlled-creature-turn.test.mjs).
const verdict = { allowed: true };
vi.mock("../scripts/controlled-creature-turn.mjs", async (orig) => ({ ...(await orig()), heuristicThrallOrders: vi.fn(() => verdict.allowed) }));
const { playHeuristicTurn } = await import("../scripts/dungeon-combat.mjs");
const { heuristicThrallOrders } = await import("../scripts/controlled-creature-turn.mjs");

let round = 500;
function world({ distance = 3, thrall = true } = {}) {
  const S = combatant("S", { disposition: -1 }); // the controller
  const T = combatant("T", { disposition: -1 }); // the thrall (live: an unlinked token whose actor is its own)
  const P = combatant("P", { disposition: 1 });
  T.token.x = 0; T.token.y = 0; P.token.x = distance * 100; P.token.y = 0; S.token.x = 900; S.token.y = 900;
  const combat = combatOf([S, T, P], { round: (round += 1) });
  combat.scene = { grid: { size: 100, distance: 5 } };
  combat.nextTurn = vi.fn(async () => { combat.combatant = null; });
  combat.combatant = T;
  if (thrall) T.flags[M].controlled = { controllerId: "S", key: "spectral-corruption", kind: "untilEndOfNextTurn", startRound: 1, startTurn: 0, resave: null, conditionAdded: true, armed: false };
  return { S, T, P, combat };
}
beforeEach(() => {
  verdict.allowed = true;
  heuristicThrallOrders.mockClear();
  globalThis.game = { combats: { has: () => true }, user: { isGM: true }, settings: { get: () => "" } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s) } };
});
const run = (combat, T, over) => playHeuristicTurn(combat, T, { delayMs: 0, ...over });

describe("playHeuristicTurn thrall filter (#3531)", () => {
  it("a refused Stride is not played; with nothing else done the turn ends once with one card", async () => {
    verdict.allowed = false;
    const { T, P, combat } = world();
    const move = vi.fn(async () => "moved");
    const strike = vi.fn(async () => null);
    await run(combat, T, { move, strike });
    expect(heuristicThrallOrders).toHaveBeenCalledWith(combat, T, expect.objectContaining({ id: P.id }));
    expect(move).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toMatch(/refuses an obviously self-destructive order/);
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
  });
  it("a refused Stride where the Strike still lands: the Strike plays, no card, one nextTurn", async () => {
    verdict.allowed = false;
    const { T, combat } = world();
    const strike = vi.fn(async () => ({ hit: true }));
    await run(combat, T, { move: vi.fn(), strike });
    expect(strike).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
  });
  it("an adjacent thrall never evaluates the move and Strikes as before", async () => {
    verdict.allowed = false;
    const { T, combat } = world({ distance: 1 });
    const strike = vi.fn(async () => ({ hit: true }));
    await run(combat, T, { move: vi.fn(), strike });
    expect(heuristicThrallOrders).not.toHaveBeenCalled();
    expect(strike).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
  it("an allowed Stride plays as before", async () => {
    const { T, combat } = world();
    const move = vi.fn(async () => "moved");
    await run(combat, T, { move, strike: vi.fn(async () => ({ hit: true })) });
    expect(move).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
  });
});
