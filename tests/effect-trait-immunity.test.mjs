import { describe, it, expect } from "vitest";
import { immuneToEffectTraits, abilityEffectTraits, EFFECT_IMMUNITY_TRAITS } from "../scripts/effect-trait-immunity.mjs";

// #3122: "If you have immunity to effects with a certain trait ..., you are unaffected by effects with that trait" (Player Core, Immunity).
// pf2e 8.7.2 (pf2e.mjs IWR#describe): emotion = [item:type:effect, item:trait:emotion];
// mental = { or: [damage:type:mental, { and: [item:type:effect, item:trait:mental] }] }; exceptions are `not`ed, minus `damage`.
// A live `Immunity` answers test(rollOptionSet); the compendium shape is a plain { type, exceptions }.

/** A stand-in live Immunity: the same predicate pf2e builds, evaluated against the option set it is given. */
const liveImmunity = (type, exceptions = []) => {
  const has = (o, k) => o.has(k);
  const clause = (t, o) => {
    if (t === "emotion") return has(o, "item:type:effect") && has(o, "item:trait:emotion");
    if (t === "mental") return has(o, "damage:type:mental") || (has(o, "item:type:effect") && has(o, "item:trait:mental"));
    return false;
  };
  const dropDamage = (t) => t; // pf2e drops only the bare `damage` option from an exception's description
  return { type, exceptions, test: (o) => clause(type, o) && !exceptions.some((e) => clause(dropDamage(e), o)) };
};
const actorWith = (immunities, shape = "live") => (shape === "live" ? { attributes: { immunities } } : { system: { attributes: { immunities } } });
const BOTH = ["emotion", "mental"];

describe("abilityEffectTraits", () => {
  it("is the item's traits intersected with emotion and mental (Array, Set, null)", () => {
    expect(EFFECT_IMMUNITY_TRAITS).toEqual(["emotion", "mental"]);
    expect(abilityEffectTraits({ system: { traits: { value: ["emotion", "healing", "mental"] } } })).toEqual(["emotion", "mental"]);
    expect(abilityEffectTraits({ system: { traits: { value: new Set(["healing", "mental"]) } } })).toEqual(["mental"]);
    expect(abilityEffectTraits({ system: { traits: { value: ["auditory", "linguistic"] } } })).toEqual([]);
    expect(abilityEffectTraits(null)).toEqual([]);
    expect(abilityEffectTraits({ system: {} })).toEqual([]);
  });
});

describe.each([["live", true], ["compendium", false]])("immuneToEffectTraits (%s Immunity rows)", (_n, live) => {
  const row = (type, exceptions = []) => (live ? liveImmunity(type, exceptions) : { type, exceptions });
  const immune = (list, traits, shape = "live") => immuneToEffectTraits(actorWith(list, shape), traits);
  it("immune to mental or to emotion blocks an ability carrying both", () => {
    expect(immune([row("mental")], BOTH)).toBe(true);
    expect(immune([row("emotion")], BOTH)).toBe(true);
  });
  it("no immunities, or an unrelated one (fire, poison), blocks nothing", () => {
    expect(immune([], BOTH)).toBe(false);
    expect(immune([row("fire"), row("poison")], BOTH)).toBe(false);
  });
  it("a trait the ability lacks never blocks it: emotion-immune vs a mental-only ability, mental-immune vs an emotion-only ability", () => {
    expect(immune([row("emotion")], ["mental"])).toBe(false);
    expect(immune([row("mental")], ["mental"])).toBe(true);
    expect(immune([row("mental")], ["emotion"])).toBe(false);
    expect(immune([row("mental")], [])).toBe(false);
  });
  it("an immunity whose exceptions cover the trait does not block", () => {
    expect(immune([row("mental", ["mental"])], ["mental"])).toBe(false);
    expect(immune([row("emotion", ["emotion"])], BOTH)).toBe(false);
    expect(immune([row("mental", ["emotion"])], BOTH)).toBe(false);
    expect(immune([row("mental", ["emotion"])], ["mental"])).toBe(true);
  });
  it("any one blocking row among several blocks", () => {
    expect(immune([row("fire"), row("emotion"), row("poison")], BOTH)).toBe(true);
  });
  it("reads the system.attributes path too (a plain actor)", () => {
    expect(immune([row("mental")], BOTH, "plain")).toBe(true);
    expect(immune([], BOTH, "plain")).toBe(false);
  });
});

describe("immuneToEffectTraits fails closed on an unreadable list", () => {
  it("null actor, no list, a non-array list (a Set of strings), an unreadable row, a throwing test() are all immune", () => {
    expect(immuneToEffectTraits(null, BOTH)).toBe(true);
    expect(immuneToEffectTraits({}, BOTH)).toBe(true);
    expect(immuneToEffectTraits({ attributes: { immunities: new Set(["fire"]) } }, BOTH)).toBe(true);
    expect(immuneToEffectTraits(actorWith([{ nonsense: true }]), BOTH)).toBe(true);
    expect(immuneToEffectTraits(actorWith([null]), BOTH)).toBe(true);
    expect(immuneToEffectTraits(actorWith([{ type: "fire", test() { throw new Error("no"); } }]), BOTH)).toBe(true);
  });
  it("an actor whose attributes getter throws is immune (fail closed), not a crash", () => {
    expect(immuneToEffectTraits({ get attributes() { throw new Error("no"); } }, BOTH)).toBe(true);
  });
  it("with no traits to check there is nothing to block, even for an unreadable actor", () => {
    expect(immuneToEffectTraits(null, [])).toBe(false);
    expect(immuneToEffectTraits({}, [])).toBe(false);
  });
});

import { effectTraitsToCheck } from "../scripts/effect-trait-immunity.mjs";
describe("effectTraitsToCheck", () => {
  it("is the item's emotion / mental traits when its list is readable (even when it has none), both when it cannot be read", () => {
    expect(effectTraitsToCheck({ system: { traits: { value: ["emotion", "healing", "mental"] } } })).toEqual(["emotion", "mental"]);
    expect(effectTraitsToCheck({ system: { traits: { value: new Set(["mental"]) } } })).toEqual(["mental"]);
    expect(effectTraitsToCheck({ system: { traits: { value: ["healing"] } } })).toEqual([]);
    expect(effectTraitsToCheck(null)).toEqual(["emotion", "mental"]);
    expect(effectTraitsToCheck({ system: {} })).toEqual(["emotion", "mental"]);
  });
});

// #3130: the helpers the ally buffs use.
describe("immuneTraitsOf / buffEffectTraits (#3130)", () => {
  const item = (...traits) => ({ system: { traits: { value: traits } } });
  it("immuneTraitsOf names each trait the actor is immune to, each asked alone (live Immunity and plain row)", async () => {
    const { immuneTraitsOf } = await import("../scripts/effect-trait-immunity.mjs");
    for (const shape of [liveImmunity, (t, e = []) => ({ type: t, exceptions: e })]) {
      expect(immuneTraitsOf(actorWith([shape("mental")]), BOTH)).toEqual(["mental"]);
      expect(immuneTraitsOf(actorWith([shape("emotion")]), BOTH)).toEqual(["emotion"]);
      expect(immuneTraitsOf(actorWith([shape("emotion"), shape("mental")]), BOTH)).toEqual(["emotion", "mental"]);
      expect(immuneTraitsOf(actorWith([shape("mental", ["mental"])]), BOTH)).toEqual([]);
      expect(immuneTraitsOf(actorWith([shape("fire")]), BOTH)).toEqual([]);
    }
    expect(immuneTraitsOf(actorWith([]), [])).toEqual([]);
    expect(immuneTraitsOf({}, BOTH)).toEqual(BOTH); // unreadable: fail closed
  });
  it("buffEffectTraits: the descriptor's reviewed list wins, else the item's own traits, else (unreadable) both", async () => {
    const { buffEffectTraits } = await import("../scripts/effect-trait-immunity.mjs");
    expect(buffEffectTraits({ effectTraits: ["emotion"] }, item("mental"))).toEqual(["emotion"]);
    expect(buffEffectTraits({}, item("auditory", "mental"))).toEqual(["mental"]);
    expect(buffEffectTraits({}, item("healing"))).toEqual([]);
    expect(buffEffectTraits({}, { system: { traits: { value: new Set(["emotion"]) } } })).toEqual(["emotion"]);
    expect(buffEffectTraits({}, {})).toEqual(BOTH);
    expect(buffEffectTraits(undefined, null)).toEqual(BOTH);
  });
});
