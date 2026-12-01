import { describe, it, expect } from "vitest";
import { parseStrikePlusAbility, describeStrikePlus } from "../scripts/npc-strike-shapes.mjs";

// #979: real Monster Core / Bestiary text for the equipment-damaging Strikes.
const ability = (description, { cost = 1 } = {}) => ({
  type: "action",
  name: "Test Ability",
  system: { actionType: { value: "action" }, actions: { value: cost }, frequency: null, description: { value: description } },
});

const ARMOR_RENDING_BITE =
  "<p>The ankhrav makes a mandibles Strike; if the Strike hits, the target's armor takes the damage and the acid damage bypasses the armor's Hardness.</p>";
const RENDING_MANDIBLES =
  "<p>The mantis makes a mandibles Strike against a creature it has @UUID[Compendium.pf2e.conditionitems.Item.Grabbed]. If that Strike hits and the creature is wearing armor with Hardness 12 or lower, the armor is broken. This Strike doesn't further damage armor that's already broken.</p>";
const PIERCE_ARMOR =
  "<p>The smilodon makes a fangs Strike against a creature that's @UUID[Compendium.pf2e.conditionitems.Item.Grabbed] or @UUID[Compendium.pf2e.conditionitems.Item.Restrained].</p>\n<p>If the attack hits, the creature is knocked @UUID[Compendium.pf2e.conditionitems.Item.Prone]; if the creature is wearing armor with hardness 10 or lower, the armor is @UUID[Compendium.pf2e.conditionitems.Item.Broken].</p>\n<p>If this Strike breaks a creature's armor or damages a creature who is unarmored or wearing broken armor, the creature also takes @Damage[2d6[bleed]]. This Strike doesn't further damage armor that's already broken.</p>";

describe("equipmentStrike parser (#979)", () => {
  it("Armor-Rending Bite: the damage goes to the armor", () => {
    expect(parseStrikePlusAbility(ability(ARMOR_RENDING_BITE, { cost: 2 }))).toMatchObject({
      shape: "equipmentStrike",
      cost: 2,
      requirement: { grabbed: false },
      params: { limb: "mandibles", targetMode: "any", damageToArmor: true, breakArmor: null, bleedWhen: null },
    });
  });

  it("Rending Mandibles: needs a grabbed creature; breaks armor up to Hardness 12", () => {
    expect(parseStrikePlusAbility(ability(RENDING_MANDIBLES))).toMatchObject({
      shape: "equipmentStrike",
      requirement: { grabbed: true },
      params: { limb: "mandibles", targetMode: "grabbed", damageToArmor: false, breakArmor: { maxHardness: 12 } },
    });
  });

  it("Pierce Armor: Grabbed or Restrained, Prone on a hit, break up to Hardness 10, conditional bleed", () => {
    expect(parseStrikePlusAbility(ability(PIERCE_ARMOR))).toMatchObject({
      shape: "equipmentStrike",
      params: {
        limb: "fangs",
        targetMode: "grabbedOrRestrained",
        breakArmor: { maxHardness: 10 },
        onHit: [{ kind: "condition", slug: "prone" }],
        bleedWhen: { when: "brokeArmorOrUnarmored", formula: "2d6[bleed]" },
      },
    });
  });

  it("describes each ability for the GM card", () => {
    expect(describeStrikePlus(parseStrikePlusAbility(ability(ARMOR_RENDING_BITE)), ["Fighter"])).toContain("goes to the target's armor");
    expect(describeStrikePlus(parseStrikePlusAbility(ability(RENDING_MANDIBLES)), ["Fighter"])).toContain("Hardness 12");
    expect(describeStrikePlus(parseStrikePlusAbility(ability(PIERCE_ARMOR)), ["Fighter"])).toContain("2d6 bleed");
  });

  it("near-misses are not offered (an unconsumed sentence leaves the ability unparsed)", () => {
    // An extra rules sentence.
    expect(parseStrikePlusAbility(ability(ARMOR_RENDING_BITE.replace("</p>", " The target is also Stunned 1.</p>")))).toBeNull();
    // A different Hardness phrasing the grammar does not know.
    expect(parseStrikePlusAbility(ability(RENDING_MANDIBLES.replace("Hardness 12 or lower", "Hardness of at most twelve")))).toBeNull();
    // A bleed rider without an armor-breaking sentence.
    expect(parseStrikePlusAbility(ability(PIERCE_ARMOR.replace(/<p>If the attack hits[^]*?<\/p>\n/, "")))).toBeNull();
    // A plain Strike with no equipment effect at all.
    expect(parseStrikePlusAbility(ability("<p>The ankhrav makes a mandibles Strike.</p>"))?.shape).not.toBe("equipmentStrike");
    // A non-bleed damage rider.
    expect(parseStrikePlusAbility(ability(PIERCE_ARMOR.replace("2d6[bleed]", "2d6[fire]")))).toBeNull();
  });
});
