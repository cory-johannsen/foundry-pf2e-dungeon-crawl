import { describe, it, expect } from "vitest";
import { startOfTargetsNextTurn, endOfTargetsNextTurn, maneuverRiderExpired } from "../scripts/combat-primitives.mjs";

// #2447: "until its next turn begins". The slot is the (round, turn) at which maneuverRiderExpired first holds, i.e. the
// start of the target's own next turn (endOfTargetsNextTurn is the slot after that turn).
const plain = (n) => Array.from({ length: n }, (_, i) => ({ id: `t${i}` }));
// live shape: Combatant-like documents, `turns` as an Array of them (including defeated ones)
const live = (n) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, isDefeated: i === 2, actor: { id: `a${i}` }, initiative: 20 - i }));
const combatOf = (turns, round, turn) => ({ round, turn, turns });

describe.each([["compendium-shaped turns", plain], ["live-shaped Combatant turns", live]])("startOfTargetsNextTurn: %s", (_n, mk) => {
  it("a target still ahead this round loses it at its own slot this round", () => {
    expect(startOfTargetsNextTurn(combatOf(mk(4), 2, 1), "t3")).toEqual({ round: 2, turn: 3 });
  });
  it("a target that already acted loses it at its slot next round", () => {
    expect(startOfTargetsNextTurn(combatOf(mk(4), 2, 2), "t0")).toEqual({ round: 3, turn: 0 });
  });
  it("a target acting now keeps it until its next round's turn", () => {
    expect(startOfTargetsNextTurn(combatOf(mk(4), 2, 1), "t1")).toEqual({ round: 3, turn: 1 });
  });
  it("the last slot needs no rollover", () => {
    expect(startOfTargetsNextTurn(combatOf(mk(4), 2, 0), "t3")).toEqual({ round: 2, turn: 3 });
    expect(startOfTargetsNextTurn(combatOf(mk(4), 2, 3), "t3")).toEqual({ round: 3, turn: 3 });
  });
  it("a target missing from the combat does not throw: the same one-round rule", () => {
    expect(startOfTargetsNextTurn(combatOf(mk(4), 2, 1), "ghost")).toEqual({ round: 3, turn: 1 });
  });
  it("a null turn counts as 0 and falls back to combat.combatants", () => {
    expect(startOfTargetsNextTurn(combatOf(mk(4), 1, null), "t2")).toEqual({ round: 1, turn: 2 });
    expect(startOfTargetsNextTurn({ round: 1, turn: 0, combatants: mk(3) }, "t1")).toEqual({ round: 1, turn: 1 });
  });
  it("the slot is exactly when the condition is gone: not before the target's turn begins, gone as it begins", () => {
    const combat = combatOf(mk(4), 2, 1);
    const expiry = { untilRoundTurn: startOfTargetsNextTurn(combat, "t3") };
    expect(maneuverRiderExpired(combatOf(mk(4), 2, 2), expiry)).toBe(false);
    expect(maneuverRiderExpired(combatOf(mk(4), 2, 3), expiry)).toBe(true);
  });
  it("endOfTargetsNextTurn is unchanged for the same fixtures", () => {
    expect(endOfTargetsNextTurn(combatOf(mk(4), 2, 1), "t3")).toEqual({ round: 3, turn: 0 });
    expect(endOfTargetsNextTurn(combatOf(mk(4), 2, 2), "t0")).toEqual({ round: 3, turn: 1 });
    expect(endOfTargetsNextTurn(combatOf(mk(4), 2, 1), "t1")).toEqual({ round: 3, turn: 2 });
    expect(endOfTargetsNextTurn(combatOf(mk(4), 2, 1), "ghost")).toEqual({ round: 3, turn: 1 });
  });
});
