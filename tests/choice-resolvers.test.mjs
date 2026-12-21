import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { resolveChoiceSource, isResolvableChoices } from "../scripts/choice-resolvers.mjs";
import { isInterpretableChoiceSet, legalChoices, isUnsafeChoiceEffect, applyChoice } from "../scripts/feat-effect-choices.mjs";

// #3214 Task 2. Live shape, from the installed pf2e 8.7.2 system source (ChoiceSetRuleElement) and read-only live queries on v0.134.428:
//  - `config` choices come from CONFIG.PF2E[<config>] (an object key -> label string or {label, ...}); the value is the KEY, a string.
//    CONFIG.PF2E.skills keys are the skill slugs (values `{label: "PF2E.Skill.Acrobatics", attribute}`), CONFIG.PF2E.energyDamageTypes
//    keys acid..void, CONFIG.PF2E.ranks keys "1".."10" (SPELL ranks: "PF2E.Rank1"...). `config: "ranks"` is NOT proficiencyRanks
//    (untrained..legendary) nor proficiencyLevels ("0".."4"); the pack's ChoiceSets (Energy Ablation, Impelling Symbol) read spell ranks.
//  - `attacks: true` choices are actor.system.actions entries (character or npc only) whose `item` is a melee or weapon item; the value is
//    the ITEM SLUG (`item.slug ?? sluggify(item.name)`), which is what the pack's `item:slug:{item|flags.system.rulesSelections.weapon}`
//    predicates compare. (Not the item id: ownedItems choices are the ones whose value is an item id.)
const pf2e = checkPf2eDataDir();
const packEffect = (n) => JSON.parse(readFileSync(join(pf2e.packsDir, `feat-effects/${n}.json`), "utf8"));
const PF2E_CONFIG = {
  skills: { acrobatics: { label: "PF2E.Skill.Acrobatics", attribute: "dex" }, arcana: { label: "PF2E.Skill.Arcana", attribute: "int" }, performance: { label: "PF2E.Skill.Performance", attribute: "cha" } },
  ranks: { 1: "PF2E.Rank1", 2: "PF2E.Rank2", 3: "PF2E.Rank3" },
  energyDamageTypes: { acid: "PF2E.TraitAcid", cold: "PF2E.TraitCold", fire: "PF2E.TraitFire" },
};
const withConfig = (cfg = PF2E_CONFIG) => {
  globalThis.CONFIG = { PF2E: cfg };
};
afterEach(() => {
  delete globalThis.CONFIG;
});
const strike = (item) => ({ label: item.name, slug: item.slug, item });
const weapon = (name, slug, type = "weapon", options = []) => ({ id: `id-${name}`, name, slug, type, getRollOptions: (p) => (p === "item" ? options : []) });
const live = ({ type = "character", rollOptions = [], actions = [], items = [] } = {}) => ({ type, getRollOptions: () => rollOptions, items, system: { actions } });
const effectWith = (choices, extra = {}) => ({ system: { rules: [{ key: "ChoiceSet", flag: "f", choices, ...extra }] } });
const localize = (k) => k.replace(/^PF2E\./, "");

describe("isResolvableChoices / isInterpretableChoiceSet (#3214)", () => {
  it("accepts exactly the closed table", () => {
    for (const c of [{ config: "skills" }, { config: "ranks" }, { config: "energyDamageTypes" }, { attacks: true }, { config: "skills", predicate: [] }, { attacks: true, predicate: ["x"] }]) {
      expect(isResolvableChoices(c), JSON.stringify(c)).toBe(true);
      expect(isInterpretableChoiceSet({ choices: c }), JSON.stringify(c)).toBe(true);
    }
  });
  it("rejects every other config, attacks:false, and mixed shapes", () => {
    for (const c of [{ config: "other" }, { config: "damageTypes" }, { config: "proficiencyRanks" }, { config: "__proto__" }, { attacks: false }, { attacks: "yes" }, { attacks: true, types: ["weapon"] }, { attacks: true, config: "skills" }, { unarmedAttacks: true }, { config: 1 }, {}]) {
      expect(isResolvableChoices(c), JSON.stringify(c)).toBe(false);
      expect(isInterpretableChoiceSet({ choices: c }), JSON.stringify(c)).toBe(false);
    }
  });
  it("the existing shapes are unchanged", () => {
    expect(isInterpretableChoiceSet({ choices: [{ value: "a" }] })).toBe(true);
    expect(isInterpretableChoiceSet({ choices: { ownedItems: true, types: ["weapon"] } })).toBe(true);
    expect(isInterpretableChoiceSet({ choices: { ownedItems: true } })).toBe(false);
    expect(isInterpretableChoiceSet({ choices: "skills" })).toBe(false);
  });
  it("an effect with such a ChoiceSet is no longer unsafe, a closed-table violation still is", () => {
    expect(isUnsafeChoiceEffect(effectWith({ attacks: true }).system.rules, { unit: "rounds" })).toBe(false);
    expect(isUnsafeChoiceEffect(effectWith({ config: "levels" }).system.rules, { unit: "rounds" })).toBe(true);
  });
});

describe("resolveChoiceSource (#3214)", () => {
  it("config skills / ranks / energyDamageTypes: keys are the values, labels localized (object or string labels)", () => {
    withConfig();
    expect(resolveChoiceSource({ config: "skills" }, live(), localize)).toEqual([
      { value: "acrobatics", label: "Skill.Acrobatics" },
      { value: "arcana", label: "Skill.Arcana" },
      { value: "performance", label: "Skill.Performance" },
    ]);
    expect(resolveChoiceSource({ config: "ranks" }, live(), localize).map((o) => o.value)).toEqual(["1", "2", "3"]);
    expect(resolveChoiceSource({ config: "energyDamageTypes" }, live(), localize).map((o) => o.value)).toEqual(["acid", "cold", "fire"]);
  });
  it("is null when the system config list is missing or empty (never an empty offer)", () => {
    expect(resolveChoiceSource({ config: "skills" }, live(), localize)).toBeNull(); // no CONFIG at all
    withConfig({ skills: {} });
    expect(resolveChoiceSource({ config: "skills" }, live(), localize)).toBeNull();
    withConfig({ skills: { acrobatics: 5 } });
    expect(resolveChoiceSource({ config: "skills" }, live(), localize)).toBeNull();
  });
  it("attacks: the actor's weapon and unarmed Strikes by item slug, no non-Strike items, none for a non character/npc", () => {
    const actions = [
      strike(weapon("Longsword", "longsword")),
      strike(weapon("Fist", "fist")),
      strike(weapon("Jaws", "jaws", "melee")),
      strike({ name: "Stray spell", slug: "spell", type: "spell" }),
      strike(weapon("No Slug Dagger", undefined)),
      strike(weapon("Longsword", "longsword")), // duplicate value
    ];
    expect(resolveChoiceSource({ attacks: true }, live({ actions }), localize).map((o) => [o.value, o.label])).toEqual([
      ["longsword", "Longsword"],
      ["fist", "Fist"],
      ["jaws", "Jaws"],
      ["no-slug-dagger", "No Slug Dagger"],
    ]);
    expect(resolveChoiceSource({ attacks: true }, live({ type: "hazard", actions }), localize)).toEqual([]);
    expect(resolveChoiceSource({ attacks: true }, live(), localize)).toEqual([]);
  });
  it("any other shape is null", () => {
    expect(resolveChoiceSource({ config: "other" }, live(), localize)).toBeNull();
    expect(resolveChoiceSource({ attacks: false }, live(), localize)).toBeNull();
    expect(resolveChoiceSource({ attacks: true, types: ["weapon"] }, live(), localize)).toBeNull();
    expect(resolveChoiceSource([], live(), localize)).toBeNull();
  });
});

describe("legalChoices with the resolver table (#3214)", () => {
  it("offers the config list, with each choice's {choice|value} predicate substituted by a slug from the list only", () => {
    withConfig();
    const e = effectWith({ config: "skills", predicate: ["trained:{choice|value}"] });
    const actor = live({ rollOptions: ["trained:arcana"] });
    expect(legalChoices(e, actor, localize)[0].options).toEqual([{ value: "arcana", label: "Skill.Arcana" }]);
    expect(legalChoices(effectWith({ config: "skills" }), actor, localize)[0].options).toHaveLength(3);
  });
  it("a config key that is not a plain slug cannot be substituted into a predicate: the ChoiceSet is dropped", () => {
    withConfig({ skills: { "a|b": "x", acrobatics: "y" } });
    expect(legalChoices(effectWith({ config: "skills", predicate: ["trained:{choice|value}"] }), live())).toBeNull();
    withConfig({ skills: { "../flags": "x" } });
    expect(legalChoices(effectWith({ config: "skills", predicate: [{ lte: ["skill:{choice|value}:rank", 2] }] }), live())).toBeNull();
  });
  it("attacks respects the set's own predicate over the Strike item's roll options, and the value is the Strike's slug", () => {
    const actions = [strike(weapon("Bow", "bow", "weapon", ["item:ranged"])), strike(weapon("Sword", "sword", "weapon", ["item:melee"]))];
    const e = effectWith({ attacks: true, predicate: ["item:melee"] });
    expect(legalChoices(e, live({ actions }))[0].options).toEqual([{ value: "sword", label: "Sword" }]);
    expect(legalChoices(effectWith({ attacks: true }), live({ actions }))[0].options.map((o) => o.value)).toEqual(["bow", "sword"]);
  });
  it("an unresolvable config, or a closed-table violation, drops the whole effect", () => {
    withConfig();
    expect(legalChoices(effectWith({ config: "levels" }), live())).toBeNull();
    expect(legalChoices(effectWith({ attacks: true, types: ["weapon"] }), live())).toBeNull();
    delete globalThis.CONFIG;
    expect(legalChoices(effectWith({ config: "skills" }), live())).toBeNull();
  });
  it("applyChoice validates against the resolved list", () => {
    withConfig();
    const e = effectWith({ config: "skills" });
    expect(applyChoice(e, live(), { ruleIndex: 0, value: "arcana" }).flags.pf2e.rulesSelections).toEqual({ f: "arcana" });
    expect(applyChoice(e, live(), { ruleIndex: 0, value: "nature" })).toBeNull();
    expect(applyChoice(e, live(), { ruleIndex: 0, value: "arcana" }, undefined, { allowedChoices: ["acrobatics"] })).toBeNull();
  });
  it("existing static and ownedItems results are byte-identical", () => {
    const e = { system: { rules: [{ key: "ChoiceSet", flag: "s", choices: [{ value: "a", label: "A" }] }] } };
    expect(legalChoices(e, live())).toEqual([{ ruleIndex: 0, flag: "s", options: [{ value: "a", label: "A" }] }]);
  });
  it.skipIf(pf2e.missing)("the real group-2 pack effects resolve: Inspiring Recitation (skills), Psi Strikes, Herald's Weapon, Apparition's Enhancement (attacks)", () => {
    withConfig();
    const actions = [strike(weapon("Warhammer", "warhammer"))];
    expect(legalChoices(packEffect("effect-inspiring-recitation"), live(), localize)[0].options.map((o) => o.value)).toEqual(["acrobatics", "arcana", "performance"]);
    for (const n of ["effect-psi-strikes", "effect-heralds-weapon", "effect-apparitions-enhancement"]) {
      expect(legalChoices(packEffect(n), live({ actions }))[0].options.map((o) => o.value), n).toEqual(["warhammer"]);
    }
    const out = applyChoice(packEffect("effect-heralds-weapon"), live({ actions }), { ruleIndex: 0, value: "warhammer" });
    expect(out.flags.pf2e.rulesSelections).toEqual({ weapon: "warhammer" });
  });
});
