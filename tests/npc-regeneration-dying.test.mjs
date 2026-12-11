import { describe, it, expect, vi } from "vitest";
import { raiseDyingCapped } from "../scripts/npc-regeneration.mjs";

// #1671: Dying never increases beyond 3 while regeneration is active.
const MODULE = "pf2e-dungeon-crawl";
const rule = (over = {}) => ({ key: "FastHealing", type: "regeneration", value: 15, deactivatedBy: ["fire"], ignored: false, ...over });
const actor = ({ dying = 0, rules = [rule()], flag, type = "character" } = {}) => ({
  type,
  rules,
  flags: flag ? { [MODULE]: { regeneration: flag } } : {},
  system: { attributes: { dying: { value: dying } } },
  increaseCondition: vi.fn(async () => {}),
});

describe("raiseDyingCapped (#1671)", () => {
  it("does not raise Dying past 3 while regeneration is active", async () => {
    const a = actor({ dying: 3 });
    await raiseDyingCapped(a);
    expect(a.increaseCondition).not.toHaveBeenCalled();
  });
  it("raises Dying 2 to 3 and Dying 0 to 1", async () => {
    for (const dying of [0, 2]) {
      const a = actor({ dying });
      await raiseDyingCapped(a);
      expect(a.increaseCondition).toHaveBeenCalledWith("dying");
    }
  });
  it("raises normally when regeneration is deactivated, ignored or absent", async () => {
    for (const a of [
      actor({ dying: 3, flag: { phase: "pending" } }),
      actor({ dying: 3, flag: { phase: "turn" } }),
      actor({ dying: 3, rules: [rule({ ignored: true })] }),
      actor({ dying: 3, rules: [] }),
      actor({ dying: 3, rules: [rule({ type: "fast-healing" })] }),
    ]) {
      await raiseDyingCapped(a);
      expect(a.increaseCondition).toHaveBeenCalledWith("dying");
    }
  });
  it("falls back to the plain raise when the Dying value cannot be read", async () => {
    const a = actor({ dying: 3 });
    a.system = undefined;
    await raiseDyingCapped(a);
    expect(a.increaseCondition).toHaveBeenCalledWith("dying");
  });
  it("reads Dying from the actor's condition when the attribute is absent", async () => {
    const a = actor({ dying: 0 });
    a.system = undefined;
    a.getCondition = () => ({ value: 3 });
    await raiseDyingCapped(a);
    expect(a.increaseCondition).not.toHaveBeenCalled();
  });
});
