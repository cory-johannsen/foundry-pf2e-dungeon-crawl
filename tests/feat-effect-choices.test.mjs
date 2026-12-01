import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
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
