import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { REND_ROLL_OPTION, isRendCard, markRendDamage, attackerAddsWoundDie, cardHasWoundDie, hasOrgansAndMuscle, woundShouldRemain, woundEffects, removeHealedWounds, SURGICAL_WOUND_EXCLUDED_TRAITS } from "../scripts/surgical-wound.mjs";

const MID = "pf2e-dungeon-crawl";
const actorWith = (traits, extra = {}) => ({ system: { traits: { value: traits } }, ...extra });

describe("hasOrgansAndMuscle (#1763)", () => {
  for (const trait of ["undead", "construct", "ooze", "plant", "fungus", "elemental", "incorporeal"]) {
    it(`a ${trait} has no organs and muscle to wound`, () => {
      expect(SURGICAL_WOUND_EXCLUDED_TRAITS).toContain(trait);
      expect(hasOrgansAndMuscle(actorWith(["humanoid", trait]), SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(false);
    });
  }
  it("a living creature does", () => {
    expect(hasOrgansAndMuscle(actorWith(["humanoid", "human"]), SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(true);
    expect(hasOrgansAndMuscle(actorWith([]), SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(true);
  });
  it("reads the live traits Set and a non-living mode of being too", () => {
    expect(hasOrgansAndMuscle({ traits: new Set(["undead"]) }, SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(false);
    expect(hasOrgansAndMuscle({ ...actorWith(["humanoid"]), modeOfBeing: "object" }, SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(false);
    expect(hasOrgansAndMuscle({ ...actorWith(["humanoid"]), modeOfBeing: "living" }, SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(true);
  });
  it("no actor, no wound", () => {
    expect(hasOrgansAndMuscle(null, SURGICAL_WOUND_EXCLUDED_TRAITS)).toBe(false);
  });
});

describe("woundShouldRemain (#1763)", () => {
  it("stays below maximum Hit Points, closes at maximum", () => {
    expect(woundShouldRemain({ value: 19, max: 20 })).toBe(true);
    expect(woundShouldRemain({ value: 20, max: 20 })).toBe(false);
    expect(woundShouldRemain({ value: 25, max: 20 })).toBe(false);
  });
  it("missing HP data keeps the wound", () => {
    expect(woundShouldRemain(undefined)).toBe(true);
    expect(woundShouldRemain({ value: 5 })).toBe(true);
  });
});

describe("removeHealedWounds (#1763)", () => {
  const wound = (id) => ({ id, flags: { [MID]: { surgicalWound: { sourceId: "x" } } } });
  const other = { id: "o", flags: {} };
  const actor = (hp, items) => ({ system: { attributes: { hp } }, items, deleteEmbeddedDocuments: vi.fn(async () => []) });

  it("finds only wound-flagged effects", () => {
    expect(woundEffects(actor({ value: 1, max: 2 }, [wound("w"), other])).map((e) => e.id)).toEqual(["w"]);
  });
  it("deletes the wound at maximum HP", async () => {
    const a = actor({ value: 20, max: 20 }, [wound("w"), other]);
    expect(await removeHealedWounds(a)).toBe(1);
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["w"]);
  });
  it("keeps it just under maximum", async () => {
    const a = actor({ value: 19, max: 20 }, [wound("w")]);
    expect(await removeHealedWounds(a)).toBe(0);
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("attackerAddsWoundDie (#2049)", () => {
  const rule = (predicate, key = "DamageDice") => ({ key, predicate });
  const withRules = (...rules) => ({ items: [{ system: { rules } }] });
  it("true for a DamageDice rule predicated on the wound effect, flat or nested", () => {
    expect(attackerAddsWoundDie(withRules(rule(["target:effect:surgical-rend"])))).toBe(true);
    expect(attackerAddsWoundDie(withRules(rule([{ and: [{ or: ["x", "target:effect:surgical-rend"] }] }])))).toBe(true);
    expect(attackerAddsWoundDie(withRules(rule([{ not: "target:effect:surgical-rend" }])))).toBe(true);
  });
  it("false for a different DamageDice predicate or a non-DamageDice rule", () => {
    expect(attackerAddsWoundDie(withRules(rule(["target:effect:other"])))).toBe(false);
    expect(attackerAddsWoundDie(withRules(rule(["target:effect:surgical-rend"], "FlatModifier")))).toBe(false);
  });
  it("false for no items, malformed rules, no actor", () => {
    expect(attackerAddsWoundDie({ items: [] })).toBe(false);
    expect(attackerAddsWoundDie({})).toBe(false);
    expect(attackerAddsWoundDie({ items: [{ system: { rules: "x" } }, { system: {} }, null, { system: { rules: [null, { key: "DamageDice" }] } }] })).toBe(false);
    expect(attackerAddsWoundDie(null)).toBe(false);
  });
});

describe("isRendCard (#2049)", () => {
  const card = (options, extra = {}) => ({ flags: { pf2e: { origin: { actor: "Actor.att" }, context: { options, target: { token: "Scene.s.Token.tok" } } } }, ...extra });
  it("true when the roll options carry the Rend marker", () => {
    expect(REND_ROLL_OPTION).toBe("pf2edc:rend");
    expect(isRendCard(card(["item:type:melee", "pf2edc:rend"]))).toBe(true);
  });
  it("false for a plain Strike card, a card with no options array, and no message", () => {
    expect(isRendCard(card(["item:type:melee"]))).toBe(false);
    expect(isRendCard(card(undefined))).toBe(false);
    expect(isRendCard({})).toBe(false);
    expect(isRendCard(null)).toBe(false);
  });
  it("fallback: a live in-memory mark for the same attacker and target token matches, released it does not", () => {
    const release = markRendDamage("att", "tok");
    expect(isRendCard(card(["item:type:melee"]))).toBe(true);
    expect(isRendCard(card(["item:type:melee"], { speaker: {} }))).toBe(true);
    const other = card(["item:type:melee"]);
    other.flags.pf2e.context.target.token = "Scene.s.Token.other";
    expect(isRendCard(other)).toBe(false);
    release();
    expect(isRendCard(card(["item:type:melee"]))).toBe(false);
  });
});

describe("cardHasWoundDie (#2049)", () => {
  const rules = { items: [{ system: { rules: [{ key: "DamageDice", predicate: ["target:effect:surgical-rend"] }] } }] };
  const card = (options) => ({ flags: { pf2e: { context: { options } } } });
  it("is true only when the attacker owns the rule and the card carries the rule's target option", () => {
    expect(cardHasWoundDie(card(["x", "target:effect:surgical-rend"]), rules)).toBe(true);
    expect(cardHasWoundDie(card(["x"]), rules)).toBe(false);
    expect(cardHasWoundDie(card(["target:effect:surgical-rend"]), { items: [] })).toBe(false);
    expect(cardHasWoundDie(card(undefined), rules)).toBe(false);
    expect(cardHasWoundDie(null, rules)).toBe(false);
  });
  const PACK = `${process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`}/stolen-fate-bestiary`;
  it.skipIf(!existsSync(PACK))("the real Stolen Fate Voricose's Surgical Rend rule is the one this check reads (pf2e data)", () => {
    const file = readdirSync(PACK, { recursive: true }).find((f) => /(^|\/)voricose\.json$/.test(f));
    const actor = JSON.parse(readFileSync(`${PACK}/${file}`, "utf8"));
    const item = actor.items.find((i) => i.name === "Surgical Rend");
    expect(attackerAddsWoundDie({ items: [item] })).toBe(true);
    const rule = item.system.rules.find((r) => r.key === "DamageDice");
    expect(rule).toMatchObject({ selector: "strike-damage", diceNumber: 1, dieSize: "d6", predicate: ["target:effect:surgical-rend"] });
  });
});
