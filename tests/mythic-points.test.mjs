import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mythicPoints,
  isMythicCharacter,
  canSpendMythic,
  spendMythic,
  gainMythic,
  resetMythicRefunds,
} from "../scripts/mythic-points.mjs";

function actor({ type = "character", value = 3, max = 3, update } = {}) {
  const a = {
    type,
    id: "a1",
    system: { resources: { mythicPoints: { value, max } } },
    update: update ?? vi.fn(async (patch) => {
      a.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
    }),
  };
  return a;
}

describe("mythicPoints / isMythicCharacter (#1117)", () => {
  it("reads value and max for a mythic character", () => {
    expect(mythicPoints(actor({ value: 2, max: 3 }))).toEqual({ value: 2, max: 3 });
    expect(isMythicCharacter(actor())).toBe(true);
  });

  it("is null / false for an NPC, a character with max 0, or a missing resource", () => {
    expect(mythicPoints(actor({ type: "npc" }))).toBeNull();
    expect(mythicPoints(actor({ max: 0, value: 0 }))).toBeNull();
    expect(mythicPoints({ type: "character", system: {} })).toBeNull();
    expect(mythicPoints(null)).toBeNull();
    expect(isMythicCharacter(actor({ type: "npc" }))).toBe(false);
    expect(isMythicCharacter(actor({ max: 0 }))).toBe(false);
  });

  it("clamps a value above max when reading", () => {
    expect(mythicPoints(actor({ value: 9, max: 3 }))).toEqual({ value: 3, max: 3 });
  });
});

describe("canSpendMythic", () => {
  it("requires a mythic character with at least n points", () => {
    expect(canSpendMythic(actor({ value: 2 }), 2)).toBe(true);
    expect(canSpendMythic(actor({ value: 1 }), 2)).toBe(false);
    expect(canSpendMythic(actor({ value: 0 }), 1)).toBe(false);
    expect(canSpendMythic(actor({ type: "npc" }), 1)).toBe(false);
    expect(canSpendMythic(actor({ max: 0, value: 0 }), 1)).toBe(false);
  });

  it("rejects a non-positive or non-integer n", () => {
    expect(canSpendMythic(actor(), 0)).toBe(false);
    expect(canSpendMythic(actor(), -1)).toBe(false);
    expect(canSpendMythic(actor(), 1.5)).toBe(false);
  });
});

describe("spendMythic / gainMythic", () => {
  beforeEach(() => resetMythicRefunds());

  it("spends through actor.update and reports before/after", async () => {
    const a = actor({ value: 3 });
    expect(await spendMythic(a, 2, { reason: "test" })).toEqual({ before: 3, after: 1 });
    expect(a.update).toHaveBeenCalledWith({ "system.resources.mythicPoints.value": 1 });
  });

  it("clamps a spend at 0", async () => {
    const a = actor({ value: 1 });
    expect(await spendMythic(a, 2)).toEqual({ before: 1, after: 0 });
  });

  it("clamps a gain at max", async () => {
    const a = actor({ value: 2 });
    expect(await gainMythic(a, 2)).toEqual({ before: 2, after: 3 });
  });

  it("is a no-op (null, no write) for a non-mythic actor or an NPC", async () => {
    const npc = actor({ type: "npc" });
    const plain = actor({ max: 0, value: 0 });
    expect(await spendMythic(npc, 1)).toBeNull();
    expect(await gainMythic(plain, 1)).toBeNull();
    expect(npc.update).not.toHaveBeenCalled();
    expect(plain.update).not.toHaveBeenCalled();
  });

  it("a failed write throws to the caller and leaves the in-actor value unchanged", async () => {
    const a = actor({ value: 3, update: vi.fn(async () => { throw new Error("write failed"); }) });
    await expect(spendMythic(a, 1)).rejects.toThrow("write failed");
    expect(mythicPoints(a).value).toBe(3);
  });

  it("a gain with a useId already refunded is ignored (idempotent refund)", async () => {
    const a = actor({ value: 1 });
    expect(await gainMythic(a, 1, { useId: "use-1" })).toEqual({ before: 1, after: 2 });
    expect(await gainMythic(a, 1, { useId: "use-1" })).toEqual({ before: 2, after: 2, duplicate: true });
    expect(mythicPoints(a).value).toBe(2);
    expect(a.update).toHaveBeenCalledTimes(1);
  });

  it("a failed refund write does not burn the useId", async () => {
    const a = actor({ value: 1, update: vi.fn().mockRejectedValueOnce(new Error("boom")) });
    await expect(gainMythic(a, 1, { useId: "u" })).rejects.toThrow("boom");
    a.update.mockImplementation(async (p) => { a.system.resources.mythicPoints.value = p["system.resources.mythicPoints.value"]; });
    expect(await gainMythic(a, 1, { useId: "u" })).toEqual({ before: 1, after: 2 });
  });

  it("different useIds each refund", async () => {
    const a = actor({ value: 0 });
    await gainMythic(a, 1, { useId: "x" });
    await gainMythic(a, 1, { useId: "y" });
    expect(mythicPoints(a).value).toBe(2);
  });
});
