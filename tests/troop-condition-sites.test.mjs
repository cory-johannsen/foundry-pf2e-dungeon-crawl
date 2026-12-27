// #3480: converted condition-read sites, through the real helpers (no stub of actorHasCondition): the condition sits on the OTHER segment's actor
// of a two-segment troop (live shape: ConditionCollection-like iterable, `otherSegments` an Array, `troop` trait) and the read from the first
// segment's actor still sees it. A non-troop with the same `otherSegments` borrows nothing.
import { describe, it, expect } from "vitest";
import { troopHasCondition } from "../scripts/troop-segments.mjs";
import { actorHasCondition, actorHasAnyConditionOf } from "../scripts/combat-primitives.mjs";
import { underFearEffect } from "../scripts/combat-leaves.mjs";
import { hasPersistentFire } from "../scripts/conflagration-walk.mjs";
import { hasPersistentDamage } from "../scripts/drain-blood-rider.mjs";
import { actorHasPersistentDamage } from "../scripts/npc-ability-parse.mjs";
import { conditionValueOf } from "../scripts/npc-carry-rider.mjs";
import { glideBlocked } from "../scripts/npc-glide.mjs";
import { hasOffGuard } from "../scripts/npc-own-event.mjs";
import { takingBleedDamage } from "../scripts/npc-rage.mjs";
import { isEncumbered } from "../scripts/npc-reactions-ally.mjs";
import { hasQuickenedCondition } from "../scripts/quickened-minute.mjs";
import { conditionFactsOf } from "../scripts/strike-target-riders.mjs";

class Collection extends Map {
  *[Symbol.iterator]() {
    yield* this.values();
  }
}
const coll = (...cs) => new Collection(cs.map((c, i) => [`id${i}`, c]));
const cond = (slug, value = null, system = {}) => ({ type: "condition", slug, value, system: { value: { value }, ...system } });
const persistent = (damageType) => cond("persistent-damage", null, { persistent: { damageType } });
const troopPair = (onOther) => {
  const a = { type: "npc", system: { traits: { value: ["troop"] } }, conditions: coll(), otherSegments: [] };
  const b = { type: "npc", system: { traits: { value: ["troop"] } }, conditions: coll(...onOther), otherSegments: [a] };
  a.otherSegments = [b];
  return { a, b };
};
const loner = (onOther) => ({ type: "npc", system: { traits: { value: [] } }, conditions: coll(), otherSegments: [troopPair(onOther).b] });

describe("converted sites read the other segment", () => {
  it.each([
    ["actorHasCondition prone", (a) => actorHasCondition(a, "prone"), [cond("prone")]],
    ["actorHasAnyConditionOf grabbed", (a) => actorHasAnyConditionOf(a, ["grabbed", "restrained"]), [cond("restrained")]],
    ["hasOffGuard (item)", hasOffGuard, [cond("off-guard")]],
    ["glideBlocked grabbed", glideBlocked, [cond("grabbed")]],
    ["isEncumbered", isEncumbered, [cond("encumbered")]],
    ["hasQuickenedCondition", hasQuickenedCondition, [cond("quickened")]],
    ["takingBleedDamage", takingBleedDamage, [persistent("bleed")]],
    ["hasPersistentFire", hasPersistentFire, [persistent("fire")]],
    ["hasPersistentDamage (drain)", (a) => hasPersistentDamage(a, "bleed"), [persistent("bleed")]],
    ["actorHasPersistentDamage", (a) => actorHasPersistentDamage(a, "fire"), [persistent("fire")]],
    ["underFearEffect (frightened)", underFearEffect, [cond("frightened", 1)]],
    ["conditionFactsOf", (a) => conditionFactsOf(a) !== null, [persistent("acid")]],
    ["conditionValueOf frightened", (a) => conditionValueOf(a, "frightened") === 2, [cond("frightened", 2)]],
  ])("%s", (_name, read, onOther) => {
    const { a, b } = troopPair(onOther);
    expect(read(a), "from the first segment").toBeTruthy();
    expect(read(b), "from the segment that carries it").toBeTruthy();
    expect(read(loner(onOther)), "a non-troop borrows nothing").toBeFalsy();
  });
  it("a troop without the condition anywhere reads as before", () => {
    const { a } = troopPair([cond("prone")]);
    expect(actorHasCondition(a, "blinded")).toBe(false);
    expect(glideBlocked(a)).toBe(false);
    expect(isEncumbered(a)).toBe(false);
  });
});

describe("troopHasCondition rethrow (the fail-closed reader)", () => {
  it("returns false on an unreadable actor by default and rethrows on request", () => {
    const boom = { type: "npc", system: { traits: { value: [] } }, hasCondition: () => { throw new Error("x"); } };
    expect(troopHasCondition(boom, "encumbered")).toBe(false);
    expect(() => troopHasCondition(boom, "encumbered", { rethrow: true })).toThrow("x");
    expect(isEncumbered(boom)).toBe(true); // unreadable counts as encumbered (#962)
  });
});

describe("the live Collection (a Map of items): values, not entries", () => {
  it("reads a Map-backed conditions collection by value", () => {
    const m = new Map([["k", cond("prone")]]);
    expect(actorHasCondition({ type: "npc", system: { traits: { value: [] } }, conditions: m }, "prone")).toBe(true);
  });
});

describe("itemTypes.condition (the live per-type array)", () => {
  it("a read sees a condition held only in itemTypes.condition, on the other segment too", () => {
    const a = { type: "npc", system: { traits: { value: ["troop"] } }, itemTypes: { condition: [] }, otherSegments: [] };
    const b = { type: "npc", system: { traits: { value: ["troop"] } }, itemTypes: { condition: [cond("prone")] }, otherSegments: [a] };
    a.otherSegments = [b];
    expect(actorHasCondition(a, "prone")).toBe(true);
    expect(actorHasCondition({ type: "npc", system: { traits: { value: [] } }, itemTypes: { condition: [cond("prone")] } }, "prone")).toBe(true);
  });
});
