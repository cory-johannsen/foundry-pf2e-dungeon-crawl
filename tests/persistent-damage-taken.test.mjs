import { describe, it, expect } from "vitest";
import { persistentDamageTaken } from "../scripts/persistent-damage-taken.mjs";

// #2368. LIVE shapes: actor.conditions is a pf2e ActorConditions (iterates its values, like a Collection); a persistent DamageRoll's
// total is 0 but its dice carry the (hidden) results.
const cond = (damageType) => ({ slug: "persistent-damage", system: { persistent: { damageType } } });
const actorWith = (...c) => ({ conditions: { [Symbol.iterator]: () => c.values() } });
const roll = (...results) => ({ total: 0, dice: [{ results: results.map((result) => ({ result, hidden: true })) }] });

describe("persistentDamageTaken", () => {
  it("counts the rolled dice when the persistent bleed condition is on the creature (roll total is 0 live)", () => {
    expect(persistentDamageTaken(actorWith(cond("bleed")), "bleed", roll(3, 4))).toBe(7);
  });
  it("is at least 1 when the condition is there but the dice are unreadable", () => {
    expect(persistentDamageTaken(actorWith(cond("bleed")), "bleed", { total: 0 })).toBe(1);
    expect(persistentDamageTaken(actorWith(cond("bleed")), "bleed", null)).toBe(1);
  });
  it("is 0 with no persistent bleed condition (immune creature), or only another persistent type", () => {
    expect(persistentDamageTaken(actorWith(), "bleed", roll(3, 4))).toBe(0);
    expect(persistentDamageTaken(actorWith(cond("fire")), "bleed", roll(3, 4))).toBe(0);
    expect(persistentDamageTaken({}, "bleed", roll(3, 4))).toBe(0);
  });
  it("ignores inactive dice", () => {
    expect(persistentDamageTaken(actorWith(cond("bleed")), "bleed", { dice: [{ results: [{ result: 5, active: false }, { result: 2 }] }] })).toBe(2);
  });
});
