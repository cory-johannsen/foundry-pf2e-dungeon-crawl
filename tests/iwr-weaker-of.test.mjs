import { describe, it, expect } from "vitest";
import { applyViewAdjustments, hasIwrRelevantAdjustments, describeChanges, withIwrAdjustments } from "../scripts/iwr-adjustments.mjs";

// #3726: the "weaker of its resistance or immunity" per-use kind. pf2e 8.7.2 (applyIWR, class IWR): an entry's `test(optionSet)` is the predicate
// [describe(type), not(exception)...]; `physical` describes `damage:category:physical`, a damage type `damage:type:<t>`, `all-damage` `damage`.
// The live shape is a plain array of class instances (type, exceptions, value), so the fixtures are instances with that test(), not plain objects.
const PHYSICAL = ["bludgeoning", "piercing", "slashing"];
const describeOf = (t) => (t === "physical" ? "damage:category:physical" : t === "all-damage" ? "damage" : `damage:type:${t}`);
class LiveIwr {
  constructor(type, exceptions = []) {
    this.type = type;
    this.exceptions = exceptions;
  }
  test(options) {
    const set = options instanceof Set ? options : new Set(options);
    return set.has(describeOf(this.type)) && !this.exceptions.some((e) => set.has(describeOf(e)));
  }
}
class LiveImmunity extends LiveIwr {}
class LiveResistance extends LiveIwr {
  constructor(type, value, exceptions = []) {
    super(type, exceptions);
    this.value = value;
    this.doubleVs = [];
  }
}
class LiveWeakness extends LiveResistance {}

const actorWith = ({ immunities = [], resistances = [], weaknesses = [], type = "npc" } = {}) => ({ type, attributes: { immunities, resistances, weaknesses } });
const weaker = (types = ["piercing", "bludgeoning"], extra = {}) => ({ source: "Pistol Salvo", kind: "weakerOf", types, appliesTo: "both", ...extra });
const typesOf = (arr) => arr.map((e) => e.type);

describe("weakerOf (#3726)", () => {
  it("is an IWR-relevant kind, so the damage seam does not bypass it", () => {
    expect(hasIwrRelevantAdjustments([weaker()])).toBe(true);
  });

  it("a resistance AND an immunity to piercing: the immunity is gone for the call, the resistance stays", () => {
    const imm = new LiveImmunity("piercing");
    const res = new LiveResistance("piercing", 5);
    const actor = actorWith({ immunities: [imm], resistances: [res] });
    const { restore, changes } = applyViewAdjustments(actor, [weaker()]);
    expect(actor.attributes.immunities).toEqual([]);
    expect(actor.attributes.resistances).toEqual([res]);
    expect(res.value).toBe(5);
    expect(changes).toEqual([{ kind: "weakerOf", type: "piercing", from: null, to: null, value: 5 }]);
    restore();
    expect(actor.attributes.immunities[0]).toBe(imm);
  });

  it("bludgeoning alone works the same way", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("bludgeoning")], resistances: [new LiveResistance("bludgeoning", 10)] });
    const { changes } = applyViewAdjustments(actor, [weaker()]);
    expect(actor.attributes.immunities).toEqual([]);
    expect(changes).toEqual([{ kind: "weakerOf", type: "bludgeoning", from: null, to: null, value: 10 }]);
  });

  it("only an immunity: still immune", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("piercing")] });
    const { changes } = applyViewAdjustments(actor, [weaker()]);
    expect(typesOf(actor.attributes.immunities)).toEqual(["piercing"]);
    expect(changes).toEqual([]);
  });

  it("only a resistance: unchanged", () => {
    const actor = actorWith({ resistances: [new LiveResistance("piercing", 5)] });
    const { changes } = applyViewAdjustments(actor, [weaker()]);
    expect(typesOf(actor.attributes.resistances)).toEqual(["piercing"]);
    expect(changes).toEqual([]);
  });

  it("neither: unchanged", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("fire")], resistances: [new LiveResistance("cold", 5)] });
    const { changes } = applyViewAdjustments(actor, [weaker()]);
    expect(typesOf(actor.attributes.immunities)).toEqual(["fire"]);
    expect(changes).toEqual([]);
  });

  it("a resistance to another physical type does not count against the immunity", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("piercing")], resistances: [new LiveResistance("slashing", 5)] });
    applyViewAdjustments(actor, [weaker()]);
    expect(typesOf(actor.attributes.immunities)).toEqual(["piercing"]);
  });

  it("a `physical` resistance counts against a piercing immunity", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("piercing")], resistances: [new LiveResistance("physical", 5)] });
    const { changes } = applyViewAdjustments(actor, [weaker()]);
    expect(actor.attributes.immunities).toEqual([]);
    expect(changes[0]).toMatchObject({ kind: "weakerOf", type: "piercing", value: 5 });
  });

  it("a `physical` immunity counts against a piercing resistance (pf2e today: immune)", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("physical")], resistances: [new LiveResistance("piercing", 5)] });
    applyViewAdjustments(actor, [weaker()]);
    expect(actor.attributes.immunities).toEqual([]);
  });

  it("a `physical` immunity and a `physical` resistance: the one immunity goes once and one change is recorded", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("physical")], resistances: [new LiveResistance("physical", 3)] });
    const { changes } = applyViewAdjustments(actor, [weaker()]);
    expect(actor.attributes.immunities).toEqual([]);
    expect(changes.map((c) => c.type)).toEqual(["piercing"]);
  });

  it("honours exceptions: a resistance to physical except piercing does not count against piercing", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("piercing")], resistances: [new LiveResistance("physical", 5, ["piercing"])] });
    const { changes } = applyViewAdjustments(actor, [weaker()]);
    expect(typesOf(actor.attributes.immunities)).toEqual(["piercing"]);
    expect(changes).toEqual([]);
  });

  it("honours exceptions on the immunity too: a physical immunity except piercing is no immunity to piercing", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("physical", ["piercing"])], resistances: [new LiveResistance("piercing", 5)] });
    const { changes } = applyViewAdjustments(actor, [weaker(["piercing"])]);
    expect(typesOf(actor.attributes.immunities)).toEqual(["physical"]);
    expect(changes).toEqual([]);
  });

  it("a resistance worth nothing (value 0) is no resistance: the creature stays immune", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("piercing")], resistances: [new LiveResistance("piercing", 0)] });
    const { changes } = applyViewAdjustments(actor, [weaker()]);
    expect(typesOf(actor.attributes.immunities)).toEqual(["piercing"]);
    expect(changes).toEqual([]);
  });

  it("only physical types are read: a fire immunity and resistance are untouched even when listed", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("fire")], resistances: [new LiveResistance("fire", 5)] });
    const { changes } = applyViewAdjustments(actor, [weaker(["fire"])]);
    expect(typesOf(actor.attributes.immunities)).toEqual(["fire"]);
    expect(changes).toEqual([]);
  });

  it("only the listed types: a bludgeoning pair is untouched when only piercing is listed", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("bludgeoning")], resistances: [new LiveResistance("bludgeoning", 5)] });
    applyViewAdjustments(actor, [weaker(["piercing"])]);
    expect(typesOf(actor.attributes.immunities)).toEqual(["bludgeoning"]);
  });

  it("other immunities, resistance values and weaknesses are untouched", () => {
    const fire = new LiveImmunity("fire");
    const weak = new LiveWeakness("cold-iron", 5);
    const res = new LiveResistance("piercing", 5);
    const actor = actorWith({ immunities: [fire, new LiveImmunity("piercing")], resistances: [res], weaknesses: [weak] });
    const { restore } = applyViewAdjustments(actor, [weaker()]);
    expect(actor.attributes.immunities).toEqual([fire]);
    expect(actor.attributes.weaknesses).toEqual([weak]);
    expect(weak.value).toBe(5);
    expect(res.value).toBe(5);
    restore();
    expect(typesOf(actor.attributes.immunities)).toEqual(["fire", "piercing"]);
  });

  it("restore() puts back the same entries in order and is idempotent", () => {
    const a = new LiveImmunity("fire");
    const b = new LiveImmunity("piercing");
    const c = new LiveImmunity("poison");
    const actor = actorWith({ immunities: [a, b, c], resistances: [new LiveResistance("piercing", 5)] });
    const { restore } = applyViewAdjustments(actor, [weaker()]);
    restore();
    restore();
    expect(actor.attributes.immunities.map((e) => e)).toEqual([a, b, c]);
    actor.attributes.immunities.forEach((e, i) => expect(e).toBe([a, b, c][i]));
  });

  it("the arrays are restored after the call and after a throw (withIwrAdjustments)", async () => {
    const imm = new LiveImmunity("piercing");
    const actor = actorWith({ immunities: [imm], resistances: [new LiveResistance("piercing", 5)] });
    let seen;
    await withIwrAdjustments(actor, { damage: {} }, async () => { seen = typesOf(actor.attributes.immunities); }, { adjustments: [weaker()] });
    expect(seen).toEqual([]);
    expect(actor.attributes.immunities[0]).toBe(imm);
    expect(() => withIwrAdjustments(actor, { damage: {} }, () => { throw new Error("pf2e"); }, { adjustments: [weaker()] })).toThrow("pf2e");
    expect(actor.attributes.immunities[0]).toBe(imm);
  });

  it("works with plain (compendium-shaped) entries that have no test(): type match, `physical` and exceptions", () => {
    const actor = actorWith({
      immunities: [{ type: "physical", exceptions: [] }],
      resistances: [{ type: "piercing", value: 5, exceptions: [], doubleVs: [] }],
    });
    const { changes } = applyViewAdjustments(actor, [weaker(["piercing"])]);
    expect(actor.attributes.immunities).toEqual([]);
    expect(changes[0]).toMatchObject({ kind: "weakerOf", type: "piercing", value: 5 });
    const excepted = actorWith({ immunities: [{ type: "piercing", exceptions: [] }], resistances: [{ type: "physical", value: 5, exceptions: ["piercing"], doubleVs: [] }] });
    applyViewAdjustments(excepted, [weaker(["piercing"])]);
    expect(excepted.attributes.immunities).toHaveLength(1);
  });

  it("is scoped like the other kinds: appliesTo creatures skips a hazard", () => {
    const hazard = actorWith({ type: "hazard", immunities: [new LiveImmunity("piercing")], resistances: [new LiveResistance("piercing", 5)] });
    applyViewAdjustments(hazard, [weaker(["piercing"], { appliesTo: "creatures" })]);
    expect(hazard.attributes.immunities).toHaveLength(1);
  });

  it("describeChanges: 'Pistol Salvo used the Goblin's resistance 5, not its immunity'", () => {
    const lines = describeChanges("the Goblin", [{ kind: "weakerOf", type: "piercing", from: null, to: null, value: 5 }], [weaker()]);
    expect(lines).toEqual(["Pistol Salvo used the Goblin's resistance 5, not its immunity"]);
  });

  it("immunityIgnore and resistanceReduction behave as before beside it", () => {
    const actor = actorWith({ immunities: [new LiveImmunity("poison"), new LiveImmunity("piercing")], resistances: [new LiveResistance("piercing", 5), new LiveResistance("fire", 10)] });
    const { changes } = applyViewAdjustments(actor, [
      { source: "T", stackKey: "i", kind: "immunityIgnore", types: ["poison"] },
      { source: "T", stackKey: "r", kind: "resistanceReduction", amount: 2, types: ["fire"] },
      weaker(["piercing"]),
    ]);
    expect(actor.attributes.immunities).toEqual([]);
    expect(actor.attributes.resistances.map((r) => r.value)).toEqual([5, 8]);
    expect(changes.map((c) => c.kind).sort()).toEqual(["immunityIgnore", "resistanceReduction", "weakerOf"]);
  });
});
