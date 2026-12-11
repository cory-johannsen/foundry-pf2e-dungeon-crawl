import { describe, it, expect, vi } from "vitest";
import { applyConditionWithReactions } from "../scripts/dungeon-combat.mjs";
import { sourceActorOf, sourceFamilyOf } from "../scripts/aura-linked-save.mjs";
import { DEATH_GAZE_FAMILY, GAZE_FAMILY } from "../scripts/npc-aura-linked-abilities.mjs";

// #1784: a condition an aura-linked ability creates is flagged with its family AND the creature that
// applied it (flags.pf2e-dungeon-crawl.sourceFamily / sourceActorId).
const MODULE = "pf2e-dungeon-crawl";
const made = () => ({ slug: "drained", setFlag: vi.fn(async () => {}) });
const targetWith = (item, existing = null) => ({
  id: "t", actor: { getCondition: vi.fn(() => existing), increaseCondition: vi.fn(async () => item) },
});
const source = { id: "src", actor: { id: "Actor.vrolikai" } };

describe("the source flags on a created condition (#1784)", () => {
  it("a spec with sourceFamily gets both flags, the applying creature's actor id included", async () => {
    const item = made();
    await applyConditionWithReactions(null, targetWith(item), { slug: "drained", value: 1, sourceFamily: DEATH_GAZE_FAMILY }, { source });
    expect(item.setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", "deathStealingGaze");
    expect(item.setFlag).toHaveBeenCalledWith(MODULE, "sourceActorId", "Actor.vrolikai");
  });
  it("a valueless condition is tagged too", async () => {
    const item = made();
    await applyConditionWithReactions(null, targetWith(item), { slug: "slowed", value: null, sourceFamily: GAZE_FAMILY }, { source });
    expect(item.setFlag).toHaveBeenCalledWith(MODULE, "sourceActorId", "Actor.vrolikai");
  });
  it("a spec without sourceFamily gets neither flag (every other condition is unchanged)", async () => {
    const item = made();
    await applyConditionWithReactions(null, targetWith(item), { slug: "drained", value: 1 }, { source });
    expect(item.setFlag).not.toHaveBeenCalled();
  });
  it("with no source the family is still written and no actor id is invented", async () => {
    const item = made();
    await applyConditionWithReactions(null, targetWith(item), { slug: "drained", value: 1, sourceFamily: DEATH_GAZE_FAMILY }, {});
    expect(item.setFlag).toHaveBeenCalledTimes(1);
    expect(item.setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", "deathStealingGaze");
  });
  it("a raised existing condition is never retro-tagged", async () => {
    const item = made();
    const result = await applyConditionWithReactions(null, targetWith(item, { slug: "drained", value: 1 }), { slug: "drained", value: 2, sourceFamily: DEATH_GAZE_FAMILY }, { source });
    expect(result).toBe(true);
    expect(item.setFlag).not.toHaveBeenCalled();
  });
});

describe("sourceFamilyOf / sourceActorOf (#1784)", () => {
  it("read the flags, and are null for an unflagged or missing item", () => {
    const item = { flags: { [MODULE]: { sourceFamily: "deathStealingGaze", sourceActorId: "Actor.v" } } };
    expect(sourceFamilyOf(item)).toBe("deathStealingGaze");
    expect(sourceActorOf(item)).toBe("Actor.v");
    expect(sourceFamilyOf({ flags: {} })).toBeNull();
    expect(sourceActorOf({ flags: { [MODULE]: { sourceFamily: "x" } } })).toBeNull();
    expect(sourceFamilyOf(null)).toBeNull();
    expect(sourceActorOf(undefined)).toBeNull();
  });
});
