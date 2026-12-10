import { describe, it, expect } from "vitest";
import { STATEFUL_PREDICATE_TYPES, featRequirementsHold, statefulPredicateHolds } from "../scripts/feat-requirement-predicates.mjs";

// #992: closed-world evaluation of the three tracked-state Requirements.

const strikeAction = (over = {}) => ({
  type: "strike",
  index: 0,
  strike: { limb: "spectral-dagger", targetId: "o1", hit: true, dealtDamage: true, damageTypes: ["slashing"], ...over },
});
const HUNGRY = { type: "previousActionWasStrike", weaponSlug: "spectral-dagger", damageType: "spirit" };
const ctx = (over = {}) => ({ lastAction: strikeAction(), bonusDamageTypes: (slug) => (slug === "spectral-dagger" ? ["spirit"] : []), ...over });

describe("previousActionWasStrike (#992)", () => {
  it("holds for the right weapon that hit and dealt the (rule-added) damage type", () => {
    expect(statefulPredicateHolds(HUNGRY, ctx())).toBe(true);
  });
  it("requires BOTH qualifiers: wrong weapon, or right weapon without that damage type, fails", () => {
    expect(statefulPredicateHolds(HUNGRY, ctx({ lastAction: strikeAction({ limb: "dagger" }) }))).toBe(false);
    expect(statefulPredicateHolds(HUNGRY, ctx({ bonusDamageTypes: () => [] }))).toBe(false);
  });
  it("a miss dealt no damage", () => {
    expect(statefulPredicateHolds(HUNGRY, ctx({ lastAction: strikeAction({ hit: false, dealtDamage: false }) }))).toBe(false);
  });
  it("the weapon's own damage types count too", () => {
    const c = ctx({ lastAction: strikeAction({ limb: "flame-tongue", damageTypes: ["fire"] }), bonusDamageTypes: () => [] });
    expect(statefulPredicateHolds({ type: "previousActionWasStrike", damageType: "fire" }, c)).toBe(true);
  });
  it("a bare predicate matches any Strike, even a miss, but never a non-Strike or no record", () => {
    const bare = { type: "previousActionWasStrike" };
    expect(statefulPredicateHolds(bare, ctx({ lastAction: strikeAction({ hit: false, dealtDamage: false }) }))).toBe(true);
    expect(statefulPredicateHolds(bare, ctx({ lastAction: { type: "stride", strike: null } }))).toBe(false);
    expect(statefulPredicateHolds(bare, ctx({ lastAction: { type: "other", strike: strikeAction().strike } }))).toBe(false);
    expect(statefulPredicateHolds(bare, ctx({ lastAction: null }))).toBe(false);
  });
  it("with an opponent, only the creature that Strike targeted", () => {
    expect(statefulPredicateHolds(HUNGRY, ctx(), { id: "o1" })).toBe(true);
    expect(statefulPredicateHolds(HUNGRY, ctx(), { id: "o2" })).toBe(false);
  });
});

describe("courseOfActionActive / swornOathAgainst (#992)", () => {
  it("course of action is true only when recorded", () => {
    expect(statefulPredicateHolds({ type: "courseOfActionActive" }, ctx({ courseOfActionActive: true }))).toBe(true);
    expect(statefulPredicateHolds({ type: "courseOfActionActive" }, ctx())).toBe(false);
  });
  it("sworn oath is checked per opponent; feat-level it defers to the per-target check", () => {
    const c = ctx({ isSwornAgainst: (o) => o.id === "o2" });
    const sworn = { type: "swornOathAgainst" };
    expect(statefulPredicateHolds(sworn, c)).toBe(true);
    expect(statefulPredicateHolds(sworn, c, { id: "o1" })).toBe(false);
    expect(statefulPredicateHolds(sworn, c, { id: "o2" })).toBe(true);
  });
  it("no context, an unknown type, or a throwing reader is false", () => {
    expect(statefulPredicateHolds({ type: "courseOfActionActive" }, null)).toBe(false);
    expect(statefulPredicateHolds({ type: "other" }, ctx())).toBe(false);
    expect(statefulPredicateHolds({ type: "swornOathAgainst" }, { isSwornAgainst: () => { throw new Error("x"); } }, { id: "o" })).toBe(false);
  });
});

describe("featRequirementsHold (#992)", () => {
  it("routes stateless clauses to the base evaluator and stateful ones to the context", () => {
    const base = (p) => p.type === "handFree";
    expect(featRequirementsHold([{ type: "handFree" }, HUNGRY], ctx(), base)).toBe(true);
    expect(featRequirementsHold([{ type: "wearing" }, HUNGRY], ctx(), base)).toBe(false);
  });
  it("the per-opponent pass checks only stateful clauses", () => {
    expect(featRequirementsHold([{ type: "handFree" }, HUNGRY], ctx(), null, { id: "o1" })).toBe(true);
    expect(featRequirementsHold([{ type: "handFree" }, HUNGRY], ctx(), null, { id: "o2" })).toBe(false);
  });
  it("stateful clauses with no context never hold (closed world)", () => {
    expect(featRequirementsHold([HUNGRY], null, () => true)).toBe(false);
    expect(featRequirementsHold([], null, () => true)).toBe(true);
  });
});

describe("Spellstrike predicates (#1389)", () => {
  const charged = { type: "spellstrikeCharged" };
  const lastSS = { type: "lastActionWasSpellstrike", success: true };
  const energy = { type: "lastActionWasSpellstrike", success: true, energyDamage: true };
  const ss = (over = {}) => ({ lastSpellstrike: { hit: true, spellRank: 1, fromSlot: true, damageTypes: ["fire"], ...over } });
  it("spellstrikeCharged is true only when the context says charged", () => {
    expect(statefulPredicateHolds(charged, { spellstrikeCharged: true })).toBe(true);
    expect(statefulPredicateHolds(charged, { spellstrikeCharged: false })).toBe(false);
    expect(statefulPredicateHolds(charged, {})).toBe(false);
    expect(statefulPredicateHolds(charged, null)).toBe(false);
  });
  it("lastActionWasSpellstrike: no record, a miss, a hit, and the energy variant", () => {
    expect(statefulPredicateHolds(lastSS, {})).toBe(false);
    expect(statefulPredicateHolds(lastSS, { lastSpellstrike: null })).toBe(false);
    expect(statefulPredicateHolds(lastSS, ss({ hit: false }))).toBe(false);
    expect(statefulPredicateHolds(lastSS, ss())).toBe(true);
    expect(statefulPredicateHolds(energy, ss())).toBe(true);
    expect(statefulPredicateHolds(energy, ss({ damageTypes: ["mental"] }))).toBe(false);
    expect(statefulPredicateHolds(energy, ss({ damageTypes: [] }))).toBe(false);
    expect(statefulPredicateHolds(energy, ss({ hit: false }))).toBe(false);
    expect(statefulPredicateHolds(lastSS, ss({ damageTypes: ["mental"] }))).toBe(true);
  });
  it("a Strike that is not a Spellstrike (no record) does not satisfy it; featRequirementsHold routes both", () => {
    expect(featRequirementsHold([charged, lastSS], { spellstrikeCharged: true, ...ss() }, () => true)).toBe(true);
    expect(featRequirementsHold([charged, lastSS], { spellstrikeCharged: true, lastAction: { type: "strike", strike: { hit: true } } }, () => true)).toBe(false);
  });
});

// #1390: the firearm wielding predicates read ctx.firearms.wielded (agent-feature-state.mjs's buildFeatureContext).
describe("firearm predicates (#1390)", () => {
  const w = (over = {}) => ({
    id: "w1", slug: "flintlock-pistol", group: "firearm", loaded: true, hands: 1, handsHeld: 1,
    rangedFirearm: true, melee: false, otherHandMeleeOrEmpty: true, ...over,
  });
  const fctx = (...wielded) => ({ firearms: { wielded } });
  const pistol = w();
  const arquebus = w({ id: "w2", slug: "arquebus", hands: 2, handsHeld: 2, otherHandMeleeOrEmpty: false });
  const crossbow = w({ id: "w3", slug: "crossbow", group: "crossbow", hands: 2, handsHeld: 2, otherHandMeleeOrEmpty: false });
  const handCrossbow = w({ id: "w4", slug: "hand-crossbow", group: "crossbow" });
  const sword = w({ id: "w5", slug: "longsword", group: "sword", loaded: false, rangedFirearm: false, melee: true });

  it("the three types are stateful", () => {
    for (const t of ["wieldingFirearm", "wieldingTwoHandedRanged", "wieldingFirearmOrCrossbowOneHand"]) {
      expect(STATEFUL_PREDICATE_TYPES.has(t)).toBe(true);
    }
  });

  describe("wieldingFirearm", () => {
    it("any wielded firearm; a crossbow only with crossbowToo; loaded only when asked", () => {
      expect(statefulPredicateHolds({ type: "wieldingFirearm" }, fctx(pistol))).toBe(true);
      expect(statefulPredicateHolds({ type: "wieldingFirearm" }, fctx(handCrossbow))).toBe(false);
      expect(statefulPredicateHolds({ type: "wieldingFirearm", crossbowToo: true }, fctx(handCrossbow))).toBe(true);
      expect(statefulPredicateHolds({ type: "wieldingFirearm" }, fctx(sword))).toBe(false);
      expect(statefulPredicateHolds({ type: "wieldingFirearm" }, fctx())).toBe(false);
    });
    it("loaded: true needs the firearm to be loaded; an unloaded one satisfies the bare predicate", () => {
      const empty = w({ loaded: false });
      expect(statefulPredicateHolds({ type: "wieldingFirearm", loaded: true }, fctx(empty))).toBe(false);
      expect(statefulPredicateHolds({ type: "wieldingFirearm", loaded: true }, fctx(pistol))).toBe(true);
      expect(statefulPredicateHolds({ type: "wieldingFirearm" }, fctx(empty))).toBe(true);
    });
    it("loaded: any one wielded loaded firearm is enough when two are held", () => {
      const empty = w({ id: "e", loaded: false });
      expect(statefulPredicateHolds({ type: "wieldingFirearm", loaded: true }, fctx(empty, pistol))).toBe(true);
    });
    it("crossbowOnly accepts only a crossbow", () => {
      const crossbowOnly = { type: "wieldingFirearm", loaded: true, crossbowToo: true, crossbowOnly: true };
      expect(statefulPredicateHolds(crossbowOnly, fctx(pistol))).toBe(false);
      expect(statefulPredicateHolds(crossbowOnly, fctx(handCrossbow))).toBe(true);
    });
    it("closed world: no context or no firearm facts is false", () => {
      expect(statefulPredicateHolds({ type: "wieldingFirearm" }, null)).toBe(false);
      expect(statefulPredicateHolds({ type: "wieldingFirearm" }, {})).toBe(false);
      expect(statefulPredicateHolds({ type: "wieldingFirearm" }, { firearms: {} })).toBe(false);
    });
  });

  describe("wieldingTwoHandedRanged", () => {
    const p = { type: "wieldingTwoHandedRanged" };
    it("a two-handed firearm or crossbow held in two hands", () => {
      expect(statefulPredicateHolds(p, fctx(arquebus))).toBe(true);
      expect(statefulPredicateHolds(p, fctx(crossbow))).toBe(true);
    });
    it("a one-handed pistol, even held in two hands, is not two-handed", () => {
      expect(statefulPredicateHolds(p, fctx(w({ handsHeld: 2 })))).toBe(false);
      expect(statefulPredicateHolds(p, fctx(pistol))).toBe(false);
    });
    it("a melee weapon is not", () => {
      expect(statefulPredicateHolds(p, fctx(w({ slug: "greatsword", group: "sword", hands: 2, handsHeld: 2, rangedFirearm: false, melee: true })))).toBe(false);
    });
    it("loaded does not matter for the bare predicate, and closed-world otherwise", () => {
      expect(statefulPredicateHolds(p, fctx(w({ ...arquebus, loaded: false })))).toBe(true);
      expect(statefulPredicateHolds(p, null)).toBe(false);
      expect(statefulPredicateHolds(p, {})).toBe(false);
    });
  });

  describe("wieldingFirearmOrCrossbowOneHand", () => {
    const p = { type: "wieldingFirearmOrCrossbowOneHand", otherHand: "meleeOrEmpty" };
    it("a one-handed firearm or crossbow with the other hand empty or a one-handed melee weapon", () => {
      expect(statefulPredicateHolds(p, fctx(pistol))).toBe(true);
      expect(statefulPredicateHolds(p, fctx(handCrossbow))).toBe(true);
      expect(statefulPredicateHolds(p, fctx(pistol, w({ id: "d", slug: "dagger", group: "knife", loaded: false, rangedFirearm: false, melee: true })))).toBe(true);
    });
    it("not when the other hand is occupied, or the weapon needs two hands", () => {
      expect(statefulPredicateHolds(p, fctx(w({ otherHandMeleeOrEmpty: false })))).toBe(false);
      expect(statefulPredicateHolds(p, fctx(arquebus))).toBe(false);
      expect(statefulPredicateHolds(p, fctx(w({ handsHeld: 2, otherHandMeleeOrEmpty: false })))).toBe(false);
    });
    it("a melee weapon alone does not satisfy it; loaded is not required", () => {
      expect(statefulPredicateHolds(p, fctx(sword))).toBe(false);
      expect(statefulPredicateHolds(p, fctx(w({ loaded: false })))).toBe(true);
      expect(statefulPredicateHolds(p, null)).toBe(false);
    });
  });

  it("featRequirementsHold routes them through the stateful evaluator, not the stateless base", () => {
    const base = () => true;
    expect(featRequirementsHold([{ type: "wieldingFirearm", loaded: true }], fctx(pistol), base)).toBe(true);
    expect(featRequirementsHold([{ type: "wieldingFirearm", loaded: true }], fctx(w({ loaded: false })), base)).toBe(false);
  });
});
