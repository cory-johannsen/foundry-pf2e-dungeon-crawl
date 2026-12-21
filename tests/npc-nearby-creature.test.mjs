import { describe, it, expect } from "vitest";
import {
  matchesCreatureFilter, nearbyCreaturesFor, auraRadiusFeet, pickNearest, validateNearbyTable,
} from "../scripts/npc-nearby-creature.mjs";

// #1687: the pure `creatureNear` plumbing: filters, radius, nearest choice, table validation.
const cond = (slug, extra = {}) => ({ type: "condition", slug, system: { slug, ...extra } });
const persistent = (damageType) => cond("persistent-damage", { persistent: { damageType } });
const effect = (traits = []) => ({ type: "effect", system: { traits: { value: traits } } });
const actor = ({ conditions = [], effects = [], traits = [], rules = [] } = {}) => ({
  conditions,
  itemTypes: { condition: conditions, effect: effects },
  traits: new Set(traits),
  system: { traits: { value: traits } },
  items: { contents: rules.map((r) => ({ system: { rules: [r] } })) },
});
const underFearEffect = (a) => (a.conditions ?? []).some((c) => c.slug === "frightened");

describe("matchesCreatureFilter", () => {
  it("states: any listed condition slug", () => {
    const f = { states: ["drained", "dying"] };
    expect(matchesCreatureFilter(f, actor({ conditions: [cond("drained")] }))).toBe(true);
    expect(matchesCreatureFilter(f, actor({ conditions: [cond("dying")] }))).toBe(true);
    expect(matchesCreatureFilter(f, actor({ conditions: [cond("blinded")] }))).toBe(false);
    expect(matchesCreatureFilter(f, actor())).toBe(false);
  });
  it("states: the reserved fear-effect slug goes through underFearEffect", () => {
    const f = { states: ["fear-effect", "drained"] };
    expect(matchesCreatureFilter(f, actor({ conditions: [cond("frightened")] }), { underFearEffect })).toBe(true);
    expect(matchesCreatureFilter(f, actor({ conditions: [cond("drained")] }), { underFearEffect })).toBe(true);
    expect(matchesCreatureFilter(f, actor(), { underFearEffect })).toBe(false);
    // no callback: the reserved slug never matches
    expect(matchesCreatureFilter(f, actor({ conditions: [cond("frightened")] }))).toBe(false);
  });
  it("emotionEffect: an effect item carrying the emotion trait", () => {
    expect(matchesCreatureFilter({ emotionEffect: true }, actor({ effects: [effect(["mental", "emotion"])] }))).toBe(true);
    expect(matchesCreatureFilter({ emotionEffect: true }, actor({ effects: [effect(["mental"])] }))).toBe(false);
    expect(matchesCreatureFilter({ emotionEffect: true }, actor())).toBe(false);
  });
  it("persistentDamage bleed: true for bleed, false for fire persistent, false when absent", () => {
    const f = { persistentDamage: "bleed" };
    expect(matchesCreatureFilter(f, actor({ conditions: [persistent("bleed")] }))).toBe(true);
    expect(matchesCreatureFilter(f, actor({ conditions: [persistent("fire")] }))).toBe(false);
    expect(matchesCreatureFilter(f, actor())).toBe(false);
  });
  it("traitOrName: trait hit, name hit (case-insensitive), neither", () => {
    const f = { traitOrName: { trait: "wood", name: "coiled conifer" } };
    expect(matchesCreatureFilter(f, actor({ traits: ["plant", "wood"] }), { name: "Dryad" })).toBe(true);
    expect(matchesCreatureFilter(f, actor({ traits: ["plant"] }), { name: "The COILED Conifer" })).toBe(true);
    expect(matchesCreatureFilter(f, actor({ traits: ["plant"] }), { name: "Goblin" })).toBe(false);
  });
  it("rejects an empty or unknown filter", () => {
    expect(matchesCreatureFilter({}, actor())).toBe(false);
    expect(matchesCreatureFilter(null, actor())).toBe(false);
  });
});

const self = (rules = []) => ({ id: "self", actor: actor({ rules }) });
const c = (id, o = {}) => ({ id, name: o.name ?? id, actor: o.actor ?? actor({ conditions: [persistent("bleed")] }), distanceFeet: o.d ?? 10, isEnemy: o.enemy ?? true, hp: o.hp ?? 10 });
const bleed = { type: "creatureNear", within: 30, relation: "any", filter: { persistentDamage: "bleed" } };

describe("nearbyCreaturesFor", () => {
  it("relation enemy excludes allies; any includes them", () => {
    const list = [c("e", { enemy: true }), c("a", { enemy: false })];
    expect(nearbyCreaturesFor({ ...bleed, relation: "enemy" }, self(), list).map((h) => h.id)).toEqual(["e"]);
    expect(nearbyCreaturesFor({ ...bleed, relation: "any" }, self(), list).map((h) => h.id).sort()).toEqual(["a", "e"]);
  });
  it("within boundary: 15 in, 15.1 out", () => {
    const p = { ...bleed, within: 15 };
    expect(nearbyCreaturesFor(p, self(), [c("x", { d: 15 })])).toHaveLength(1);
    expect(nearbyCreaturesFor(p, self(), [c("x", { d: 15.1 })])).toHaveLength(0);
  });
  it("auraSlug: the radius comes from the actor's own Aura rule", () => {
    const p = { type: "creatureNear", auraSlug: "sanguine-aura", relation: "any", filter: { persistentDamage: "bleed" } };
    const s = self([{ key: "Aura", radius: 30, slug: "sanguine-aura" }]);
    expect(auraRadiusFeet(s.actor, "sanguine-aura")).toBe(30);
    expect(nearbyCreaturesFor(p, s, [c("in", { d: 30 }), c("out", { d: 35 })]).map((h) => h.id)).toEqual(["in"]);
  });
  it("auraSlug with no such rule fails closed", () => {
    const p = { type: "creatureNear", auraSlug: "sanguine-aura", relation: "any", filter: { persistentDamage: "bleed" } };
    expect(auraRadiusFeet(self().actor, "sanguine-aura")).toBeNull();
    expect(nearbyCreaturesFor(p, self(), [c("x", { d: 1 })])).toEqual([]);
    const other = self([{ key: "Aura", radius: 30, slug: "other" }]);
    expect(nearbyCreaturesFor(p, other, [c("x", { d: 1 })])).toEqual([]);
  });
  it("never returns the actor itself", () => {
    expect(nearbyCreaturesFor(bleed, self(), [c("self", { d: 0 }), c("o")]).map((h) => h.id)).toEqual(["o"]);
  });
  it("traitOrName sets matchedBy (trait wins over name)", () => {
    const p = { type: "creatureNear", within: 5, relation: "any", filter: { traitOrName: { trait: "wood", name: "coiled conifer" } } };
    const list = [
      c("t", { actor: actor({ traits: ["wood"] }), name: "Dryad", d: 5 }),
      c("n", { actor: actor({ traits: ["plant"] }), name: "Coiled Conifer", d: 5 }),
      c("both", { actor: actor({ traits: ["wood"] }), name: "Coiled Conifer", d: 5 }),
      c("no", { actor: actor(), name: "Goblin", d: 5 }),
    ];
    expect(nearbyCreaturesFor(p, self(), list).map((h) => [h.id, h.matchedBy])).toEqual([["t", "trait"], ["n", "name"], ["both", "trait"]]);
  });
  it("passes underFearEffect through for fear-effect states", () => {
    const p = { type: "creatureNear", within: 15, relation: "enemy", filter: { states: ["fear-effect"] } };
    const list = [c("f", { actor: actor({ conditions: [cond("frightened")] }) }), c("h", { actor: actor() })];
    expect(nearbyCreaturesFor(p, self(), list, { underFearEffect }).map((h) => h.id)).toEqual(["f"]);
  });
  it("a hit without a trait/name filter has matchedBy null", () => {
    expect(nearbyCreaturesFor(bleed, self(), [c("x")])[0].matchedBy).toBeNull();
  });
});

describe("pickNearest", () => {
  it("nearest first, then lowest HP, then id", () => {
    expect(pickNearest([{ id: "b", distanceFeet: 10, hp: 5 }, { id: "a", distanceFeet: 5, hp: 50 }]).id).toBe("a");
    expect(pickNearest([{ id: "a", distanceFeet: 10, hp: 9 }, { id: "b", distanceFeet: 10, hp: 5 }]).id).toBe("b");
    expect(pickNearest([{ id: "b", distanceFeet: 10, hp: 5 }, { id: "a", distanceFeet: 10, hp: 5 }]).id).toBe("a");
    expect(pickNearest([{ id: "a", distanceFeet: 10, hp: 5 }, { id: "b", distanceFeet: 10, hp: 5 }]).id).toBe("a");
  });
  it("empty -> null", () => {
    expect(pickNearest([])).toBeNull();
    expect(pickNearest(undefined)).toBeNull();
  });
});

const entry = (o = {}) => ({
  key: "nearby-creature|x", name: "X", descriptionHash: "0123456789abcd", cost: 1,
  requirements: [{ type: "creatureNear", within: 15, relation: "enemy", filter: { states: ["drained"] } }],
  healFormula: "2d8", reviewer: "reviewed", fixture: { name: "X", cost: 1, descriptionHash: "0123456789abcd" }, ...o,
});
describe("validateNearbyTable", () => {
  it("accepts a well-formed entry", () => {
    const r = validateNearbyTable({ version: 1, entries: [entry()] });
    expect(r.problems).toEqual([]);
    expect(r.entries).toHaveLength(1);
  });
  it("accepts both rider kinds", () => {
    const basic = { kind: "basicSaveDamage", formula: "3d8", damageType: "void", save: "fortitude", dc: 25 };
    const cnd = { kind: "saveCondition", save: "fortitude", dc: 29, condition: "drained", failureValue: 1, criticalFailureValue: 2, saveOnlyWhenMatchedBy: "trait" };
    expect(validateNearbyTable({ entries: [entry({ rider: basic }), entry({ key: "nearby-creature|y", name: "Y", rider: cnd, fixture: { name: "Y", cost: 1, descriptionHash: "0123456789abcd" } })] }).problems).toEqual([]);
  });
  it("rejects an unknown rider kind", () => {
    const r = validateNearbyTable({ entries: [entry({ rider: { kind: "explode" } })] });
    expect(r.entries).toHaveLength(0);
    expect(r.problems.join()).toMatch(/rider kind/);
  });
  it("rejects a missing hash", () => {
    const e = entry(); delete e.descriptionHash;
    expect(validateNearbyTable({ entries: [e] }).entries).toHaveLength(0);
  });
  it("rejects a non-creatureNear requirement", () => {
    const r = validateNearbyTable({ entries: [entry({ requirements: [{ type: "lastActionWas", kind: "strike" }] })] });
    expect(r.entries).toHaveLength(0);
    expect(r.problems.join()).toMatch(/creatureNear/);
  });
  it("rejects creatureNear with neither within nor auraSlug", () => {
    const r = validateNearbyTable({ entries: [entry({ requirements: [{ type: "creatureNear", relation: "any", filter: { persistentDamage: "bleed" } }] })] });
    expect(r.entries).toHaveLength(0);
    expect(r.problems.join()).toMatch(/within|auraSlug/);
  });
  it("rejects a filter with zero or several keys, and a bad relation", () => {
    const bad = (req) => validateNearbyTable({ entries: [entry({ requirements: [req] })] }).entries.length;
    expect(bad({ type: "creatureNear", within: 5, relation: "any", filter: {} })).toBe(0);
    expect(bad({ type: "creatureNear", within: 5, relation: "any", filter: { emotionEffect: true, persistentDamage: "bleed" } })).toBe(0);
    expect(bad({ type: "creatureNear", within: 5, relation: "ally", filter: { emotionEffect: true } })).toBe(0);
  });
  it("rejects duplicate keys and a non-object table", () => {
    expect(validateNearbyTable({ entries: [entry(), entry()] }).entries).toHaveLength(1);
    expect(validateNearbyTable(null).problems).toHaveLength(1);
  });
});

// #3234: Feed on Sickness's requirement is the whole gate: a sickened enemy within 15 feet (14 in, 16 out).
describe("Feed on Sickness's creatureNear gate (#3234)", () => {
  const pred = { type: "creatureNear", within: 15, relation: "enemy", filter: { states: ["sickened"] } };
  const foe = (distanceFeet, conditions) => ({ id: `f${distanceFeet}`, actor: actor({ conditions }), name: "foe", distanceFeet, isEnemy: true, hp: 10 });
  const self = { id: "w", actor: actor() };
  it("a sickened enemy at 14 feet is a hit, at 15 feet too, at 16 feet is not", () => {
    expect(nearbyCreaturesFor(pred, self, [foe(14, [cond("sickened")])]).map((h) => h.id)).toEqual(["f14"]);
    expect(nearbyCreaturesFor(pred, self, [foe(15, [cond("sickened")])])).toHaveLength(1);
    expect(nearbyCreaturesFor(pred, self, [foe(16, [cond("sickened")])])).toEqual([]);
  });
  it("an enemy in range that is not sickened is not a hit; an ally who is sickened is not either", () => {
    expect(nearbyCreaturesFor(pred, self, [foe(10, [cond("frightened")]), foe(5, [])])).toEqual([]);
    expect(nearbyCreaturesFor(pred, self, [{ ...foe(10, [cond("sickened")]), isEnemy: false }])).toEqual([]);
  });
});
