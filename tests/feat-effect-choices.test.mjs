import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  CHOICE_EFFECT_ALLOWLIST,
  restrictChoices,
  legalChoices,
  isUnsafeChoiceEffect,
  selectChoice,
  applyChoice,
  testPredicate,
  NO_SKILL_RANKS_OPTION,
  OFF_GUARD_UUID,
  CHOICE_ENTRIES_PER_FEAT_CAP,
  traitFamily,
  unreadableAtoms,
} from "../scripts/feat-effect-choices.mjs";
import { choiceSelfEffectEntries } from "../scripts/combat-leaves-2.mjs";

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
    expect(() => testPredicate({ gte: ["self:perception", 3] }, new Set(["self:perception:5", "self:level:5"]))).toThrow();
    expect(() => testPredicate({ gte: ["self:level", 3] }, sizeOptions("large"))).toThrow(); // a readable size must not let the level atom through
    expect(() => testPredicate({ gte: ["self:size", 3] }, new Set(["self:level:5"]))).toThrow(); // nor a readable level the size atom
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

// #3210, #3211, #3212: nine reviewed action feats (the tenth, Precious Ammunition, is below with self:level). Keys are the FEAT/action item
// slugs as tests/fixtures/choice-effects-audit.json lists them. Parry resolution (pack 8.7.2, read-only): Dueling Parry AND Twin
// Parry both link `system.selfEffect` to the shared `equipment-effects` "Effect: Parry" (ChoiceSet no/yes behind a `weapon-parry`
// predicate, base FlatModifier +1). The feat-specific `effect-dueling-parry` exists but no feat links it. Twin Parry gets an
// entry (`allowedChoices: ["no"]`, the +1; the +2 needs a parry weapon, never chosen). #3331: Dueling Parry is admitted the same way (`["no"]`); its own
// two AdjustModifier rules raise the shared +1 to +2 with a hand free and to 0 with none (read live: 2 / 0).
// Live shape: getRollOptions() is an Array of strings; choice values are numbers for Extravagant Parry (2 yes / 1 no) and Renewed Vigor
// (the divisor: 1 = made an attack action, 2 = not), strings elsewhere.
const ACTION_FEATS = {
  "animalistic-brutality": { pack: "feat-effects", effect: "effect-animalistic-brutality", values: ["backswing", "forceful", "parry", "razing", "sweep"], raging: true, combat: true },
  "crash-against-me": { pack: "feat-effects", effect: "effect-crash-against-me", values: ["bludgeoning", "piercing", "slashing"], opts: ["skin-hard-as-horn:bludgeoning", "skin-hard-as-horn:piercing", "skin-hard-as-horn:slashing"] },
  "elemental-assault": { pack: "feat-effects", effect: "effect-elemental-assault", values: ["electricity", "bludgeoning", "fire", "cold"] },
  "extravagant-parry": { pack: "feat-effects", effect: "effect-extravagant-parry", values: [2, 1], allowed: [1] },
  "fulminating-shot": { pack: "feat-effects", effect: "effect-fulminating-shot", values: ["acid", "cold", "electricity", "fire"] },
  "twin-parry": { pack: "equipment-effects", effect: "effect-parry", values: ["no", "yes"], allowed: ["no"], opts: ["weapon-parry"] },
  "dueling-parry": { pack: "equipment-effects", effect: "effect-parry", values: ["no", "yes"], allowed: ["no"], opts: ["weapon-parry"] }, // #3331
  "renewed-vigor": { pack: "feat-effects", effect: "effect-renewed-vigor", values: [1, 2], allowed: [2], raging: true, combat: true },
  "turn-aside-ambient-magic": { pack: "feat-effects", effect: "effect-turn-aside-ambient-magic", values: ["acid", "cold", "electricity", "fire", "sonic"] },
};
describe("reviewed action-feat allow-list entries (#3210, #3211, #3212)", () => {
  it("every reviewed action feat is allow-listed with the right gating flags and a note", () => {
    for (const [slug, f] of Object.entries(ACTION_FEATS)) {
      const e = CHOICE_EFFECT_ALLOWLIST[slug];
      expect(e, slug).toBeTruthy();
      expect(e.allowDays, slug).toBe(false);
      expect(e.requiresRaging, slug).toBe(Boolean(f.raging));
      expect(e.endsWithCombat, slug).toBe(Boolean(f.combat));
      expect(typeof e.note, slug).toBe("string");
      expect(e.note.length, slug).toBeGreaterThan(20);
      expect(e.allowedChoices, slug).toEqual(f.allowed);
    }
  });
  it("Extravagant Parry offers only the NUMBER 1 (the +2 needs a free hand or parry weapon); Renewed Vigor only the number 2", () => {
    expect(restrictChoices([{ value: 2 }, { value: 1 }], CHOICE_EFFECT_ALLOWLIST["extravagant-parry"])).toEqual([{ value: 1 }]);
    expect(restrictChoices([{ value: 1 }, { value: 2 }], CHOICE_EFFECT_ALLOWLIST["renewed-vigor"])).toEqual([{ value: 2 }]);
  });
  it("a string allowedChoices never matches a numeric option value (number-versus-string)", () => {
    expect(restrictChoices([{ value: 1 }, { value: 2 }], { allowedChoices: ["1"] })).toEqual([]);
    expect(restrictChoices([{ value: "no" }, { value: "yes" }], CHOICE_EFFECT_ALLOWLIST["twin-parry"])).toEqual([{ value: "no" }]);
    expect(restrictChoices([{ value: "no" }, { value: "yes" }], CHOICE_EFFECT_ALLOWLIST["dueling-parry"])).toEqual([{ value: "no" }]); // #3331: the feat's own AdjustModifier lifts the shared +1 to +2
  });
  it("the unrestricted feats keep every option", () => {
    for (const slug of ["animalistic-brutality", "crash-against-me", "elemental-assault", "fulminating-shot", "turn-aside-ambient-magic"]) {
      expect(CHOICE_EFFECT_ALLOWLIST[slug].allowedChoices, slug).toBeUndefined();
    }
    const five = ["backswing", "forceful", "parry", "razing", "sweep"].map((value) => ({ value }));
    expect(restrictChoices(five, CHOICE_EFFECT_ALLOWLIST["animalistic-brutality"])).toEqual(five);
  });
  it("on a live-shaped effect item and Array roll options, the offered choice is the reviewed one (applyChoice accepts it, rejects the other)", () => {
    const live = actorStub({ rollOptions: ["weapon-parry", "self:level:8"] }); // an Array, as getRollOptions() returns
    const extravagant = { name: "Effect: Extravagant Parry", flags: { pf2e: { rulesSelections: {} } }, system: { rules: [{ key: "ChoiceSet", flag: "bonus", choices: [{ label: "Yes", value: 2 }, { label: "No", value: 1 }] }] } };
    const cfg = CHOICE_EFFECT_ALLOWLIST["extravagant-parry"];
    expect(applyChoice(extravagant, live, { ruleIndex: 0, value: 1 }, undefined, cfg).flags.pf2e.rulesSelections.bonus).toBe(1);
    expect(applyChoice(extravagant, live, { ruleIndex: 0, value: 2 }, undefined, cfg)).toBeNull();
    const vigor = { name: "Effect: Renewed Vigor", flags: { pf2e: { rulesSelections: {} } }, system: { rules: [{ key: "ChoiceSet", flag: "outcome", choices: [{ label: "Yes", value: 1 }, { label: "No", value: 2 }] }] } };
    const vcfg = CHOICE_EFFECT_ALLOWLIST["renewed-vigor"];
    expect(applyChoice(vigor, live, { ruleIndex: 0, value: 2 }, undefined, vcfg).flags.pf2e.rulesSelections.outcome).toBe(2);
    expect(applyChoice(vigor, live, { ruleIndex: 0, value: 1 }, undefined, vcfg)).toBeNull();
    const parry = { name: "Effect: Parry", flags: { pf2e: { rulesSelections: {} } }, system: { rules: [{ key: "ChoiceSet", predicate: ["weapon-parry"], rollOption: "parry-bonus-upgrade", choices: [{ label: "No", value: "no" }, { label: "Yes", value: "yes" }] }] } };
    const pcfg = CHOICE_EFFECT_ALLOWLIST["twin-parry"];
    expect(applyChoice(parry, live, { ruleIndex: 0, value: "no" }, undefined, pcfg).system.rules[0].selection).toBe("no");
    expect(applyChoice(parry, live, { ruleIndex: 0, value: "yes" }, undefined, pcfg)).toBeNull();
  });
  it.skipIf(pf2e.missing)("against the real pack effects: each ChoiceSet is interpretable and offers the reviewed values", () => {
    for (const [slug, f] of Object.entries(ACTION_FEATS)) {
      const eff = JSON.parse(readFileSync(join(pf2e.packsDir, f.pack, `${f.effect}.json`), "utf8"));
      const sets = legalChoices(eff, actorStub({ rollOptions: f.opts ?? [] }));
      expect(sets, slug).not.toBeNull();
      expect(sets, slug).toHaveLength(1);
      expect(sets[0].options.map((o) => o.value), slug).toEqual(f.values);
      const offered = restrictChoices(sets[0].options, CHOICE_EFFECT_ALLOWLIST[slug]).map((o) => o.value);
      expect(offered, slug).toEqual(f.allowed ?? f.values);
    }
  });
  it.skipIf(pf2e.missing)("the real pack feat/action items link the effects the entries assume (Dueling and Twin Parry both link the shared Effect: Parry; both are listed with the no choice)", () => {
    const link = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8")).system.selfEffect.uuid;
    expect(link("feats/class/fighter/level-2/dueling-parry.json")).toBe("Compendium.pf2e.equipment-effects.Item.Effect: Parry");
    expect(link("feats/class/shared-class-feats/level-4/twin-parry.json")).toBe("Compendium.pf2e.equipment-effects.Item.Effect: Parry");
    expect(link("actions/class/exemplar/crash-against-me.json")).toBe("Compendium.pf2e.feat-effects.Item.Effect: Crash Against Me");
    expect(link("actions/archetype/ostilli-host/turn-aside-ambient-magic.json")).toBe("Compendium.pf2e.feat-effects.Item.Effect: Turn Aside Ambient Magic");
  });
  it.skipIf(pf2e.missing)("Dueling Parry's own rules upgrade the shared +1: two AdjustModifier rules on parry-bonus, +2 with a hand free and 0 with none (#3331)", () => {
    const rules = JSON.parse(readFileSync(join(pf2e.packsDir, "feats/class/fighter/level-2/dueling-parry.json"), "utf8")).system.rules;
    const adjust = rules.filter((r) => r.key === "AdjustModifier");
    expect(adjust).toHaveLength(2);
    for (const r of adjust) {
      expect(r.slug).toBe("parry-bonus");
      expect(r.selector).toBe("ac");
    }
    expect(adjust.find((r) => r.mode === "upgrade")).toMatchObject({ value: 2, predicate: [{ gte: ["hands-free", 1] }] });
    expect(adjust.find((r) => r.mode === "override")).toMatchObject({ value: 0, predicate: ["hands-free:0"] });
    const shared = JSON.parse(readFileSync(join(pf2e.packsDir, "equipment-effects/effect-parry.json"), "utf8")).system.rules;
    expect(shared.find((r) => r.key === "FlatModifier")).toMatchObject({ slug: "parry-bonus", selector: "ac", type: "circumstance", value: 1 });
  });
  it.skipIf(pf2e.missing)("Crash Against Me is filtered by the actor's skin-hard-as-horn roll options; Elemental Assault by Dualborn", () => {
    const crash = JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects", "effect-crash-against-me.json"), "utf8"));
    expect(legalChoices(crash, actorStub({ rollOptions: ["skin-hard-as-horn:piercing"] }))[0].options.map((o) => o.value)).toEqual(["piercing"]);
    const ea = JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects", "effect-elemental-assault.json"), "utf8"));
    expect(legalChoices(ea, actorStub({ rollOptions: ["feat:dualborn", "dualborn:earth"] }))[0].options.map((o) => o.value)).toEqual(["bludgeoning"]);
  });
});

// #3211 self:level comparison and Precious Ammunition.
// LIVE SHAPE (read-only, ops-verifier): actor.getRollOptions() is an Array of strings and exposes `self:level:<n>` beside
// `self:size:<n>` (seen live for levels 1, 2, 3, 8 and 11). Levels 13 and 14 were NOT read live (UNVERIFIED; same pattern, the
// parser takes any digit level). Pack text (feat-effects "Effect: Precious Ammunition"): ChoiceSet adamantine gated by
// `{gte: ["self:level", 14]}`, then cold-iron and silver.
const levelOptions = (n) => new Set([`self:level:${n}`, "self:size:2", "self:size:medium", "self:type:character"]);
const liveLevelActor = (n) => actorStub({ rollOptions: [`self:level:${n}`, "self:size:2", "self:size:medium"] }); // an Array, as getRollOptions() returns
describe("testPredicate level comparison (#3211)", () => {
  it("gte/gt/lte/lt on self:level compare against the level, at the boundary (13 vs 14)", () => {
    expect(testPredicate({ gte: ["self:level", 14] }, levelOptions(14))).toBe(true);
    expect(testPredicate({ gte: ["self:level", 14] }, levelOptions(13))).toBe(false);
    expect(testPredicate({ gt: ["self:level", 14] }, levelOptions(14))).toBe(false);
    expect(testPredicate({ gt: ["self:level", 13] }, levelOptions(14))).toBe(true);
    expect(testPredicate({ lte: ["self:level", 13] }, levelOptions(13))).toBe(true);
    expect(testPredicate({ lte: ["self:level", 13] }, levelOptions(14))).toBe(false);
    expect(testPredicate({ lt: ["self:level", 14] }, levelOptions(13))).toBe(true);
    expect(testPredicate({ lt: ["self:level", 14] }, levelOptions(14))).toBe(false);
  });
  it("reads multi-digit levels as numbers, not strings (11 is below 14, 20 above)", () => {
    expect(testPredicate({ gte: ["self:level", 14] }, levelOptions(11))).toBe(false);
    expect(testPredicate({ gte: ["self:level", 14] }, levelOptions(20))).toBe(true);
    expect(testPredicate({ gte: ["self:level", 2] }, levelOptions(11))).toBe(true);
  });
  it("an actor with no readable level throws, so the ChoiceSet is dropped", () => {
    expect(() => testPredicate({ gte: ["self:level", 14] }, new Set())).toThrow();
    expect(() => testPredicate({ gte: ["self:level", 14] }, new Set(["self:level:high"]))).toThrow();
    expect(() => testPredicate({ gte: ["self:level", 14] }, new Set(["level:14"]))).toThrow();
  });
  it("the size atom still works beside a level option", () => {
    expect(testPredicate({ gte: ["self:size", 3] }, new Set(["self:size:3", "self:level:1"]))).toBe(true);
  });
});
describe("Precious Ammunition (#3211)", () => {
  it("is allow-listed with no allowedChoices (the pack's own level predicate picks the legal set)", () => {
    const e = CHOICE_EFFECT_ALLOWLIST["precious-ammunition"];
    expect(e).toMatchObject({ allowDays: false, requiresRaging: false, endsWithCombat: false });
    expect(e.allowedChoices).toBeUndefined();
    expect(e.note).toMatch(/adamantine/i);
  });
  it("on the live-shaped effect item: cold iron and silver at level 13, all three at level 14, none dropped silently at an unreadable level", () => {
    const eff = { name: "Effect: Precious Ammunition", flags: { pf2e: { rulesSelections: {} } }, system: { rules: [{ key: "ChoiceSet", flag: "material", choices: [{ label: "Adamantine", value: "adamantine", predicate: [{ gte: ["self:level", 14] }] }, { label: "Cold Iron", value: "cold-iron" }, { label: "Silver", value: "silver" }] }] } };
    expect(legalChoices(eff, liveLevelActor(13))[0].options.map((o) => o.value)).toEqual(["cold-iron", "silver"]);
    expect(legalChoices(eff, liveLevelActor(14))[0].options.map((o) => o.value)).toEqual(["adamantine", "cold-iron", "silver"]);
    expect(legalChoices(eff, actorStub())).toBeNull();
    expect(applyChoice(eff, liveLevelActor(13), { ruleIndex: 0, value: "adamantine" })).toBeNull();
    expect(applyChoice(eff, liveLevelActor(14), { ruleIndex: 0, value: "adamantine" }).flags.pf2e.rulesSelections.material).toBe("adamantine");
  });
  it.skipIf(pf2e.missing)("against the real pack ChoiceSet: cold iron and silver at 13, all three at 14, null when the level is unreadable", () => {
    const eff = JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects", "effect-precious-ammunition.json"), "utf8"));
    expect(legalChoices(eff, liveLevelActor(13))[0].options.map((o) => o.value)).toEqual(["cold-iron", "silver"]);
    expect(legalChoices(eff, liveLevelActor(14))[0].options.map((o) => o.value)).toEqual(["adamantine", "cold-iron", "silver"]);
    expect(legalChoices(eff, actorStub())).toBeNull();
    const link = JSON.parse(readFileSync(join(pf2e.packsDir, "feats/archetype/eldritch-archer/precious-ammunition.json"), "utf8")).system.selfEffect.uuid;
    expect(link).toBe("Compendium.pf2e.feat-effects.Item.Effect: Precious Ammunition");
  });
});

// #3213 owned-item choices (Ghost Strike, Starlit Transformation, Prayer-Touched Weapon, Tail Toxin).
// LIVE SHAPE (read-only, ops-verifier, live v0.134.424): the Tail Toxin effect item has slug `effect-tail-toxin` (item.slug and
// system.slug); rule 0 ChoiceSet has NO `flag` and choices {ownedItems:true, predicate:[{or:["item:damage:type:slashing",
// "item:damage:type:piercing"]}], types:["weapon"]}; rule 1 FlatModifier selector `{item|flags.system.rulesSelections.effectTailToxin}-damage`.
// The system's ChoiceSet default flag is `typeof flag=="string"&&flag.length>0 ? flag.replace(/[^-a-z0-9]/gi,"") : sluggify(this.slug ??
// this.item.slug ?? this.item.name, {camel:"dromedary"})`, stored at item.flags.pf2e.rulesSelections[flag]. `item.system.equipped` has
// carryType (held|worn|stowed) and value (boolean). UNVERIFIED live: no Tail Toxin effect existed on any actor, so the stored selection
// shape was not read from a live item (the Task 2 gate, persistent poison on the kobold's next hit, is the proof).
const weaponItem = (id, carryType, { value = carryType === "held" || carryType === "worn", category = "martial", options = [] } = {}) => ({
  id,
  name: id,
  type: "weapon",
  system: { category, equipped: { carryType, value } },
  getRollOptions: (prefix) => (prefix === "item" ? options : []), // an Array, as a live item returns
});
const SLASHING = ["item:damage:type:slashing", "item:melee"];
const BLUDGEONING = ["item:damage:type:bludgeoning", "item:melee"];
describe("owned-item allow-list entries (#3213)", () => {
  const ADMITTED = ["ghost-strike", "starlit-transformation", "prayer-touched-weapon", "tail-toxin"];
  it("the four feats are allow-listed (no days, no rage, not ended by combat) with a note; Poison Weapon is not", () => {
    for (const slug of ADMITTED) {
      const e = CHOICE_EFFECT_ALLOWLIST[slug];
      expect(e, slug).toBeTruthy();
      expect(e.allowDays, slug).toBe(false);
      expect(e.requiresRaging, slug).toBe(false);
      expect(e.endsWithCombat, slug).toBe(false);
      expect(e.allowedChoices, slug).toBeUndefined();
      expect(e.note.length, slug).toBeGreaterThan(20);
    }
    expect(CHOICE_EFFECT_ALLOWLIST["poison-weapon"]).toBeUndefined();
  });
  it("only Prayer-Touched Weapon and Tail Toxin are equippedOnly; only Prayer-Touched Weapon needs the divine-cast gates", () => {
    expect(ADMITTED.filter((s) => CHOICE_EFFECT_ALLOWLIST[s].equippedOnly === true).sort()).toEqual(["prayer-touched-weapon", "tail-toxin"]);
    expect(ADMITTED.filter((s) => CHOICE_EFFECT_ALLOWLIST[s].requiresDivineSlotCast === true)).toEqual(["prayer-touched-weapon"]);
    expect(CHOICE_EFFECT_ALLOWLIST["prayer-touched-weapon"].requiresLastActionDivineCast).toBe(true);
    expect(CHOICE_EFFECT_ALLOWLIST["tail-toxin"].requiresDivineSlotCast).toBeUndefined();
  });
});

describe("legalChoices equippedOnly (#3213)", () => {
  const ownedSet = { key: "ChoiceSet", flag: "weapon", choices: { ownedItems: true, types: ["weapon"] } };
  const effect = { name: "Effect: X", system: { rules: [ownedSet] } };
  const actor = actorStub({
    items: [weaponItem("held", "held"), weaponItem("worn", "worn"), weaponItem("stowed", "stowed"), { id: "bare", name: "bare", type: "weapon", system: { category: "simple" } }],
  });
  it("without the flag every owned weapon is legal", () => {
    expect(legalChoices(effect, actor)[0].options.map((o) => o.value)).toEqual(["held", "worn", "stowed", "bare"]);
    expect(legalChoices(effect, actor, undefined, {})[0].options.map((o) => o.value)).toEqual(["held", "worn", "stowed", "bare"]);
  });
  it("with equippedOnly only held or worn weapons are legal (stowed and no-equipped-data are not)", () => {
    expect(legalChoices(effect, actor, undefined, { equippedOnly: true })[0].options.map((o) => o.value)).toEqual(["held", "worn"]);
  });
  it("agrees with the item:equipped roll option the system derives (one shared rule, so they cannot disagree)", () => {
    const rule = { key: "ChoiceSet", choices: { ownedItems: true, types: ["weapon"], predicate: ["item:equipped"] } };
    const fallbackActor = actorStub({ items: [weaponItem("held", "held"), weaponItem("stowed", "stowed"), { id: "v", name: "v", type: "weapon", system: { equipped: { value: true } } }, { id: "w", name: "w", type: "weapon", system: { equipped: { carryType: "worn", value: false } } }].map((i) => ({ ...i, getRollOptions: undefined })) });
    const viaPredicate = legalChoices({ system: { rules: [rule] } }, fallbackActor)[0].options.map((o) => o.value);
    const viaFlag = legalChoices(effect, fallbackActor, undefined, { equippedOnly: true })[0].options.map((o) => o.value);
    expect(viaFlag).toEqual(viaPredicate);
    expect(viaFlag).toEqual(["held", "v", "w"]);
  });
  it("a stowed-only actor has no legal option (not offered)", () => {
    const stowedOnly = actorStub({ items: [weaponItem("stowed", "stowed")] });
    expect(legalChoices(effect, stowedOnly, undefined, { equippedOnly: true })[0].options).toEqual([]);
  });
  it("applyChoice enforces equippedOnly on the pick (a stowed weapon is rejected)", () => {
    const cfg = { equippedOnly: true };
    expect(applyChoice(effect, actor, { ruleIndex: 0, value: "held" }, undefined, cfg).system.rules[0].selection).toBe("held");
    expect(applyChoice(effect, actor, { ruleIndex: 0, value: "stowed" }, undefined, cfg)).toBeNull();
    expect(applyChoice(effect, actor, { ruleIndex: 0, value: "stowed" }, undefined, {}).system.rules[0].selection).toBe("stowed");
  });
});

describe("selectChoice flagless ChoiceSet default (#3213)", () => {
  const flagless = (extra = {}) => ({
    name: "Effect: Tail Toxin",
    system: { slug: "effect-tail-toxin", rules: [{ key: "ChoiceSet", choices: { ownedItems: true, types: ["weapon"] }, ...extra }] },
  });
  it("mirrors the pick under the camel-cased effect slug, as the system's default flag does", () => {
    expect(selectChoice(flagless(), 0, "w1").flags.pf2e.rulesSelections.effectTailToxin).toBe("w1");
  });
  it("prefers the rule's own slug, then the item slug, then the name", () => {
    expect(selectChoice(flagless({ slug: "my-pick" }), 0, "w1").flags.pf2e.rulesSelections.myPick).toBe("w1");
    const noSlug = { name: "Effect: Tail Toxin", slug: "effect-tail-toxin", system: { rules: flagless().system.rules } };
    expect(selectChoice(noSlug, 0, "w1").flags.pf2e.rulesSelections.effectTailToxin).toBe("w1");
    const nameOnly = { name: "Tail Toxin", system: { rules: flagless().system.rules } };
    expect(selectChoice(nameOnly, 0, "w1").flags.pf2e.rulesSelections.tailToxin).toBe("w1");
  });
  it("treats an empty flag as flagless; a string flag is unchanged and no other key is written", () => {
    expect(selectChoice(flagless({ flag: "" }), 0, "w1").flags.pf2e.rulesSelections.effectTailToxin).toBe("w1");
    const out = selectChoice(flagless({ flag: "weapon" }), 0, "w1");
    expect(out.flags.pf2e.rulesSelections).toEqual({ weapon: "w1" });
  });
  it("keeps selections already on the effect and does not mutate the source", () => {
    const src = { ...flagless(), flags: { pf2e: { rulesSelections: { other: "x" } } } };
    const out = selectChoice(src, 0, "w1");
    expect(out.flags.pf2e.rulesSelections).toEqual({ other: "x", effectTailToxin: "w1" });
    expect(src.flags.pf2e.rulesSelections).toEqual({ other: "x" });
  });
});

describe("owned-item feats against the real pack (#3213)", () => {
  const packJson = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
  const effectOf = (name) => packJson(`feat-effects/${name}.json`);
  it.skipIf(pf2e.missing)("each real feat/action links the effect the entry assumes, and each ChoiceSet is interpretable", () => {
    const link = (rel) => packJson(rel).system.selfEffect.uuid;
    expect(link("feats/archetype/ghost-hunter/ghost-strike.json")).toBe("Compendium.pf2e.feat-effects.Item.Effect: Ghost Strike");
    expect(link("actions/archetype/starlit-sentinel/starlit-transformation.json")).toBe("Compendium.pf2e.feat-effects.Item.Effect: Starlit Transformation");
    expect(link("feats/class/shared-class-feats/level-4/prayer-touched-weapon.json")).toBe("Compendium.pf2e.feat-effects.Item.Effect: Prayer-Touched Weapon");
    expect(link("actions/ancestry/kobold/tail-toxin.json")).toBe("Compendium.pf2e.feat-effects.Item.Effect: Tail Toxin");
    for (const n of ["effect-ghost-strike", "effect-starlit-transformation", "effect-prayer-touched-weapon", "effect-tail-toxin"]) {
      expect(legalChoices(effectOf(n), actorStub()), n).toHaveLength(1);
    }
  });
  it.skipIf(pf2e.missing)("Ghost Strike keeps melee weapons only (not ranged, not unarmed); the unflagged-by-predicate effects keep every weapon", () => {
    const actor = actorStub({
      items: [
        weaponItem("sword", "held", { options: SLASHING }),
        weaponItem("bow", "held", { options: ["item:damage:type:piercing", "item:ranged"] }),
        weaponItem("fist", "held", { category: "unarmed", options: ["item:damage:type:bludgeoning", "item:melee"] }),
      ],
    });
    expect(legalChoices(effectOf("effect-ghost-strike"), actor)[0].options.map((o) => o.value)).toEqual(["sword"]);
    expect(legalChoices(effectOf("effect-starlit-transformation"), actor)[0].options.map((o) => o.value)).toEqual(["sword", "bow"]);
  });
  it.skipIf(pf2e.missing)("Tail Toxin offers only wielded slashing or piercing weapons; the pick lands under the flag its damage rule reads", () => {
    const eff = effectOf("effect-tail-toxin");
    const cfg = CHOICE_EFFECT_ALLOWLIST["tail-toxin"];
    const actor = actorStub({
      items: [
        weaponItem("sword", "held", { options: SLASHING }),
        weaponItem("club", "held", { options: BLUDGEONING }),
        weaponItem("spear", "stowed", { options: ["item:damage:type:piercing", "item:melee"] }),
      ],
    });
    expect(legalChoices(eff, actor, undefined, cfg)[0].options.map((o) => o.value)).toEqual(["sword"]);
    const out = applyChoice(eff, actor, { ruleIndex: 0, value: "sword" }, undefined, cfg);
    const selector = out.system.rules[1].selector;
    const flag = /rulesSelections\.([A-Za-z]+)\}/.exec(selector)[1];
    expect(out.flags.pf2e.rulesSelections[flag]).toBe("sword");
    expect(flag).toBe("effectTailToxin");
    expect(applyChoice(eff, actor, { ruleIndex: 0, value: "spear" }, undefined, cfg)).toBeNull();
    expect(legalChoices(eff, actorStub({ items: [weaponItem("spear", "stowed", { options: SLASHING })] }), undefined, cfg)[0].options).toEqual([]);
  });
  it.skipIf(pf2e.missing)("Prayer-Touched Weapon offers only wielded weapons; Ghost Strike's pick uses its own string flag unchanged", () => {
    const actor = actorStub({ items: [weaponItem("sword", "held", { options: SLASHING }), weaponItem("pack", "stowed", { options: SLASHING })] });
    const cfg = CHOICE_EFFECT_ALLOWLIST["prayer-touched-weapon"];
    expect(legalChoices(effectOf("effect-prayer-touched-weapon"), actor, undefined, cfg)[0].options.map((o) => o.value)).toEqual(["sword"]);
    const gs = applyChoice(effectOf("effect-ghost-strike"), actor, { ruleIndex: 0, value: "sword" }, undefined, CHOICE_EFFECT_ALLOWLIST["ghost-strike"]);
    expect(gs.flags.pf2e.rulesSelections).toEqual({ effectGhostStrike: "sword" });
  });
});

// #3214 Task 3: the numeric atom `skill:<slug>:rank`. Live shape (read-only query on v0.134.428): a CHARACTER's getRollOptions() is an
// Array that exposes `skill:<slug>:rank:<n>` (e.g. `skill:crafting:rank:1`, `skill:medicine:rank:2`) plus `perception:rank:<n>`; an NPC's
// actor.skills entries have `rank: null` and its getRollOptions() has NO `skill:*` option at all. So the atom reads the numeric option and
// an NPC throws (the ChoiceSet is dropped, never defaulted to untrained): NPC-owned feats using this atom are never offered (known limit).
describe("testPredicate skill rank (#3214)", () => {
  const character = (...ranks) => new Set(ranks.map(([slug, n]) => `skill:${slug}:rank:${n}`));
  // #3348: what actorRollOptions produces for an unlinked NPC: no skill:* option, plus the module's marker.
  const npc = new Set(["self:level:3", "self:size:2", "self:trait:humanoid", NO_SKILL_RANKS_OPTION]);
  it("gte/gt/lte/lt compare the character's rank at the boundary", () => {
    const o = character(["crafting", 4], ["acrobatics", 2], ["arcana", 3]);
    expect(testPredicate({ gte: ["skill:crafting:rank", 4] }, o)).toBe(true);
    expect(testPredicate({ gte: ["skill:arcana:rank", 4] }, o)).toBe(false);
    expect(testPredicate({ lte: ["skill:acrobatics:rank", 2] }, o)).toBe(true);
    expect(testPredicate({ lte: ["skill:arcana:rank", 2] }, o)).toBe(false);
    expect(testPredicate({ gt: ["skill:acrobatics:rank", 2] }, o)).toBe(false);
    expect(testPredicate({ lt: ["skill:acrobatics:rank", 3] }, o)).toBe(true);
  });
  it("untrained (0) is read as a number, not as missing", () => {
    expect(testPredicate({ lte: ["skill:stealth:rank", 0] }, character(["stealth", 0]))).toBe(true);
    expect(testPredicate({ gte: ["skill:stealth:rank", 1] }, character(["stealth", 0]))).toBe(false);
  });
  it("an NPC's rank is unproven: every comparison is false (#3348)", () => {
    for (const op of ["gte", "gt", "lte", "lt"]) expect(testPredicate({ [op]: ["skill:religion:rank", 2] }, npc), op).toBe(false);
  });
  it("a negated unproven rank throws, never reading true by default (#3348)", () => {
    expect(() => testPredicate({ not: { gte: ["skill:religion:rank", 4] } }, npc)).toThrow();
    expect(() => testPredicate({ nor: [{ lte: ["skill:arcana:rank", 2] }] }, npc)).toThrow();
    expect(() => testPredicate({ not: { or: [{ gte: ["skill:religion:rank", 4] }, "x"] } }, npc)).toThrow();
    expect(() => testPredicate({ not: { and: ["self:trait:humanoid", { gte: ["skill:religion:rank", 4] }] } }, npc)).toThrow();
  });
  it("an NPC's unrelated predicates evaluate normally (#3348)", () => {
    expect(testPredicate({ not: "self:trait:humanoid" }, npc)).toBe(false);
    expect(testPredicate({ not: "self:trait:undead" }, npc)).toBe(true);
    expect(testPredicate({ gte: ["self:size", 2] }, npc)).toBe(true);
    expect(testPredicate({ lt: ["self:size", 2] }, npc)).toBe(false);
    expect(testPredicate({ not: { gte: ["self:level", 5] } }, npc)).toBe(true);
    expect(testPredicate({ or: [{ gte: ["skill:religion:rank", 4] }, "self:trait:humanoid"] }, npc)).toBe(true);
  });
  it("a negation after an unproven comparison elsewhere is not poisoned (#3348)", () => {
    expect(testPredicate([{ gte: ["skill:religion:rank", 4] }, { not: "self:trait:undead" }], npc)).toBe(false);
    expect(testPredicate({ and: [{ lt: ["skill:religion:rank", 1] }, { not: { gte: ["self:level", 9] } }] }, npc)).toBe(false);
  });
  it("a character without the marker keeps its ranks, and an unreadable one throws (#3348)", () => {
    expect(testPredicate({ not: { gte: ["skill:religion:rank", 4] } }, character(["religion", 3]))).toBe(true);
    expect(() => testPredicate({ gte: ["skill:crafting:rank", 1] }, new Set(["self:level:3"]))).toThrow();
  });
  it("an unknown slug or an unreadable rank throws, never defaulting to untrained", () => {
    expect(() => testPredicate({ gte: ["skill:crafting:rank", 4] }, character(["arcana", 4]))).toThrow();
    expect(() => testPredicate({ gte: ["skill:crafting:rank", 4] }, new Set(["skill:crafting:rank:expert", "skill:crafting:rank"]))).toThrow();
    expect(() => testPredicate({ gte: ["skill:crafting:rank", 4] }, new Set(["skill:crafting:rank:"]))).toThrow();
  });
  it("another atom shape still throws, and the size and level atoms still work", () => {
    const o = new Set(["skill:crafting:rank:2", "self:level:5", "self:size:3", "perception:rank:2"]);
    for (const atom of ["self:perception", "perception:rank", "skill::rank", "skill:Crafting:rank", "skill:crafting:rank:2", "skill:crafting", "skill:a b:rank", "skill:crafting:ranks"]) {
      expect(() => testPredicate({ gte: [atom, 1] }, o), atom).toThrow();
    }
    expect(testPredicate({ gte: ["self:level", 5] }, o)).toBe(true);
    expect(testPredicate({ gte: ["self:size", 3] }, o)).toBe(true);
  });
  it("the atom must be exactly skill:<slug>:rank (a longer atom does not borrow a shorter one's reader)", () => {
    expect(() => testPredicate({ gte: ["skill:crafting:rank:rank", 1] }, new Set(["skill:crafting:rank:rank:3", "skill:crafting:rank:3"]))).toThrow();
  });
  it("is not confused by another skill's rank option sharing a prefix", () => {
    expect(testPredicate({ gte: ["skill:lore:rank", 2] }, new Set(["skill:lore:rank:2", "skill:lore-x:rank:0"]))).toBe(true);
  });
});

describe("skill rank against the real pack (#3214)", () => {
  const packJson = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
  const skills = Object.fromEntries(["acrobatics", "arcana", "athletics", "crafting"].map((s) => [s, { label: `PF2E.Skill.${s}` }]));
  const withSkills = () => { globalThis.CONFIG = { PF2E: { skills } }; };
  const stub = (type, rollOptions) => ({ type, getRollOptions: () => rollOptions, items: [] });
  afterEach(() => { delete globalThis.CONFIG; });
  it.skipIf(pf2e.missing)("Memory of Skill offers only skills at rank 2 or lower for a character (live shape: options Array)", () => {
    withSkills();
    const eff = packJson("feat-effects/effect-memory-of-skill.json");
    const actor = stub("character", ["skill:acrobatics:rank:0", "skill:arcana:rank:2", "skill:athletics:rank:3", "skill:crafting:rank:1"]);
    expect(legalChoices(eff, actor)[0].options.map((o) => o.value)).toEqual(["acrobatics", "arcana", "crafting"]);
    expect(applyChoice(eff, actor, { ruleIndex: 0, value: "athletics" })).toBeNull();
    expect(applyChoice(eff, actor, { ruleIndex: 0, value: "arcana" }).flags.pf2e.rulesSelections).toEqual({ skill: "arcana" });
  });
  it.skipIf(pf2e.missing)("Memory of Skill on an NPC offers no option (every lte is unproven), not an error (#3348)", () => {
    withSkills();
    const eff = packJson("feat-effects/effect-memory-of-skill.json");
    const npc = stub("npc", ["self:level:4", "self:size:2"]);
    const result = legalChoices(eff, npc);
    expect(result).not.toBeNull();
    expect(result[0].options).toEqual([]);
    expect(applyChoice(eff, npc, { ruleIndex: 0, value: "arcana" })).toBeNull();
  });
  it.skipIf(pf2e.missing)("Memory of Skill on a hazard also offers nothing (#3348)", () => {
    withSkills();
    const eff = packJson("feat-effects/effect-memory-of-skill.json");
    expect(legalChoices(eff, stub("hazard", ["self:level:4"]))[0].options).toEqual([]);
  });
  it.skipIf(pf2e.missing)("Sacred Defense: the NPC gets only the DC 30 option, the character both (#3348)", () => {
    const eff = packJson("feat-effects/effect-sacred-defense.json");
    const dcOf = (actor) => legalChoices(eff, actor).find((s) => s.flag === "dc" || s.options.some((o) => o.value === 1)).options.map((o) => o.value);
    expect(dcOf(stub("npc", ["self:level:4", "self:size:2"]))).toEqual([1]);
    expect(dcOf(stub("character", ["skill:religion:rank:4"]))).toEqual([1, 3]);
    expect(dcOf(stub("character", ["skill:religion:rank:3"]))).toEqual([1]);
  });
  it.skipIf(pf2e.missing)("Inventive Offensive's second-trait ChoiceSet is skipped below Crafting rank 4 (rule-level skill predicate)", () => {
    const eff = packJson("feat-effects/effect-inventive-offensive.json");
    const gate = eff.system.rules[2];
    expect(testPredicate(gate.predicate, new Set(["skill:crafting:rank:4"]))).toBe(true);
    expect(testPredicate(gate.predicate, new Set(["skill:crafting:rank:3"]))).toBe(false);
  });
});

// #3348 Task 2: choiceSelfEffectEntries for an actor type with no skill ranks. Live-shaped stubs (getRollOptions an Array, type a string).
describe("choiceSelfEffectEntries for an NPC with unproven skill ranks (#3348)", () => {
  const packJson = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
  const item = { id: "i1", slug: "feat-x", name: "Feat X", system: { traits: { value: [] }, frequency: null, actionType: { value: "action" } } };
  const stub = (type, rollOptions) => ({ type, getRollOptions: () => rollOptions, items: [] });
  const build = (eff, actor) => choiceSelfEffectEntries(actor, item, { slug: "effect-feat-x", toObject: () => structuredClone(eff) }, { note: "n" }, { cost: 1, isStance: false });
  const lines = (spy) => spy.mock.calls.flat().filter((l) => String(l).includes("dropped: NPC has no skill ranks"));
  afterEach(() => { delete globalThis.CONFIG; vi.restoreAllMocks(); });
  it.skipIf(pf2e.missing)("Memory of Skill: no entries and one log line for an NPC; none for a character", async () => {
    globalThis.CONFIG = { PF2E: { skills: { arcana: { label: "PF2E.Skill.arcana" }, athletics: { label: "PF2E.Skill.athletics" } } } };
    const eff = packJson("feat-effects/effect-memory-of-skill.json");
    const dbg = vi.spyOn(console, "debug").mockImplementation(() => {});
    expect(await build(eff, stub("npc", ["self:level:4", "self:size:2"]))).toEqual([]);
    expect(lines(dbg)).toEqual(["pf2e-dungeon-crawl | feat-x: dropped: NPC has no skill ranks"]);
    dbg.mockClear();
    expect(await build(eff, stub("character", ["skill:arcana:rank:1", "skill:athletics:rank:3"]))).toHaveLength(1);
    expect(lines(dbg)).toEqual([]);
    // a character with every skill above rank 2 also has an empty list, but is not "no skill ranks": no line
    expect(await build(eff, stub("character", ["skill:arcana:rank:3", "skill:athletics:rank:3"]))).toEqual([]);
    expect(lines(dbg)).toEqual([]);
  });
  it.skipIf(pf2e.missing)("Sacred Defense: an NPC gets only the DC 30 entries (1 x 2 combinations), a rank-4 character gets 4", async () => {
    const eff = packJson("feat-effects/effect-sacred-defense.json");
    const dbg = vi.spyOn(console, "debug").mockImplementation(() => {});
    const npc = await build(eff, stub("npc", ["self:level:4"]));
    expect(npc).toHaveLength(2);
    for (const { entry } of npc) expect(entry.choice.picks[0].value).toBe(1);
    expect(lines(dbg)).toEqual([]);
    expect(await build(eff, stub("character", ["skill:religion:rank:4"]))).toHaveLength(4);
  });
  it("a hazard logs the same line", async () => {
    const eff = { system: { rules: [{ key: "ChoiceSet", flag: "a", choices: { config: "skills", predicate: [{ lte: ["skill:{choice|value}:rank", 2] }] } }], duration: { unit: "rounds", value: 1 } } };
    globalThis.CONFIG = { PF2E: { skills: { arcana: { label: "x" } } } };
    const dbg = vi.spyOn(console, "debug").mockImplementation(() => {});
    expect(await build(eff, stub("hazard", []))).toEqual([]);
    expect(lines(dbg)).toHaveLength(1);
  });
});

// #3360 Task 1: the item:hands-held atom. Live: item.getRollOptions("item") is an Array holding item:melee and item:hands-held:<n> for a held weapon
// and no hands-held option for a stowed one (pf2e.mjs: handsHeld = carryType === "held" ? equipped.handsHeld ?? 1 : 0, emitted only when > 0).
describe("the item:hands-held atom (#3360)", () => {
  const pred = { gt: ["item:hands-held", 0] };
  it("reads :1 and :2, treats a missing hands-held option as 0 when item options are present, throws with no item options", () => {
    expect(testPredicate(pred, new Set(["item:melee", "item:hands-held:1"]))).toBe(true);
    expect(testPredicate(pred, new Set(["item:melee", "item:hands-held:2"]))).toBe(true);
    expect(testPredicate(pred, new Set(["item:melee"]))).toBe(false);
    expect(testPredicate({ gte: ["item:hands-held", 2] }, new Set(["item:hands-held:1"]))).toBe(false);
    expect(() => testPredicate(pred, new Set(["self:level:3"]))).toThrow(/hands held unreadable/);
    expect(() => testPredicate(pred, new Set())).toThrow();
  });
  const weapon = (id, over = {}) => ({ id, name: `W-${id}`, type: "weapon", system: { category: "simple", traits: { value: [] }, range: null, equipped: { carryType: "held", handsHeld: 1 } }, ...over });
  const live = (id, options, over = {}) => weapon(id, { getRollOptions: () => options, ...over });
  const owner = (items) => ({ type: "character", getRollOptions: () => ["self:level:5", "skill:crafting:rank:1"], items });
  it.skipIf(pf2e.missing)("the first set offers only a held melee weapon: live shape (getRollOptions) and compendium shape (equipped data only)", () => {
    const eff = JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects/effect-inventive-offensive.json"), "utf8"));
    const items = [
      live("held", ["item:melee", "item:hands-held:1"]),
      live("two", ["item:melee", "item:hands-held:2"]),
      live("stowed", ["item:melee"]),
      live("bow", ["item:ranged", "item:hands-held:1"]),
      weapon("c-held", { system: { category: "simple", traits: { value: [] }, range: null, equipped: { carryType: "held", handsHeld: 2 } } }),
      weapon("c-held-nohands", { system: { category: "simple", traits: { value: [] }, range: null, equipped: { carryType: "held" } } }),
      weapon("c-stowed", { system: { category: "simple", traits: { value: [] }, range: null, equipped: { carryType: "stowed" } } }),
      weapon("c-ranged", { system: { category: "simple", traits: { value: [] }, range: { value: 60 }, equipped: { carryType: "held", handsHeld: 1 } } }),
    ];
    const first = legalChoices(eff, owner(items))[0];
    expect(first.options.map((o) => o.value)).toEqual(["held", "two", "c-held", "c-held-nohands"]);
  });
});

// #3360 Task 2: Inventive Offensive admitted, its trait lists filtered per weapon. Live shape: items carry getRollOptions("item"),
// system.traits.value an Array of slugs; compendium shape: equipped data only (no getRollOptions).
describe("Inventive Offensive (#3360)", () => {
  const eff = () => JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects/effect-inventive-offensive.json"), "utf8"));
  const cfg = CHOICE_EFFECT_ALLOWLIST["inventive-offensive"];
  const W = (id, traits = [], live = true) => ({
    id, name: `W-${id}`, type: "weapon",
    system: { category: "simple", traits: { value: traits }, range: null, equipped: { carryType: "held", handsHeld: 1 } },
    ...(live ? { getRollOptions: () => ["item:melee", "item:hands-held:1"] } : {}),
  });
  const owner = (type, items, extra = []) => ({ type, getRollOptions: () => ["self:level:5", ...extra], items });
  const flags = (legal) => legal.map((s) => s.flag);
  const vals = (set) => set.options.map((o) => o.value);
  const EIGHT = ["deadly-d6", "disarm", "nonlethal", "shove", "trip", "versatile-b", "versatile-p", "versatile-s"];

  it("has an allow-list entry: endsWithCombat, a note citing the text", () => {
    expect(cfg).toBeTruthy();
    expect(cfg.endsWithCombat).toBe(true);
    expect(cfg.allowDays).toBe(false);
    expect(cfg.dropWeaponTraits).toBe(true);
    expect(cfg.note.length).toBeGreaterThan(20);
  });
  it("traitFamily collapses deadly-* and fatal-*, every other trait is its own family", () => {
    expect(traitFamily("deadly-d6")).toBe("deadly");
    expect(traitFamily("deadly-d10")).toBe("deadly");
    expect(traitFamily("fatal-d12")).toBe("fatal");
    expect(traitFamily("versatile-p")).toBe("versatile-p");
    expect(traitFamily("trip")).toBe("trip");
  });
  it.skipIf(pf2e.missing)("a weapon with trip: neither trait list offers trip; deadly-d10 drops deadly-d6; a plain weapon keeps all eight", () => {
    const actor = owner("character", [W("a", ["trip"]), W("b", ["deadly-d10"]), W("c")], ["skill:crafting:rank:4"]);
    const second = (id, first) => legalChoices(eff(), actor, (x) => x, cfg, [{ ruleIndex: 0, value: id }, { ruleIndex: 1, value: first }]);
    const afterWeapon = (id) => legalChoices(eff(), actor, (x) => x, cfg, [{ ruleIndex: 0, value: id }]);
    expect(flags(afterWeapon("a"))).toEqual(["inventiveOffensiveWeapon", "inventiveOffensiveFirstTrait", "inventiveOffensiveSecondTrait"]);
    expect(vals(afterWeapon("a")[1])).toEqual(EIGHT.filter((t) => t !== "trip"));
    expect(vals(second("a", "shove")[2])).toEqual(EIGHT.filter((t) => t !== "trip" && t !== "shove"));
    expect(vals(afterWeapon("b")[1])).toEqual(EIGHT.filter((t) => t !== "deadly-d6"));
    expect(vals(afterWeapon("c")[1])).toEqual(EIGHT);
  });
  it.skipIf(pf2e.missing)("without a prior weapon pick nothing is filtered, and a config without dropWeaponTraits keeps every trait", () => {
    const actor = owner("character", [W("a", ["trip"])], ["skill:crafting:rank:1"]);
    expect(vals(legalChoices(eff(), actor, (x) => x, cfg)[1])).toEqual(EIGHT);
    expect(vals(legalChoices(eff(), actor, (x) => x, { ...cfg, dropWeaponTraits: false }, [{ ruleIndex: 0, value: "a" }])[1])).toEqual(EIGHT);
  });
  it.skipIf(pf2e.missing)("compendium-shaped weapon (no getRollOptions): the trait filter reads system.traits.value the same way", () => {
    const actor = owner("character", [W("a", ["shove"], false)], ["skill:crafting:rank:1"]);
    const legal = legalChoices(eff(), actor, (x) => x, cfg, [{ ruleIndex: 0, value: "a" }]);
    expect(vals(legal[0])).toEqual(["a"]);
    expect(vals(legal[1])).toEqual(EIGHT.filter((t) => t !== "shove"));
  });
  it.skipIf(pf2e.missing)("an NPC gets two sets (weapon, first trait); a Crafting rank 4 character gets three; the second set hides the first pick", () => {
    const npc = owner("npc", [W("a")]);
    expect(flags(legalChoices(eff(), npc, (x) => x, cfg))).toEqual(["inventiveOffensiveWeapon", "inventiveOffensiveFirstTrait"]);
    const pc = owner("character", [W("a")], ["skill:crafting:rank:4"]);
    expect(legalChoices(eff(), pc, (x) => x, cfg)).toHaveLength(3);
    const third = legalChoices(eff(), pc, (x) => x, cfg, [{ ruleIndex: 0, value: "a" }, { ruleIndex: 1, value: "trip" }])[2];
    expect(vals(third)).not.toContain("trip");
  });
  it.skipIf(pf2e.missing)("the combination list for an NPC with one weapon stays within the cap", async () => {
    const { choiceSelfEffectEntries } = await import("../scripts/combat-leaves-2.mjs");
    const item = { id: "i1", slug: "inventive-offensive", name: "Inventive Offensive", system: { traits: { value: [] }, frequency: null, actionType: { value: "action" } } };
    const build = (actor) => choiceSelfEffectEntries(actor, item, { slug: "effect-inventive-offensive", toObject: () => structuredClone(eff()) }, cfg, { cost: 3, isStance: false });
    globalThis.CONFIG = {};
    const dbg = vi.spyOn(console, "debug").mockImplementation(() => {});
    const one = await build(owner("npc", [W("a", ["trip"])]));
    expect(one).toHaveLength(6); // eight traits minus trip (the weapon has it) minus nonlethal (#3611: not offered)
    expect(one.length).toBeLessThanOrEqual(CHOICE_ENTRIES_PER_FEAT_CAP);
    expect(one[0].entry.choice.picks.map((p) => p.ruleIndex)).toEqual([0, 1]);
    expect(applyChoice(eff(), owner("npc", [W("a", ["trip"])]), one[0].entry.choice, undefined, cfg)).not.toBeNull();
    expect(dbg).not.toHaveBeenCalled();
    dbg.mockRestore();
    delete globalThis.CONFIG;
  });
});

// #3611: the AI's Inventive Offensive offer stays under the cap: one (primary) weapon, no nonlethal, rank 4 offers the 8 best pairs.
describe("Inventive Offensive offer cap (#3611)", () => {
  const eff = () => JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects/effect-inventive-offensive.json"), "utf8"));
  const cfg = CHOICE_EFFECT_ALLOWLIST["inventive-offensive"];
  // live shape: a weapon item with getRollOptions("item"), traits an Array, damage {dice, die} and a numeric striking rune
  const W = (id, { traits = [], dice = 1, die = "d6", striking = 0, live = true, held = true } = {}) => ({
    id, name: `W-${id}`, type: "weapon",
    system: { category: "simple", traits: { value: traits }, range: null, damage: { dice, die }, runes: { striking }, equipped: { carryType: held ? "held" : "worn", handsHeld: held ? 1 : 0 } },
    ...(live ? { getRollOptions: () => (held ? ["item:melee", "item:hands-held:1"] : ["item:melee"]) } : {}),
  });
  const owner = (type, items, extra = []) => ({ type, getRollOptions: () => ["self:level:5", ...extra], items });
  const item = { id: "i1", slug: "inventive-offensive", name: "Inventive Offensive", system: { traits: { value: [] }, frequency: null, actionType: { value: "action" } } };
  let build;
  beforeEach(async () => {
    const { choiceSelfEffectEntries } = await import("../scripts/combat-leaves-2.mjs");
    build = (actor) => choiceSelfEffectEntries(actor, item, { slug: "effect-inventive-offensive", toObject: () => structuredClone(eff()) }, cfg, { cost: 3, isStance: false });
    globalThis.CONFIG = {};
  });
  afterEach(() => { delete globalThis.CONFIG; });
  const traitsOf = (entries) => entries.map((e) => e.entry.choice.picks.map((p) => p.value));
  const weaponsOf = (entries) => [...new Set(entries.map((e) => e.entry.choice.picks[0].value))];

  it("has the reviewed fields: weaponPick primary, the trait preference, and nonlethal absent from both trait sets", () => {
    expect(cfg.weaponPick).toBe("primary");
    expect(cfg.traitPreference).toEqual(["deadly-d6", "trip", "disarm", "shove", "versatile-b", "versatile-p", "versatile-s"]);
    const seven = ["deadly-d6", "disarm", "shove", "trip", "versatile-b", "versatile-p", "versatile-s"];
    expect(cfg.allowedChoices).toEqual({ inventiveOffensiveFirstTrait: seven, inventiveOffensiveSecondTrait: seven });
  });
  it.skipIf(pf2e.missing)("two held weapons offer only the primary (highest average damage) weapon's traits, never nonlethal", async () => {
    const out = await build(owner("npc", [W("a", { die: "d6" }), W("b", { die: "d10" })]));
    expect(weaponsOf(out)).toEqual(["b"]);
    expect(out).toHaveLength(7);
    expect(traitsOf(out).flatMap((p) => p.slice(1))).not.toContain("nonlethal");
  });
  it.skipIf(pf2e.missing)("a striking rune counts toward the average; a tie goes to the first held weapon; a weapon not held is no candidate", async () => {
    expect(weaponsOf(await build(owner("npc", [W("a", { die: "d8" }), W("b", { die: "d6", striking: 1 })])))).toEqual(["b"]); // 2d6 = 7 > d8 = 4.5
    expect(weaponsOf(await build(owner("npc", [W("a", { die: "d8" }), W("b", { die: "d8" })])))).toEqual(["a"]);
    expect(weaponsOf(await build(owner("npc", [W("a", { die: "d12", held: false }), W("b", { die: "d4" })])))).toEqual(["b"]);
  });
  it.skipIf(pf2e.missing)("compendium-shaped weapons (no getRollOptions) are still ranked", async () => {
    const out = await build(owner("npc", [W("a", { die: "d6", live: false }), W("b", { die: "d10", live: false })]));
    expect(weaponsOf(out)).toEqual(["b"]);
  });
  it.skipIf(pf2e.missing)("the weapon's own traits still remove their family: trip, a deadly die", async () => {
    expect(traitsOf(await build(owner("npc", [W("a", { traits: ["trip", "deadly-d10"] })]))).flatMap((p) => p.slice(1)).sort()).toEqual(["disarm", "shove", "versatile-b", "versatile-p", "versatile-s"]);
  });
  it.skipIf(pf2e.missing)("rank 4 (legendary Crafting) offers exactly 8 pairs in preference order, no duplicate pair and no self-pair", async () => {
    const out = await build(owner("character", [W("a"), W("b", { die: "d10" })], ["skill:crafting:rank:4"]));
    const pairs = traitsOf(out);
    expect(out).toHaveLength(8);
    expect(weaponsOf(out)).toEqual(["b"]);
    expect(pairs.map((p) => p.slice(1))).toEqual([
      ["deadly-d6", "trip"], ["deadly-d6", "disarm"], ["deadly-d6", "shove"], ["trip", "disarm"],
      ["deadly-d6", "versatile-b"], ["trip", "shove"], ["deadly-d6", "versatile-p"], ["trip", "versatile-b"],
    ]);
    expect(new Set(pairs.map((p) => [...p.slice(1)].sort().join("+"))).size).toBe(8);
    for (const p of pairs) expect(p[1]).not.toBe(p[2]);
    expect(pairs[0].slice(1)).toEqual(["deadly-d6", "trip"]);
    expect(pairs.flat()).not.toContain("nonlethal");
  });
  it.skipIf(pf2e.missing)("rank 4 with fewer than 8 legal pairs offers all of them", async () => {
    const out = await build(owner("character", [W("a", { traits: ["deadly-d8", "trip", "disarm", "versatile-b"] })], ["skill:crafting:rank:4"])); // shove, versatile-p, versatile-s left: 3 pairs
    expect(out).toHaveLength(3);
  });
  it.skipIf(pf2e.missing)("no held melee weapon offers nothing", async () => {
    expect(await build(owner("npc", [W("a", { held: false })]))).toEqual([]);
    expect(await build(owner("npc", []))).toEqual([]);
  });
  it.skipIf(pf2e.missing)("a feat over the cap with no weaponPick still offers nothing (the cap and its debug line stay)", async () => {
    const dbg = vi.spyOn(console, "debug").mockImplementation(() => {});
    const noPick = { ...cfg, weaponPick: undefined, traitPreference: undefined, allowedChoices: undefined };
    const { choiceSelfEffectEntries } = await import("../scripts/combat-leaves-2.mjs");
    const out = await choiceSelfEffectEntries(owner("npc", [W("a"), W("b")]), item, { slug: "effect-inventive-offensive", toObject: () => structuredClone(eff()) }, noPick, { cost: 3, isStance: false });
    expect(out).toEqual([]);
    expect(dbg.mock.calls.flat().join(" ")).toMatch(/CHOICE_ENTRIES_PER_FEAT_CAP/);
    dbg.mockRestore();
  });
});

describe("unreadableAtoms (#3364)", () => {
  it("plain roll-option strings never count", () => {
    expect(unreadableAtoms(["item:weapon", "not:self:flat-footed"])).toEqual([]);
    expect(unreadableAtoms(undefined)).toEqual([]);
    expect(unreadableAtoms(null)).toEqual([]);
  });
  it("lists a comparison on an atom the module cannot read", () => {
    expect(unreadableAtoms({ gte: ["self:perception", 2] })).toEqual(["self:perception"]);
  });
  it("reads the atoms the module reads (size, level, skill rank, hands-held)", () => {
    expect(unreadableAtoms([{ gte: ["self:size", 2] }, { lt: ["self:level", 14] }, { gte: ["skill:religion:rank", 4] }])).toEqual([]);
    expect(unreadableAtoms({ gt: ["item:hands-held", 0] })).toEqual([]);
  });
  it("reads a {choice|value} placeholder as the skill-rank atom (Memory of Skill)", () => {
    expect(unreadableAtoms({ lte: ["skill:{choice|value}:rank", 2] })).toEqual([]);
    expect(unreadableAtoms({ lte: ["self:{choice|value}:rank", 2] })).toEqual(["self:{choice|value}:rank"]);
  });
  it("recurses through and / or / not / nor and arrays", () => {
    const p = [{ or: [{ gte: ["self:perception", 1] }, { and: [{ not: { lt: ["self:wisdom", 3] } }, { nor: [{ gt: ["self:level", 1] }, { lte: ["foo", 1] }] }] }] }];
    expect(unreadableAtoms(p)).toEqual(["self:perception", "self:wisdom", "foo"]);
  });
});
