import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  CHOICE_EFFECT_ALLOWLIST,
  restrictChoices,
  legalChoices,
  isUnsafeChoiceEffect,
  selectChoice,
  applyChoice,
  testPredicate,
  OFF_GUARD_UUID,
} from "../scripts/feat-effect-choices.mjs";

// #991: effect rule shapes copied from the pf2e 8.5.0 feat-effects pack.
const real = JSON.parse(readFileSync(new URL("./fixtures/choice-granted-effects-real.json", import.meta.url), "utf8"));
const source = (key) => structuredClone(real[key]);
const actorStub = ({ rollOptions = [], items = [] } = {}) => ({ getRollOptions: () => rollOptions, items });

describe("legalChoices (#991)", () => {
  it("resolves Hunt Runelord's static 7-school ChoiceSet with no predicate filtering", () => {
    const result = legalChoices(source("huntRunelord"), actorStub());
    expect(result).toHaveLength(1);
    expect(result[0].ruleIndex).toBe(0);
    expect(result[0].options.map((o) => o.value)).toEqual(["envy", "gluttony", "greed", "lust", "pride", "sloth", "wrath"]);
  });

  it("filters Intensified Element Stance's choices by the actor's prepared elements, keeping the damage-type value (finding 4)", () => {
    const actor = actorStub({ rollOptions: ["prepare-elemental-medicine:fire", "prepare-elemental-medicine:water"] });
    const [set] = legalChoices(source("intensifiedElementStance"), actor, (k) => k.replace("PF2E.Trait", ""));
    expect(set.options).toEqual([
      { value: "fire", label: "Fire" },
      { value: "sonic", label: "Water" },
    ]);
  });

  it("offers no Intensified Element Stance option when the actor prepared no elemental medicine", () => {
    expect(legalChoices(source("intensifiedElementStance"), actorStub())[0].options).toEqual([]);
  });

  it("resolves Divine Weapon's ownedItems ChoiceSet against equipped, non-unarmed weapons", () => {
    const weapon = (id, equipped, category = "martial") => ({
      id,
      name: id,
      type: "weapon",
      system: { category, equipped: { value: equipped } },
    });
    const actor = actorStub({
      items: [weapon("w1", true), weapon("w2", false), weapon("fist", true, "unarmed"), { id: "a1", type: "armor", system: {} }],
    });
    expect(legalChoices(source("divineWeapon"), actor)[0].options.map((o) => o.value)).toEqual(["w1"]);
  });

  it("returns null for a ChoiceSet shape it cannot interpret", () => {
    expect(legalChoices({ system: { rules: [{ key: "ChoiceSet", flag: "x", choices: "not-an-array-or-object" }] } }, actorStub())).toBeNull();
    expect(legalChoices({ system: { rules: [{ key: "ChoiceSet", choices: { config: "damageTypes" } }] } }, actorStub())).toBeNull();
  });

  it("returns null when a choice predicate uses an operator it does not know", () => {
    const rules = [{ key: "ChoiceSet", choices: [{ value: "a", predicate: [{ gt: ["x", 1] }] }] }];
    expect(legalChoices({ system: { rules } }, actorStub())).toBeNull();
  });

  it("returns an empty array for an effect with no ChoiceSet at all (Come and Get Me)", () => {
    expect(legalChoices(source("comeAndGetMe"), actorStub())).toEqual([]);
  });
});

describe("testPredicate", () => {
  const opts = new Set(["a", "b"]);
  it("handles strings, and/or/not/nor", () => {
    expect(testPredicate(["a", { or: ["c", "b"] }], opts)).toBe(true);
    expect(testPredicate([{ not: "a" }], opts)).toBe(false);
    expect(testPredicate([{ nor: ["c", "d"] }], opts)).toBe(true);
    expect(testPredicate(["c"], opts)).toBe(false);
  });
});

describe("isUnsafeChoiceEffect (#991, Review Focus)", () => {
  const rulesOf = (key) => source(key).system.rules;
  const durationOf = (key) => source(key).system.duration;
  it("lets the real Come and Get Me, Intensified Element Stance and Divine Weapon rules through", () => {
    expect(isUnsafeChoiceEffect(rulesOf("comeAndGetMe"), durationOf("comeAndGetMe"))).toBe(false);
    expect(isUnsafeChoiceEffect(rulesOf("intensifiedElementStance"), durationOf("intensifiedElementStance"))).toBe(false);
    expect(isUnsafeChoiceEffect(rulesOf("divineWeapon"), durationOf("divineWeapon"))).toBe(false);
  });
  it("excludes a day-long effect unless allowDays (Hunt Runelord), and any hours effect always", () => {
    expect(isUnsafeChoiceEffect(rulesOf("huntRunelord"), durationOf("huntRunelord"))).toBe(true);
    expect(isUnsafeChoiceEffect(rulesOf("huntRunelord"), durationOf("huntRunelord"), { allowDays: true })).toBe(false);
    expect(isUnsafeChoiceEffect(rulesOf("huntRunelord"), { unit: "hours", value: 1 }, { allowDays: true })).toBe(true);
  });
  it("still flags an uninterpretable ChoiceSet", () => {
    expect(isUnsafeChoiceEffect([{ key: "ChoiceSet", choices: "x" }], { unit: "rounds" })).toBe(true);
  });
  it("still flags any GrantItem other than Off-Guard", () => {
    expect(isUnsafeChoiceEffect([{ key: "GrantItem", uuid: "Compendium.pf2e.feats-srd.Item.Something" }], { unit: "rounds" })).toBe(true);
    expect(isUnsafeChoiceEffect([{ key: "GrantItem", uuid: OFF_GUARD_UUID }], { unit: "rounds" })).toBe(false);
  });
  it("flags an effect with no rules", () => {
    expect(isUnsafeChoiceEffect([], { unit: "rounds" })).toBe(true);
  });
});

describe("selectChoice / applyChoice (#991)", () => {
  it("writes the pick to the rule's selection and mirrors it into rulesSelections, without mutating the source", () => {
    const src = source("intensifiedElementStance");
    const out = selectChoice(src, 0, "fire");
    expect(out.system.rules[0].selection).toBe("fire");
    expect(out.flags.pf2e.rulesSelections.damageType).toBe("fire");
    expect(src.system.rules[0].selection).toBeUndefined();
  });

  it("accepts a legal pick and rejects a stale or forged one", () => {
    const actor = actorStub({ rollOptions: ["prepare-elemental-medicine:fire"] });
    const src = source("intensifiedElementStance");
    expect(applyChoice(src, actor, { ruleIndex: 0, value: "fire" }).system.rules[0].selection).toBe("fire");
    expect(applyChoice(src, actor, { ruleIndex: 0, value: "sonic" })).toBeNull();
  });

  it("refuses an effect with a ChoiceSet when no pick is given, and passes one without a ChoiceSet", () => {
    expect(applyChoice(source("huntRunelord"), actorStub(), null)).toBeNull();
    const cagm = source("comeAndGetMe");
    expect(applyChoice(cagm, actorStub(), null)).toBe(cagm);
  });
});

// #3207, #3208, #3209: three reviewed stances. The allow-list is keyed by the FEAT's item slug (not the effect's), as
// choice-effects-audit.json lists it. Compendium shape = the real pf2e 8.7.2 feat-effect; live shape = an Array of roll options
// (the module wraps it in a Set) and an effect item whose ChoiceSet value is a number for Twinned Defense, a string elsewhere.
const pf2e = checkPf2eDataDir();
const STANCES = {
  "masquerade-of-seasons-stance": { pack: "stance-masquerade-of-seasons-stance", values: ["water", "fire", "void", "cold"] },
  "thermal-nimbus": { pack: "stance-thermal-nimbus", values: ["cold", "fire"] },
  "twinned-defense-fighter": { pack: "stance-twinned-defense", values: [1, 2] },
  "twinned-defense-swashbuckler": { pack: "stance-twinned-defense", values: [1, 2] },
};
describe("reviewed stance allow-list entries (#3207, #3208, #3209)", () => {
  it("each feat slug is allow-listed as a stance (no days, no rage, not ended by combat)", () => {
    for (const slug of Object.keys(STANCES)) {
      const e = CHOICE_EFFECT_ALLOWLIST[slug];
      expect(e, slug).toBeTruthy();
      expect(e.allowDays, slug).toBe(false);
      expect(e.requiresRaging, slug).toBe(false);
      expect(e.endsWithCombat, slug).toBe(false);
      expect(typeof e.note, slug).toBe("string");
    }
  });
  it("Masquerade keeps all four traits and Thermal Nimbus keeps cold and fire (no allowedChoices)", () => {
    const four = ["water", "fire", "void", "cold"].map((value) => ({ value }));
    expect(CHOICE_EFFECT_ALLOWLIST["masquerade-of-seasons-stance"].allowedChoices).toBeUndefined();
    expect(restrictChoices(four, CHOICE_EFFECT_ALLOWLIST["masquerade-of-seasons-stance"]).map((o) => o.value)).toEqual(["water", "fire", "void", "cold"]);
    expect(CHOICE_EFFECT_ALLOWLIST["thermal-nimbus"].allowedChoices).toBeUndefined();
    expect(restrictChoices([{ value: "cold" }, { value: "fire" }], CHOICE_EFFECT_ALLOWLIST["thermal-nimbus"]).map((o) => o.value)).toEqual(["cold", "fire"]);
  });
  it("Twinned Defense (both feats) offers only the number 1; the number 2 (needs a parry weapon) is never offered", () => {
    for (const slug of ["twinned-defense-fighter", "twinned-defense-swashbuckler"]) {
      expect(CHOICE_EFFECT_ALLOWLIST[slug].allowedChoices, slug).toEqual([1]);
      expect(restrictChoices([{ value: 1 }, { value: 2 }], CHOICE_EFFECT_ALLOWLIST[slug]), slug).toEqual([{ value: 1 }]);
    }
  });
  it("on a live-shaped actor (Array roll options) and live effect item, the legal options are the allowed ones", () => {
    const live = actorStub({ rollOptions: ["self:effect:kinetic-aura"] }); // an Array, as getRollOptions() returns
    const twinned = { name: "Stance: Twinned Defense", flags: { pf2e: { rulesSelections: {} } }, system: { rules: [{ key: "ChoiceSet", flag: "acBonus", choices: [{ label: "No", value: 1 }, { label: "Yes", value: 2 }] }] } };
    const [set] = legalChoices(twinned, live);
    expect(restrictChoices(set.options, CHOICE_EFFECT_ALLOWLIST["twinned-defense-fighter"]).map((o) => o.value)).toEqual([1]);
    const out = applyChoice(twinned, live, { ruleIndex: 0, value: 1 });
    expect(out.system.rules[0].selection).toBe(1);
    expect(out.flags.pf2e.rulesSelections.acBonus).toBe(1);
  });
  it.skipIf(pf2e.missing)("against the real pack effects: every stance ChoiceSet is interpretable and offers the reviewed values", () => {
    for (const [slug, { pack, values }] of Object.entries(STANCES)) {
      const eff = JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects", `${pack}.json`), "utf8"));
      const sets = legalChoices(eff, actorStub());
      expect(sets, slug).not.toBeNull();
      expect(sets, slug).toHaveLength(1);
      expect(sets[0].options.map((o) => o.value), slug).toEqual(values);
    }
  });
});

// #3205 Assume Earth's Mantle: size comparison on `self:size`.
// LIVE SHAPE (read-only, ops-verifier, live v0.134.424): actor.getRollOptions() is an Array of strings and exposes the size
// rank as `self:size:<n>` (tiny `self:size:0`, small 1, medium 2, large 3) beside the named `self:size:<name>`. `actor.size` is a
// string slug and `system.traits.size.value` is tiny|sm|med|lg, so the rank is NOT read from those. Huge and gargantuan were NOT
// read live (unverified; the parser takes any digit rank). Pack text: the choice predicate is `{gte: ["self:size", 3]}`.
const SIZE_RANKS = { tiny: 0, small: 1, medium: 2, large: 3 };
const sizeOptions = (name) => new Set([`self:size:${SIZE_RANKS[name]}`, `self:size:${name}`, "self:type:character"]); // live Array, wrapped in a Set by the module
const liveSizeActor = (name) => actorStub({ rollOptions: [`self:size:${SIZE_RANKS[name]}`, `self:size:${name}`, "self:level:5"] });
describe("testPredicate size comparison (#3205)", () => {
  it("gte/gt/lte/lt on self:size compare against the rank, at the boundary", () => {
    const large = sizeOptions("large");
    const medium = sizeOptions("medium");
    expect(testPredicate({ gte: ["self:size", 3] }, large)).toBe(true);
    expect(testPredicate({ gte: ["self:size", 3] }, medium)).toBe(false);
    expect(testPredicate({ gt: ["self:size", 3] }, large)).toBe(false);
    expect(testPredicate({ gt: ["self:size", 2] }, large)).toBe(true);
    expect(testPredicate({ lte: ["self:size", 3] }, large)).toBe(true);
    expect(testPredicate({ lte: ["self:size", 2] }, large)).toBe(false);
    expect(testPredicate({ lt: ["self:size", 3] }, large)).toBe(false);
    expect(testPredicate({ lt: ["self:size", 3] }, medium)).toBe(true);
  });
  it("reads any digit rank (huge 4 is untested live)", () => {
    expect(testPredicate({ gte: ["self:size", 3] }, new Set(["self:size:4"]))).toBe(true);
  });
  it("an actor with no numeric size option throws, so the ChoiceSet is dropped", () => {
    expect(() => testPredicate({ gte: ["self:size", 3] }, new Set(["self:size:large"]))).toThrow();
    expect(() => testPredicate({ gte: ["self:size", 3] }, new Set())).toThrow();
  });
  it("any other atom, a non-numeric bound or a multi-key object still throws", () => {
    expect(() => testPredicate({ gte: ["self:level", 3] }, new Set(["self:level:5"]))).toThrow();
    expect(() => testPredicate({ gte: ["self:level", 3] }, sizeOptions("large"))).toThrow(); // a readable size must not let another atom through
    expect(() => testPredicate({ gte: ["self:size", "3"] }, sizeOptions("large"))).toThrow();
    expect(() => testPredicate({ gte: ["self:size", 3], lt: ["self:size", 5] }, sizeOptions("large"))).toThrow();
  });
});
describe("Assume Earth's Mantle (#3205)", () => {
  it("is allow-listed as a stance with no allowedChoices (exactly one option is legal for any size)", () => {
    const e = CHOICE_EFFECT_ALLOWLIST["assume-earths-mantle"];
    expect(e).toMatchObject({ allowDays: false, requiresRaging: false, endsWithCombat: false });
    expect(e.allowedChoices).toBeUndefined();
    expect(e.note).toMatch(/size/i);
  });
  it.skipIf(pf2e.missing)("against the real pack ChoiceSet and a live-shaped actor: one option for tiny, small, medium and large", () => {
    const eff = JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects", "stance-assume-earths-mantle.json"), "utf8"));
    const expected = { tiny: "tiny", small: "medium-or-small", medium: "medium-or-small", large: "large-or-larger" };
    for (const [name, value] of Object.entries(expected)) {
      const sets = legalChoices(eff, liveSizeActor(name));
      expect(sets, name).not.toBeNull();
      expect(sets, name).toHaveLength(1);
      expect(sets[0].options.map((o) => o.value), name).toEqual([value]);
    }
  });
  it.skipIf(pf2e.missing)("an actor whose size rank is unreadable drops the ChoiceSet (null), never offers all three", () => {
    const eff = JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects", "stance-assume-earths-mantle.json"), "utf8"));
    expect(legalChoices(eff, actorStub({ rollOptions: ["self:size:large"] }))).toBeNull();
    expect(legalChoices(eff, actorStub())).toBeNull();
  });
});
