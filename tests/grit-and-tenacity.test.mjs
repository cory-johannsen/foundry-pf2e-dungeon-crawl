// #2289: Grit and Tenacity (Gunslinger 8, reaction, fortune, once per hour): "You fail a Fortitude or Will save.
// Reroll the triggering save with a +2 circumstance bonus; you must use the second result."
// Fixture: the real pf2e 8.7.2 pack text, with the live item shape (`system.frequency { value, max, per }`).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { REACTION_DEFS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { REROLL_DEF_IDS, adjustGritAndTenacity, runSaveReaction, saveReactionApplies } from "../scripts/npc-reactions-saves.mjs";
import { GRIT_BONUS, gritCheckPrep, gritRerollArgs } from "../scripts/grit-and-tenacity.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/grit-and-tenacity-real.json", import.meta.url), "utf8"));

/** A live-shaped feat item (type feat, actionType reaction, frequency as the world stores it). */
function gritItem(over = {}) {
  return {
    id: "grit1",
    type: REAL.type,
    name: REAL.name,
    system: {
      actionType: { value: REAL.actionType },
      description: { value: REAL.description },
      traits: { value: [...REAL.traits] },
      frequency: { ...REAL.frequency },
      ...over,
    },
  };
}

const gunslinger = (items) => ({ id: "gs", type: "character", name: "Gunslinger", level: 8, items, getRollOptions: () => [] });

const failedFort = { outcome: "failure", total: 12, natural: 6, dc: 20, saveSlug: "fortitude", traits: [] };

describe("the registry row (#2289)", () => {
  it("pins the real feat's text hash", () => {
    expect(descriptionHash(REAL.description)).toBe("04bf0a0332039f");
  });

  it("is offered to a character holding the real feat, flagged characterDerived with a +2 reroll bonus", () => {
    const found = reactionItemsFor(gunslinger([gritItem()])).find((f) => f.def.id === "grit-and-tenacity");
    expect(found).toBeTruthy();
    expect(found.def).toMatchObject({ label: "Grit and Tenacity", triggers: ["saveRolled"], kind: "ownSaveAdjust", characterDerived: true, rerollBonus: 2 });
    expect(found.item.name).toBe("Grit and Tenacity");
  });

  it("is disabled by a changed pack text and by a same-named item with other text", () => {
    const drifted = gritItem({ description: { value: REAL.description.replace("+2 circumstance bonus", "+1 circumstance bonus") } });
    expect(reactionItemsFor(gunslinger([drifted])).some((f) => f.def.id === "grit-and-tenacity")).toBe(false);
    const other = gritItem({ description: { value: "<p>Something else entirely.</p>" } });
    expect(reactionItemsFor(gunslinger([other])).some((f) => f.def.id === "grit-and-tenacity")).toBe(false);
  });

  it("does not make another row match the feat, and the row matches nothing else", () => {
    const ids = reactionItemsFor(gunslinger([gritItem()])).map((f) => f.def.id);
    expect(ids.filter((id) => id !== "grit-and-tenacity")).toEqual([]);
    const row = REACTION_DEFS.find((d) => d.id === "grit-and-tenacity");
    expect(row.match.test("Cat's Luck")).toBe(false);
    expect(row.match.test("Grit and Tenacity")).toBe(true);
  });

  it("is a reroll def", () => {
    expect(REROLL_DEF_IDS.has("grit-and-tenacity")).toBe(true);
  });
});

describe("the trigger clause (#2289)", () => {
  it("applies to a failed or critically failed Fortitude or Will save", () => {
    for (const saveSlug of ["fortitude", "will"]) {
      for (const outcome of ["failure", "criticalFailure"]) {
        expect(saveReactionApplies("grit-and-tenacity", { ...failedFort, saveSlug, outcome })).toBe(true);
      }
    }
  });

  it("does not apply to Reflex, to a success, or to a save with no outcome", () => {
    expect(saveReactionApplies("grit-and-tenacity", { ...failedFort, saveSlug: "reflex" })).toBe(false);
    expect(saveReactionApplies("grit-and-tenacity", { ...failedFort, outcome: "success" })).toBe(false);
    expect(saveReactionApplies("grit-and-tenacity", { ...failedFort, outcome: "criticalSuccess" })).toBe(false);
    expect(saveReactionApplies("grit-and-tenacity", { ...failedFort, outcome: null })).toBe(false);
  });
});

describe("adjustGritAndTenacity (#2289): the second result is used even when worse", () => {
  const roll = (total, natural) => ({ total, natural });

  it("takes a better second result", () => {
    const r = adjustGritAndTenacity(failedFort, { reroll: { ...roll(24, 14), outcome: "success" } });
    expect(r.outcome).toBe("success");
    expect(r.newRoll.total).toBe(24);
  });

  it("takes the second result when it is equal", () => {
    const r = adjustGritAndTenacity(failedFort, { reroll: { ...roll(12, 6), outcome: "failure" } });
    expect(r.outcome).toBe("failure");
  });

  it("takes the second result when it is WORSE (a critical failure after a failure)", () => {
    const r = adjustGritAndTenacity(failedFort, { reroll: { ...roll(3, 1), outcome: "criticalFailure" } });
    expect(r.outcome).toBe("criticalFailure");
    expect(r.newRoll.total).toBe(3);
  });

  it("derives the outcome from the total and DC when the reroll carries none", () => {
    expect(adjustGritAndTenacity(failedFort, { reroll: roll(31, 18) }).outcome).toBe("criticalSuccess");
    expect(adjustGritAndTenacity(failedFort, { reroll: roll(8, 4) }).outcome).toBe("criticalFailure");
  });

  it("names both results and the +2 in the note", () => {
    const { note } = adjustGritAndTenacity(failedFort, { reroll: { ...roll(3, 1), outcome: "criticalFailure" } });
    expect(note).toBe("Grit and Tenacity: rerolled with +2 (12 -> 3); the second result is used.");
  });

  it("is null without a reroll, for Reflex, and for a save that did not fail", () => {
    expect(adjustGritAndTenacity(failedFort, {})).toBeNull();
    expect(adjustGritAndTenacity(failedFort, null)).toBeNull();
    expect(adjustGritAndTenacity({ ...failedFort, saveSlug: "reflex" }, { reroll: roll(30, 15) })).toBeNull();
    expect(adjustGritAndTenacity({ ...failedFort, outcome: "success" }, { reroll: roll(30, 15) })).toBeNull();
  });
});

describe("runSaveReaction (#2289)", () => {
  it("rerolls once, hands the reroll the +2 circumstance bonus, and returns the second result", async () => {
    const reroll = vi.fn(async () => ({ total: 3, natural: 1, outcome: "criticalFailure" }));
    const result = await runSaveReaction("grit-and-tenacity", failedFort, { reroll, rerollBonus: 2 });
    expect(reroll).toHaveBeenCalledTimes(1);
    expect(reroll).toHaveBeenCalledWith(GRIT_BONUS);
    expect(result.outcome).toBe("criticalFailure");
    expect(result.newRoll.total).toBe(3);
  });

  it("is null (nothing spent) when the reroll cannot be made", async () => {
    expect(await runSaveReaction("grit-and-tenacity", failedFort, { reroll: async () => null, rerollBonus: 2 })).toBeNull();
    expect(await runSaveReaction("grit-and-tenacity", failedFort, {})).toBeNull();
  });
});

describe("the +2 circumstance bonus (#2289)", () => {
  class FakeModifier {
    constructor(data) {
      Object.assign(this, data);
    }
  }

  it("is a circumstance modifier of +2 labelled Grit and Tenacity", () => {
    expect(GRIT_BONUS).toEqual({ slug: "grit-and-tenacity", label: "Grit and Tenacity", modifier: 2, type: "circumstance" });
  });

  it("gritRerollArgs puts one Modifier in the statistic.roll arguments, and nothing without a bonus", () => {
    const args = gritRerollArgs(GRIT_BONUS, FakeModifier);
    expect(args.modifiers).toHaveLength(1);
    expect(args.modifiers[0]).toBeInstanceOf(FakeModifier);
    expect(args.modifiers[0]).toMatchObject({ label: "Grit and Tenacity", modifier: 2, type: "circumstance" });
    expect(gritRerollArgs(null, FakeModifier)).toEqual({});
    expect(gritRerollArgs(GRIT_BONUS, undefined)).toEqual({}); // no PF2e Modifier class: roll plainly
  });

  it("gritCheckPrep pushes the modifier onto the check for the second roll and removes it afterwards", () => {
    const pushed = [];
    const check = { push: (m) => pushed.push(m), delete: vi.fn() };
    const restore = gritCheckPrep(check, GRIT_BONUS, FakeModifier);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({ modifier: 2, type: "circumstance" });
    restore();
    expect(check.delete).toHaveBeenCalledWith(pushed[0]);
  });

  it("gritCheckPrep leaves a check it cannot add to alone", () => {
    expect(gritCheckPrep({}, GRIT_BONUS, FakeModifier)).toBeNull();
    expect(gritCheckPrep({ push: () => {} }, GRIT_BONUS, undefined)).toBeNull();
  });
});
