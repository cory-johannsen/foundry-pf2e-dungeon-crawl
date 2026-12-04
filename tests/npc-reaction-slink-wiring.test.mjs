import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  collectEscapeMoveOptions,
  executeInvokingReaction,
  resolveProximityTurnReactions,
  runProximityTurnReactions,
  strideByPosture,
} from "../scripts/dungeon-combat.mjs";
import { reactionDefById } from "../scripts/npc-reactions.mjs";
import { installStubs, creature, makeCombat, GRID, FT, SLINK_HTML } from "./helpers/reaction-wiring-stubs.mjs";

// #1422: Slink (viper) -- offered when a creature ends its turn or a Stride
// adjacent to the viper; retreats up to 10 ft to a square > 5 ft from every
// foe without triggering reactions; spends the reaction only when it moved.

const viper = (id, x, y, over = {}) => creature(id, x, y, { reactions: [["Slink", SLINK_HTML]], ...over });
const pc = (id, x, y) => creature(id, x, y, { disposition: -1 });
const collect = (combat, subject, trigger = "proximityEndTurn") =>
  collectEscapeMoveOptions(combat, subject, { trigger }, GRID, FT);
const endTurn = (combat, subject) => resolveProximityTurnReactions(combat, subject, { trigger: "proximityEndTurn" });

describe("collectEscapeMoveOptions", () => {
  beforeEach(installStubs);

  it("offers Slink to an adjacent agent-controlled viper on end of turn", () => {
    const v = viper("v", 5, 5);
    const subject = pc("pc", 6, 5);
    const opts = collect(makeCombat([v, subject]), subject);
    expect(opts).toHaveLength(1);
    expect(opts[0].reactor.id).toBe("v");
    expect(opts[0].def.id).toBe("slink");
    expect(opts[0].def.kind).toBe("escapeMove");
    expect(opts[0].ctx.subject).toBe(subject);
  });

  it("offers it for a diagonal neighbour and for a creature in the viper's own space", () => {
    const v = viper("v", 5, 5);
    for (const [x, y] of [[6, 6], [5, 5]]) {
      const subject = pc("pc", x, y);
      expect(collect(makeCombat([v, subject]), subject)).toHaveLength(1);
    }
  });

  it("does not offer a non-adjacent viper", () => {
    const v = viper("v", 5, 5);
    const subject = pc("pc", 7, 5);
    expect(collect(makeCombat([v, subject]), subject)).toEqual([]);
  });

  it("does not offer a defeated, reaction-spent or player-controlled viper", () => {
    const subject = pc("pc", 6, 5);
    expect(collect(makeCombat([viper("v", 5, 5, { defeated: true }), subject]), subject)).toEqual([]);
    expect(collect(makeCombat([viper("v", 5, 5, { agent: false }), subject]), subject)).toEqual([]);
    const spent = viper("v", 5, 5);
    const combat = makeCombat([spent, subject]);
    combat.flags.reactionUsed = { v: 2 };
    expect(collect(combat, subject)).toEqual([]);
  });

  it("ignores same-side creatures, other triggers and non-Slink reactors", () => {
    const v = viper("v", 5, 5);
    const ally = creature("ally", 6, 5, { disposition: 1 });
    expect(collect(makeCombat([v, ally]), ally)).toEqual([]);
    const subject = pc("pc", 6, 5);
    expect(collect(makeCombat([v, subject]), subject, "proximityStartTurn")).toEqual([]);
    const plain = creature("plain", 5, 5);
    expect(collect(makeCombat([plain, subject]), subject)).toEqual([]);
  });

  it("does not offer a viper that cannot see the subject", () => {
    const v = viper("v", 5, 5);
    const subject = pc("pc", 6, 5);
    const walls = [{ c: [600, 0, 600, 1000], door: 0, ds: 0, move: 20 }];
    expect(collect(makeCombat([v, subject], { walls }), subject)).toEqual([]);
  });

  it("does not offer a burrowed viper", () => {
    const v = viper("v", 5, 5);
    v.token.flags.burrowed = { depthFeet: 10, round: 1 };
    const subject = pc("pc", 6, 5);
    expect(collect(makeCombat([v, subject]), subject)).toEqual([]);
  });

  it("honors skipReactorIds", () => {
    const v = viper("v", 5, 5);
    const subject = pc("pc", 6, 5);
    expect(collectEscapeMoveOptions(makeCombat([v, subject]), subject, { trigger: "proximityEndTurn", skipReactorIds: new Set(["v"]) }, GRID, FT)).toEqual([]);
  });
});

describe("Slink resolution", () => {
  beforeEach(installStubs);

  it("an adjacent viper slinks away on a turn end and spends its reaction", async () => {
    const v = viper("v", 8, 8);
    const subject = pc("pc", 9, 8);
    const combat = makeCombat([v, subject]);
    await endTurn(combat, subject);
    const cheb = Math.max(Math.abs(v.token.x - subject.token.x), Math.abs(v.token.y - subject.token.y)) / GRID;
    expect(cheb).toBeGreaterThan(1); // more than 5 ft from the foe
    expect(v.token.x !== 800 || v.token.y !== 800).toBe(true);
    expect(combat.flags.reactionUsed).toEqual({ v: 2 });
  });

  it("a Stride-end plus the turn end offers Slink once", async () => {
    const v = viper("v", 8, 8);
    const goblin = pc("goblin", 12, 8);
    const combat = makeCombat([goblin, v]);
    const result = await strideByPosture(combat, goblin, "approach", v);
    expect(result).toBe("moved");
    const afterStride = { x: v.token.x, y: v.token.y };
    expect(afterStride).not.toEqual({ x: 800, y: 800 });
    expect(combat.flags.reactionUsed).toEqual({ v: 2 });
    const moves = [];
    const move = v.token.move;
    v.token.move = async function (c) {
      moves.push(c);
      return move.call(this, c);
    };
    await endTurn(combat, goblin);
    expect(moves).toEqual([]);
  });

  it("a Slink that was offered but could not move is not re-offered for the same subject this turn", async () => {
    const v = viper("v", 8, 8);
    const subject = pc("pc", 9, 8);
    const combat = makeCombat([v, subject]);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    // Offer it, then make the reactor unable to move: nothing spent.
    v.actor.system.movement.speeds.land.value = 0;
    await endTurn(combat, subject);
    expect(combat.flags.reactionUsed).toBeUndefined();
    v.actor.system.movement.speeds.land.value = 30;
    await endTurn(combat, subject); // same turn: already offered
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(v.token.x).toBe(800);
    spy.mockRestore();
  });

  it("with no Speed nothing moves and the reaction is still available", async () => {
    const v = viper("v", 8, 8, { speed: 0 });
    const subject = pc("pc", 9, 8);
    const combat = makeCombat([v, subject]);
    await endTurn(combat, subject);
    expect(v.token.x).toBe(800);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("with no legal destination nothing moves, nothing is spent, and the next trigger can still fire", async () => {
    const v = viper("v", 8, 8);
    const subject = pc("pc", 9, 8);
    const combat = makeCombat([v, subject]);
    const option = collect(combat, subject)[0];
    const blocked = vi.fn(async () => "no-clear-square");
    const result = await executeInvokingReaction(combat, option, { strideByPosture: blocked });
    expect(result.moved).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
    // Next turn's trigger still moves it.
    await runProximityTurnReactions(Object.assign(combat, { combatant: subject }), { turn: 1 });
    await endTurn(combat, subject);
    expect(combat.flags.reactionUsed).toEqual({ v: 2 });
  });

  it("walks with suppressReactions, ends more than 5 ft from foes and caps at 10 ft", async () => {
    const v = viper("v", 8, 8);
    const subject = pc("pc", 9, 8);
    const combat = makeCombat([v, subject]);
    const option = collect(combat, subject)[0];
    const stride = vi.fn(async () => "moved");
    const result = await executeInvokingReaction(combat, option, { strideByPosture: stride });
    expect(result.moved).toBe(true);
    const [, reactor, posture, target, opts] = stride.mock.calls[0];
    expect(reactor).toBe(v);
    expect(posture).toBe("retreat");
    expect(target).toBe(subject);
    expect(opts).toMatchObject({ maxSquares: 2, mode: "land", suppressReactions: true, endFoeFreeSquares: 1 });
    expect(reactionDefById("slink").move.suppressReactions).toBe(true);
  });

  it("Slink's own movement provokes no reactions from a nearby reactor", async () => {
    const v = viper("v", 8, 8);
    const subject = pc("pc", 9, 8);
    const watcher = creature("watcher", 6, 8, { reactions: [["Slink", SLINK_HTML]] });
    const combat = makeCombat([v, watcher, subject]);
    await endTurn(combat, subject);
    // v slinked west toward the watcher; the watcher (not adjacent to the subject) is never offered.
    expect(combat.flags.reactionUsed).toEqual({ v: 2 });
  });
});
