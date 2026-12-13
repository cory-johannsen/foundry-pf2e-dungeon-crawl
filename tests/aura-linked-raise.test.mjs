import { describe, it, expect } from "vitest";
import { isOwnRaisable, largerTempHp, pickBlock, raisedValue, resolveBlockDurations } from "../scripts/aura-linked-save.mjs";
import { AURA_LINKED_ABILITIES, DEATH_GAZE_FAMILY } from "../scripts/npc-aura-linked-abilities.mjs";

// #1784: the pure half of Consume Death's `raise` and `selfEffects`.
const raise = { slug: "drained", sourceFlag: true, family: DEATH_GAZE_FAMILY, max: 4, failure: 1, criticalFailure: 2 };
const ME = "Actor.me";
const mine = (value) => ({ value, sourceFamily: DEATH_GAZE_FAMILY, sourceActorId: ME });
const rv = (existing, degree, over = {}) => raisedValue({ existing, sourceActorId: ME, family: DEATH_GAZE_FAMILY, degree, raise, ...over });

describe("raisedValue (#1784)", () => {
  it("a fresh target: 1 on a failure, 2 on a critical failure; a success never affects it", () => {
    expect(rv(null, "failure")).toBe(1);
    expect(rv(null, "criticalFailure")).toBe(2);
    expect(rv(null, "success")).toBeNull();
    expect(rv(null, "criticalSuccess")).toBeNull();
    expect(rv(mine(2), "success")).toBeNull();
  });
  it("this creature's own Drained rises by 1 (failure) or 2 (critical failure), to a maximum of 4", () => {
    expect(rv(mine(1), "failure")).toBe(2);
    expect(rv(mine(1), "criticalFailure")).toBe(3);
    expect(rv(mine(2), "failure")).toBe(3);
    expect(rv(mine(3), "failure")).toBe(4);
    expect(rv(mine(3), "criticalFailure")).toBe(4);
    expect(rv(mine(4), "failure")).toBe(4);
    expect(rv(mine(4), "criticalFailure")).toBe(4);
  });
  it("another creature's flagged Drained, or another family's, gets the fresh value (never a raise)", () => {
    expect(rv({ value: 1, sourceFamily: DEATH_GAZE_FAMILY, sourceActorId: "Actor.other" }, "failure")).toBe(1);
    expect(rv({ value: 3, sourceFamily: DEATH_GAZE_FAMILY, sourceActorId: "Actor.other" }, "criticalFailure")).toBe(2);
    expect(rv({ value: 2, sourceFamily: "petrifyingGaze", sourceActorId: ME }, "failure")).toBe(1);
  });
  it("#2145: an unflagged Drained, whatever its value, is never raised (the aura now flags its own; a hand-applied one stays unflagged)", () => {
    for (const value of [1, 2, 3]) {
      expect(isOwnRaisable({ value, sourceFamily: null, sourceActorId: null }, { sourceActorId: ME, family: DEATH_GAZE_FAMILY, raise }), String(value)).toBe(false);
    }
    expect(rv({ value: 1, sourceFamily: null, sourceActorId: null }, "failure")).toBe(1);
    expect(rv({ value: 1, sourceFamily: null, sourceActorId: null }, "criticalFailure")).toBe(2);
    expect(rv({ value: 2, sourceFamily: null, sourceActorId: null }, "failure")).toBe(1);
    expect(rv({ value: 3, sourceFamily: null, sourceActorId: null }, "criticalFailure")).toBe(2);
  });
  it("#2145: the Drained the gaze aura itself flagged (this creature, this family) is raised like any other of its own", () => {
    expect(isOwnRaisable(mine(1), { sourceActorId: ME, family: DEATH_GAZE_FAMILY, raise })).toBe(true);
    expect(rv(mine(1), "failure")).toBe(2);
  });
  it("a creature with no actor id never owns a flagged Drained", () => {
    expect(isOwnRaisable(mine(1), { sourceActorId: null, family: DEATH_GAZE_FAMILY, raise })).toBe(false);
    expect(rv(mine(1), "failure", { sourceActorId: null })).toBe(1);
  });
});

describe("largerTempHp (#1784)", () => {
  it("never lowers existing temporary HP", () => {
    expect(largerTempHp(15, 10)).toBe(15);
    expect(largerTempHp(0, 10)).toBe(10);
    expect(largerTempHp(10, 10)).toBe(10);
    expect(largerTempHp(undefined, 10)).toBe(10);
    expect(largerTempHp(5, undefined)).toBe(5);
  });
});

describe("selfEffects ride on the block (#1784)", () => {
  const entries = AURA_LINKED_ABILITIES.filter((e) => e.name === "Consume Death");
  const nabasu = entries.find((e) => e.creatures.includes("Nabasu"));
  it("pickBlock returns the block with its selfEffects, a none block included", () => {
    const d = nabasu.descriptor;
    expect(pickBlock({ descriptor: d, degree: "failure", affected: false }).selfEffects).toEqual([{ kind: "tempHp", amount: 10 }]);
    const crit = pickBlock({ descriptor: d, degree: "criticalSuccess", affected: false });
    expect(crit.none).toBe(true);
    expect(crit.selfEffects).toEqual([{ kind: "selfDamage", formula: "4d6", damageType: "mental" }]);
  });
  it("resolveBlockDurations keeps selfEffects (with and without a rolled duration)", async () => {
    const block = { none: false, conditions: [{ slug: "drained", value: 1, durationSeconds: { dice: "1d4", unit: "rounds" } }], selfEffects: [{ kind: "tempHp", amount: 10 }] };
    const { block: resolved } = await resolveBlockDurations(block, async () => 2);
    expect(resolved.selfEffects).toEqual([{ kind: "tempHp", amount: 10 }]);
    const plain = { none: true, conditions: [], selfEffects: [{ kind: "tempHp", amount: 10 }] };
    expect((await resolveBlockDurations(plain, async () => 1)).block.selfEffects).toEqual([{ kind: "tempHp", amount: 10 }]);
  });
});
