import { describe, it, expect, vi } from "vitest";
import { __test__npcSelfRequirementHolds as holds } from "../scripts/dungeon-combat.mjs";

// #1673: the two bond predicates through the #1858 evaluator: the scene and the guardian's token come from
// ctx = { combat, combatantId }, adjacency is the footprint-aware chebyshevSquares gap (<= 1 square).
const MODULE_ID = "pf2e-dungeon-crawl";
const tok = (id, gx, gy, extra = {}) => ({ id, x: gx * 100, y: gy * 100, width: 1, height: 1, actor: { statuses: new Set() }, combatant: { isDefeated: false }, ...extra });
function setup(record, tokens) {
  const actor = { getFlag: (m, k) => (m === MODULE_ID && k === "bond" ? record : undefined), unsetFlag: vi.fn(async () => {}) };
  const self = tok("g", 5, 5);
  const all = [self, ...tokens];
  const scene = { grid: { size: 100, distance: 5 }, tokens: { get: (id) => all.find((t) => t.id === id), contents: all } };
  const combatant = { id: "gc", actor, token: self, isDefeated: false };
  const combat = { scene, combatants: [combatant], round: 1 };
  return { actor, ctx: { combat, combatantId: "gc" } };
}
const BH = { type: "bondedWithHost" };
const BW = { type: "bondedOrAdjacentToWard" };

describe("bondedWithHost", () => {
  it("holds for a bonded record with a live host, not for free, none or a gone host", () => {
    let s = setup({ hostTokenId: "h", state: "bonded" }, [tok("h", 40, 40)]);
    expect(holds(BH, s.actor, [], s.ctx)).toBe(true);
    s = setup({ hostTokenId: "h", state: "free" }, [tok("h", 6, 5)]);
    expect(holds(BH, s.actor, [], s.ctx)).toBe(false);
    s = setup(undefined, [tok("h", 6, 5)]);
    expect(holds(BH, s.actor, [], s.ctx)).toBe(false);
    s = setup({ hostTokenId: "gone", state: "bonded" }, []);
    expect(holds(BH, s.actor, [], s.ctx)).toBe(false);
  });
  it("is false without a combat context", () => {
    const s = setup({ hostTokenId: "h", state: "bonded" }, [tok("h", 6, 5)]);
    expect(holds(BH, s.actor, [])).toBe(false);
    expect(holds(BW, s.actor, [], {})).toBe(false);
  });
});

describe("bondedOrAdjacentToWard", () => {
  it("holds when bonded, or free with the ward one square away (a large ward's edge counts), not two squares away", () => {
    let s = setup({ hostTokenId: "w", state: "bonded" }, [tok("w", 40, 40)]);
    expect(holds(BW, s.actor, [], s.ctx)).toBe(true);
    s = setup({ hostTokenId: "w", state: "free" }, [tok("w", 6, 6)]);
    expect(holds(BW, s.actor, [], s.ctx)).toBe(true);
    s = setup({ hostTokenId: "w", state: "free" }, [tok("w", 7, 5)]);
    expect(holds(BW, s.actor, [], s.ctx)).toBe(false);
    s = setup({ hostTokenId: "w", state: "free" }, [tok("w", 6, 3, { width: 2, height: 2 })]);
    expect(holds(BW, s.actor, [], s.ctx)).toBe(true);
    s = setup({ hostTokenId: "w", state: "free" }, [tok("w", 7, 3, { width: 2, height: 2 })]);
    expect(holds(BW, s.actor, [], s.ctx)).toBe(false);
  });
  it("does not hold with no record or a defeated ward", () => {
    let s = setup(undefined, [tok("w", 6, 5)]);
    expect(holds(BW, s.actor, [], s.ctx)).toBe(false);
    s = setup({ hostTokenId: "w", state: "free" }, [tok("w", 6, 5, { combatant: { isDefeated: true } })]);
    expect(holds(BW, s.actor, [], s.ctx)).toBe(false);
  });
});
