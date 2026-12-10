import { describe, it, expect } from "vitest";
import { featRequirementsHold, statefulPredicateHolds } from "../scripts/feat-requirement-predicates.mjs";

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
