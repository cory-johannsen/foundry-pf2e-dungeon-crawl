import { describe, it, expect, vi } from "vitest";
import { scheduleConditionRemoval, buildConditionRemovalEntry } from "../scripts/condition-timers.mjs";

// #984 Task 3. The sweep itself is #915's (dungeon-combat.mjs
// sweepExpiredNpcAbilityConditions); these tests pin the entries this file
// builds against that sweep's expiry rules.
const combat = { round: 2, turn: 1 };
const combatant = { id: "cb1" };
const endOfNextTurn = vi.fn(() => ({ round: 3, turn: 2 }));

describe("scheduleConditionRemoval (#984)", () => {
  it("'startOfNextTurn' expires at the same turn slot next round", async () => {
    const record = vi.fn();
    const entry = await scheduleConditionRemoval(combat, combatant, "invisible", { until: "startOfNextTurn", source: "X" }, { record, endOfNextTurn });
    expect(entry).toEqual({
      targetId: "cb1", conditionSlug: "invisible", expiry: { untilRoundTurn: { round: 3, turn: 1 } },
      expiresAtWorldTime: null, source: "X",
    });
    expect(record).toHaveBeenCalledWith(combat, entry);
  });

  it("'endOfNextTurn' expires where the injected end-of-turn helper says", async () => {
    const record = vi.fn();
    const entry = await scheduleConditionRemoval(combat, combatant, "off-guard", { until: "endOfNextTurn" }, { record, endOfNextTurn });
    expect(entry.expiry.untilRoundTurn).toEqual({ round: 3, turn: 2 });
    expect(endOfNextTurn).toHaveBeenCalledWith(combat, "cb1");
  });

  it("targets only the named actor and slug (nothing else is recorded)", async () => {
    const record = vi.fn();
    await scheduleConditionRemoval(combat, combatant, "invisible", { until: "startOfNextTurn" }, { record, endOfNextTurn });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][1]).toMatchObject({ targetId: "cb1", conditionSlug: "invisible" });
  });

  it("rejects an unknown timer kind without recording", async () => {
    const record = vi.fn();
    await expect(scheduleConditionRemoval(combat, combatant, "x", { until: "never" }, { record, endOfNextTurn })).rejects.toThrow();
    expect(record).not.toHaveBeenCalled();
    expect(() => buildConditionRemovalEntry(combat, combatant, "x", "never", { endOfNextTurn })).toThrow();
  });
});
