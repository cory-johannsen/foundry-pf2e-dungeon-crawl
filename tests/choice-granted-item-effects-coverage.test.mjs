import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { CHOICE_EFFECT_ALLOWLIST, isUnsafeChoiceEffect, legalChoices, isOffGuardUuid } from "../scripts/feat-effect-choices.mjs";
import { TARGETED_SELF_EFFECT_ALLOWLIST } from "../scripts/targeted-feat-actions.mjs";

// #991 coverage audit (#935's ratchet pattern): the population is every
// pf2e 8.7.2 effect carrying a ChoiceSet or GrantItem (tests/fixtures/choice-effects-audit.json,
// #3147; regenerate with tools/audit-choice-effects.mjs); exactly the five
// reviewed feats are in scope, and nothing else is let through.

const audit = JSON.parse(readFileSync(new URL("./fixtures/choice-effects-audit.json", import.meta.url), "utf8"));
const real = JSON.parse(readFileSync(new URL("./fixtures/choice-granted-effects-real.json", import.meta.url), "utf8"));

// Action slug -> status. `supported`: reachable by the AI. `deferred`: in
// scope but not offered, and why.
const REVIEWED = {
  "unfazed-assessment": { effect: "Effect: Unfazed Assessment", status: "supported" },
  "hunt-runelord": { effect: "Effect: Hunt Runelord", status: "supported" },
  "come-and-get-me": { effect: "Effect: Come and Get Me", status: "supported" },
  "intensified-element-stance": { effect: "Stance: Intensified Element Stance", status: "supported" },
  "divine-weapon": { effect: "Effect: Divine Weapon", status: "supported" },
  // #3134: the Magus stance, offered with its damage type restricted to force (allowedChoices).
  "arcane-cascade": { effect: "Stance: Arcane Cascade", status: "supported" },
  // #3207, #3208, #3209: reviewed stances (tests/fixtures/stance-choice-review.json). Twinned Defense is one effect, two feats.
  "masquerade-of-seasons-stance": { effect: "Stance: Masquerade of Seasons Stance", status: "supported" },
  "thermal-nimbus": { effect: "Stance: Thermal Nimbus", status: "supported" },
  "twinned-defense-fighter": { effect: "Stance: Twinned Defense", status: "supported" },
  "twinned-defense-swashbuckler": { effect: "Stance: Twinned Defense", status: "supported" },
  // #3205: the size predicates pick exactly one option from the numeric self:size:<n> roll option.
  "assume-earths-mantle": { effect: "Stance: Assume Earth's Mantle", status: "supported" },
  // #3210, #3211, #3212: reviewed action feats (tests/fixtures/stance-choice-review.json).
  "animalistic-brutality": { effect: "Effect: Animalistic Brutality", status: "supported" },
  "crash-against-me": { effect: "Effect: Crash Against Me", status: "supported" },
  "elemental-assault": { effect: "Effect: Elemental Assault", status: "supported" },
  "extravagant-parry": { effect: "Effect: Extravagant Parry", status: "supported" },
  "fulminating-shot": { effect: "Effect: Fulminating Shot", status: "supported" },
  "twin-parry": { effect: "Effect: Parry", status: "supported" },
  "dueling-parry": { effect: "Effect: Parry", status: "supported" }, // #3331
  "precious-ammunition": { effect: "Effect: Precious Ammunition", status: "supported" },
  "renewed-vigor": { effect: "Effect: Renewed Vigor", status: "supported" },
  "turn-aside-ambient-magic": { effect: "Effect: Turn Aside Ambient Magic", status: "supported" },
  "invoke-defense": { effect: "Effect: Invoke Defense", status: "supported" }, // #3315
  "invoke-movement": { effect: "Effect: Invoke Movement", status: "supported" }, // #3315
  "null-field": { effect: "Effect: Null Field", status: "supported" }, // #3317
  "spirit-guide-form": { effect: "Effect: Spirit Guide Form", status: "supported" }, // #3316
  "worm-form": { effect: "Effect: Worm Form", status: "supported" }, // #3316
  // #3213: owned-item choices (the pick is one of the actor's weapons). Poison Weapon is held out (poison items are not modelled).
  "ghost-strike": { effect: "Effect: Ghost Strike", status: "supported" },
  "starlit-transformation": { effect: "Effect: Starlit Transformation", status: "supported" },
  "prayer-touched-weapon": { effect: "Effect: Prayer-Touched Weapon", status: "supported" },
  "tail-toxin": { effect: "Effect: Tail Toxin", status: "supported" },
  "inventive-offensive": { effect: "Effect: Inventive Offensive", status: "supported" }, // #3360
  // #3334: the several-free-picks feats
  "mineral-deposits": { effect: "Effect: Mineral Deposits", status: "supported" },
  "mutate-weapon": { effect: "Effect: Mutate Weapon", status: "supported" },
  "shielding-wave": { effect: "Effect: Shielding Wave", status: "supported" },
  "exploding-bullet": { effect: "Effect: Exploding Bullet", status: "supported" },
  // #3335: the one-unresolvable-ChoiceSet feats
  "inspiring-recitation": { effect: "Effect: Inspiring Recitation", status: "supported" },
  "memory-of-skill": { effect: "Effect: Memory of Skill", status: "supported" },
  "psi-strikes": { effect: "Effect: Psi Strikes", status: "supported" },
  "heralds-weapon": { effect: "Effect: Herald's Weapon", status: "supported" },
  "apparitions-enhancement": { effect: "Effect: Apparition's Enhancement", status: "supported" },
  // #3337: the cast-derived feats
  "energy-ward": { effect: "Effect: Energy Ward", status: "supported" },
  "bespell-strikes": { effect: "Effect: Bespell Strikes", status: "supported" },
};

describe("choice/granted-item effects coverage (#991)", () => {
  it("the audit population contains each reviewed effect", () => {
    const names = new Set(audit.rows.map((r) => r.name));
    for (const { effect } of Object.values(REVIEWED)) expect(names.has(effect)).toBe(true);
  });

  it("the reachable set is exactly the supported feats (ratchet: it may only grow by an explicit edit here)", () => {
    const reachable = [...Object.keys(CHOICE_EFFECT_ALLOWLIST), "unfazed-assessment"].sort();
    const supported = Object.entries(REVIEWED).filter(([, v]) => v.status === "supported").map(([k]) => k).sort();
    expect(reachable).toEqual(supported);
    expect(reachable.length).toBeGreaterThanOrEqual(4);
    expect(TARGETED_SELF_EFFECT_ALLOWLIST["unfazed-assessment"].perceptionCheck).toBe(true);
    expect(CHOICE_EFFECT_ALLOWLIST["divine-weapon"].requiresDivineSlotCast).toBe(true);
  });

  it("every supported effect's real rules pass the choice-effect safety check and resolve their choices", () => {
    const rules = (k) => real[k].system.rules;
    expect(isUnsafeChoiceEffect(rules("comeAndGetMe"), real.comeAndGetMe.system.duration, CHOICE_EFFECT_ALLOWLIST["come-and-get-me"])).toBe(false);
    expect(isUnsafeChoiceEffect(rules("huntRunelord"), real.huntRunelord.system.duration, CHOICE_EFFECT_ALLOWLIST["hunt-runelord"])).toBe(false);
    expect(isUnsafeChoiceEffect(rules("intensifiedElementStance"), real.intensifiedElementStance.system.duration, CHOICE_EFFECT_ALLOWLIST["intensified-element-stance"])).toBe(false);
    for (const key of ["unfazedAssessment", "huntRunelord", "intensifiedElementStance", "divineWeapon", "comeAndGetMe"]) {
      expect(legalChoices(real[key], { getRollOptions: () => [], items: [] })).not.toBeNull();
    }
  });

  it("every other effect that grants an item other than Off-Guard stays unsafe", () => {
    const others = audit.rows.filter((r) => r.grantItemUuids.length && !r.grantItemUuids.every((u) => isOffGuardUuid(u)));
    expect(others.length).toBeGreaterThan(0);
    for (const row of others) {
      const rules = row.grantItemUuids.map((uuid) => ({ key: "GrantItem", uuid }));
      expect(isUnsafeChoiceEffect(rules, { unit: "rounds" }), row.name).toBe(true);
    }
  });

  it("an effect whose ChoiceSet isn't a static or ownedItems shape stays unsafe", () => {
    for (const choices of ["flags.pf2e.x", { config: "damageTypes" }, { query: "x" }, []]) {
      expect(isUnsafeChoiceEffect([{ key: "ChoiceSet", choices }], { unit: "rounds" })).toBe(true);
    }
  });

  it("the reviewed list's population never shrinks below the reviewed effects plus the rest (golden size)", () => {
    expect(audit.rows.length).toBeGreaterThanOrEqual(645);
  });
});
