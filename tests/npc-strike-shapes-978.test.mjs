// tests/npc-strike-shapes-978.test.mjs
import { describe, it, expect } from "vitest";
import { parseStrikePlusAbility, describeStrikePlus, lastActionSatisfies } from "../scripts/npc-strike-shapes.mjs";

// #978: the five new strike-plus shapes. Descriptions are the real compendium
// text (pf2e packs, Monster Core) unless marked "synthetic".
function makeAbility(description, { cost = 1, frequency = null, name = "Ability" } = {}) {
  return { type: "action", name, system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency, description: { value: description } } };
}

const T = {
  spreadingFlames:
    "<p><strong>Requirements</strong> The living wildfire's last action was a Strike that dealt fire damage</p>\n<hr />\n<p><strong>Effect</strong> The fire flares, dealing @Damage[3d6[fire]] damage to each creature adjacent to that target with a @Check[reflex|dc:19|basic] save.</p>",
  choakingPainReal:
    "<p><strong>Requirements</strong> The mummy's last action was a successful fist Strike</p>\n<hr />\n<p><strong>Effect</strong> The mummy shares the pain of its dying moments with the target of that Strike. That creature takes @Damage[3d8[void]] damage with a @Check[will|dc:24|basic] save. If the creature critically fails the saving throw, it can't speak for 1 round, including to Cast a Spell.</p>",
  // synthetic: Choking Pain's requirement with only the rider-free damage sentence.
  choakingPainTrimmed:
    "<p><strong>Requirements</strong> The mummy's last action was a successful fist Strike</p>\n<hr />\n<p><strong>Effect</strong> That creature takes @Damage[3d8[void]] damage with a @Check[will|dc:24|basic] save.</p>",
  stealShadow:
    "<p><strong>Requirements</strong> The shadow hit a living creature with a shadow hand Strike on its previous action</p>\n<hr />\n<p><strong>Effect</strong> The shadow pulls at the target's shadow, making the creature @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 1}. This is cumulative with other enfeebled conditions from shadows, to a maximum of @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 4}. If this increases a creature's enfeebled value to 3 or more, the target's shadow is separated from its body (see shadow spawn). The enfeebled value from Steal Shadow decreases by 1 every hour.</p>",
  // synthetic: Steal Shadow's requirement with a plain damage effect.
  livingHit:
    "<p><strong>Requirements</strong> The shadow hit a living creature with a shadow hand Strike on its previous action</p>\n<hr />\n<p><strong>Effect</strong> The shadow drains the target, dealing @Damage[2d6[void]] damage to that creature with a @Check[will|dc:20|basic] save.</p>",
  hungryFlurry:
    "<p>The flytrap makes four leaf Strikes at a -2 penalty, each against a different target. These attacks count toward the flytrap's multiple attack penalty, but the multiple attack penalty doesn't increase until after it makes all its attacks.</p>",
  pullApart:
    "<p>The mukradi makes two Strikes with different maws against the same target. If both hit, the target takes an extra @Damage[(2d12+13)[slashing]] damage, with a @Check[fortitude|dc:36|basic] save. On a critical failure, the creature is torn to pieces and dies.</p>\n<p>The mukradi's multiple attack penalty increases only after all the attacks are made.</p>",
  // synthetic: the same shape with only a flat all-hit rider.
  flatRider:
    "<p>The mukradi makes two Strikes with different maws against the same target. If both hit, the target takes an extra @Damage[2d6[slashing]] damage.</p>\n<p>The mukradi's multiple attack penalty increases only after all the attacks are made.</p>",
};

describe("lastActionFollowUp (#978)", () => {
  it("Spreading Flames (real text): a fire-damage-gated basic Reflex save against the creatures adjacent to the struck target", () => {
    const parsed = parseStrikePlusAbility(makeAbility(T.spreadingFlames));
    expect(parsed.shape).toBe("lastActionFollowUp");
    expect(parsed.params.predicates).toEqual([{ type: "lastStrikeDamageType", value: "fire" }]);
    expect(parsed.params).toMatchObject({ damage: "3d6[fire]", save: "reflex", dc: 19, targetMode: "adjacent" });
  });

  it("a hit-gated, limb-named requirement (Choking Pain's, synthetic effect)", () => {
    const parsed = parseStrikePlusAbility(makeAbility(T.choakingPainTrimmed));
    expect(parsed.shape).toBe("lastActionFollowUp");
    expect(parsed.params.predicates).toContainEqual({ type: "lastStrikeLimb", value: "fist" });
    expect(parsed.params.predicates).toContainEqual({ type: "lastStrikeHit" });
    expect(parsed.params).toMatchObject({ damage: "3d8[void]", save: "will", dc: 24, targetMode: "struck" });
  });

  it("a living-target requirement (Steal Shadow's, synthetic effect)", () => {
    const parsed = parseStrikePlusAbility(makeAbility(T.livingHit));
    expect(parsed.params.predicates).toEqual([
      { type: "lastStrikeHit" },
      { type: "lastStrikeLimb", value: "shadow hand" },
      { type: "lastStrikeTargetType", value: "living" },
    ]);
  });

  it("real Choking Pain and Steal Shadow carry effects outside the grammar (can't-speak rider, cumulative enfeebled): not offered", () => {
    expect(parseStrikePlusAbility(makeAbility(T.choakingPainReal))).toBeNull();
    expect(parseStrikePlusAbility(makeAbility(T.stealShadow))).toBeNull();
  });

  it("a Requirements clause outside the closed predicate set makes the ability null", () => {
    const text = T.spreadingFlames.replace("last action was a Strike that dealt fire damage", "last action was a Strike made while it was flying");
    expect(parseStrikePlusAbility(makeAbility(text))).toBeNull();
  });

  it("an unconsumed effect sentence makes it null (all-or-nothing)", () => {
    expect(parseStrikePlusAbility(makeAbility(T.spreadingFlames.replace("</p>", " The target is also blinded for a day.</p>")))).toBeNull();
  });

  it("describes itself", () => {
    const parsed = parseStrikePlusAbility(makeAbility(T.spreadingFlames));
    expect(describeStrikePlus(parsed, ["Kess"])).toBe("3d6[fire] to each creature adjacent to Kess, basic Reflex DC 19 (after a Strike that dealt fire damage); not an attack");
  });
});

describe("lastActionSatisfies (#978)", () => {
  const strike = { limb: "fist", targetId: "pc", hit: true, degree: "success", dealtDamage: true, damageTypes: ["fire"], anyHit: true, allHit: true };
  const last = { type: "strike", index: 0, strike };

  it("every predicate must hold", () => {
    const preds = [{ type: "lastStrikeHit" }, { type: "lastStrikeLimb", value: "fist" }, { type: "lastStrikeDamageType", value: "fire" }];
    expect(lastActionSatisfies(last, preds)).toBe(true);
    expect(lastActionSatisfies(last, [...preds, { type: "lastStrikeDamageType", value: "cold" }])).toBe(false);
    expect(lastActionSatisfies(last, [{ type: "lastStrikeLimb", value: "claw" }])).toBe(false);
  });
  it("a missed Strike fails a damage-type gate (it dealt no damage)", () => {
    const miss = { ...last, strike: { ...strike, hit: false, dealtDamage: false, degree: "failure" } };
    expect(lastActionSatisfies(miss, [{ type: "lastStrikeDamageType", value: "fire" }])).toBe(false);
    expect(lastActionSatisfies(miss, [{ type: "lastStrikeHit" }])).toBe(false);
  });
  it("no record, a non-Strike action, or a stale record is never assumed valid", () => {
    const preds = [{ type: "lastStrikeHit" }];
    expect(lastActionSatisfies(null, preds)).toBe(false);
    expect(lastActionSatisfies({ type: "stride", index: 1, strike: null }, preds)).toBe(false);
    expect(lastActionSatisfies(undefined, [])).toBe(false);
  });
  it("a target-type gate needs the live lookup", () => {
    const preds = [{ type: "lastStrikeTargetType", value: "living" }];
    expect(lastActionSatisfies(last, preds)).toBe(false);
    expect(lastActionSatisfies(last, preds, { isLiving: (id) => id === "pc" })).toBe(true);
  });
});

describe("multiStrikeVariant (#978)", () => {
  it("Hungry Flurry (real text): four penalized Strikes, each against a different target, MAP rises afterwards", () => {
    const parsed = parseStrikePlusAbility(makeAbility(T.hungryFlurry, { cost: 2 }));
    expect(parsed.shape).toBe("multiStrikeVariant");
    expect(parsed.params).toMatchObject({ limb: "leaf", count: 4, penalty: -2, targetMode: "different", limbMode: "same", mapRule: "deferredIncrease", allHitRider: null });
  });

  it("two Strikes with different maws against the same target, with a flat all-hit rider (synthetic)", () => {
    const parsed = parseStrikePlusAbility(makeAbility(T.flatRider, { cost: 2 }));
    expect(parsed.shape).toBe("multiStrikeVariant");
    expect(parsed.params).toMatchObject({ limb: "maws", count: 2, penalty: 0, targetMode: "same", limbMode: "differentEach", mapRule: "deferredIncrease" });
    expect(parsed.params.allHitRider).toMatchObject({ extraDamage: "2d6[slashing]" });
  });

  it("Pull Apart: a save-scaled-damage-plus-death all-hit rider is outside the base grammar, never partially modeled (Investigation finding 2)", () => {
    expect(parseStrikePlusAbility(makeAbility(T.pullApart.replace(/^/, ""), { cost: 2, name: "Not Pull Apart" }))).toBeNull();
  });

  it("without a different-target/different-limb/penalty cue it is not a variant (a plain bundle is #933's)", () => {
    const text = "<p>The ogre makes two fist Strikes against the same target. The ogre's multiple attack penalty increases only after all the attacks are made.</p>";
    expect(parseStrikePlusAbility(makeAbility(text))).toBeNull();
  });

  it("a sentence the grammar does not consume makes it null", () => {
    expect(parseStrikePlusAbility(makeAbility(T.hungryFlurry.replace("</p>", " Each target is also dazzled.</p>")))).toBeNull();
  });

  it("describes itself", () => {
    const parsed = parseStrikePlusAbility(makeAbility(T.hungryFlurry, { cost: 2 }));
    expect(describeStrikePlus(parsed, ["a", "b", "c"])).toBe("4 leaf Strikes at -2, one on each of a, b and c; MAP rises after all of them");
  });
});

export { makeAbility, T };
