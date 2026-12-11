import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseFeatRequirements, parseMarkedTargetRequirement } from "../scripts/marked-target-requirements.mjs";

// #946: real item descriptions (compiled pf2e 8.5.0 compendium text).
const POPULATION = JSON.parse(
  readFileSync(new URL("./fixtures/marked-target-population.json", import.meta.url), "utf8"),
).entries;
const descriptionOf = (slug) => {
  const entry = POPULATION.find((e) => e.slug === slug);
  if (!entry) throw new Error(`fixture has no ${slug}`);
  return entry.description;
};

describe("parseFeatRequirements (#946)", () => {
  it("no Requirements block -> []", () => {
    expect(parseFeatRequirements(descriptionOf("smite"))).toEqual([]);
    expect(parseFeatRequirements("")).toEqual([]);
  });

  it("Spell Parry: 'You have one or more hands free' -> handFree", () => {
    expect(parseFeatRequirements(descriptionOf("spell-parry"))).toEqual([{ type: "handFree" }]);
  });

  it("Point Blank Stance: 'You are wielding a ranged weapon' -> wieldingRanged", () => {
    expect(parseFeatRequirements(descriptionOf("point-blank-stance"))).toEqual([{ type: "wieldingRanged" }]);
  });

  it("a clause outside the closed set nulls the whole list (Monastic Archer Stance's 'unarmored', Harvest Blood)", () => {
    for (const slug of ["monastic-archer-stance", "harvest-blood"]) {
      expect(parseFeatRequirements(descriptionOf(slug)), slug).toBeNull();
    }
  });

  it("tracked-state clauses (#992), real texts: Hungry Blade keeps BOTH weapon and damage qualifiers, Nothing Personal, Enforce Oath", () => {
    expect(parseFeatRequirements(descriptionOf("hungry-blade"))).toEqual([
      { type: "previousActionWasStrike", weaponSlug: "spectral-dagger", damageType: "spirit" },
    ]);
    expect(parseFeatRequirements(descriptionOf("nothing-personal"))).toEqual([{ type: "courseOfActionActive" }]);
    expect(parseFeatRequirements(descriptionOf("enforce-oath"))).toEqual([{ type: "swornOathAgainst" }]);
  });

  it("a bare previous-Strike clause carries no qualifier; a qualifier it can't read nulls the list", () => {
    expect(parseFeatRequirements("<p><strong>Requirements</strong> Your previous action was a Strike.</p>")).toEqual([
      { type: "previousActionWasStrike" },
    ]);
    expect(parseFeatRequirements("<p><strong>Requirements</strong> Your previous action was a Strike that missed.</p>")).toBeNull();
  });

  it("#934's own clause grammar still applies (a named weapon, a condition)", () => {
    expect(parseFeatRequirements("<p><strong>Requirements</strong> You are wielding a longbow.</p><hr /><p>x</p>")).toEqual([
      { type: "wielding", name: "longbow" },
    ]);
    expect(parseFeatRequirements("<p><strong>Requirements</strong> You are hidden.</p><p>x</p>")).toEqual([
      { type: "hasCondition", slug: "hidden" },
    ]);
  });
});

describe("parseMarkedTargetRequirement (#946)", () => {
  it("Smite: an enemy you can see; a new Smite ends the current one", () => {
    expect(parseMarkedTargetRequirement(descriptionOf("smite"))).toEqual({
      requirements: [], needsSight: true, needsHearing: false, rangeFeet: null, targetNotMindless: false, reDesignates: true,
    });
  });

  it("Duelist's Challenge: an enemy you can see; no re-designation clause", () => {
    expect(parseMarkedTargetRequirement(descriptionOf("duelists-challenge"))).toEqual({
      requirements: [], needsSight: true, needsHearing: false, rangeFeet: null, targetNotMindless: false, reDesignates: false,
    });
  });

  it("Size Up: see AND hear, non-mindless, the prior focus loses the designation", () => {
    expect(parseMarkedTargetRequirement(descriptionOf("size-up"))).toEqual({
      requirements: [], needsSight: true, needsHearing: true, rangeFeet: null, targetNotMindless: true, reDesignates: true,
    });
  });

  it("Hunt Prey: see OR hear is enough (detected, not seen)", () => {
    expect(parseMarkedTargetRequirement(descriptionOf("hunt-prey"))).toMatchObject({ needsSight: false, reDesignates: true });
  });

  it("reads 'within N feet' (Unfazed Assessment's 30 ft, aware of)", () => {
    expect(parseMarkedTargetRequirement(descriptionOf("unfazed-assessment"))).toMatchObject({ needsSight: false, rangeFeet: 30 });
  });

  it("null for untracked target state: Treerazer's agent, per-target immunity, last action", () => {
    for (const slug of ["hunt-the-razers-pawn", "whispers-of-weakness", "harvest-blood"]) {
      expect(parseMarkedTargetRequirement(descriptionOf(slug)), slug).toBeNull();
    }
  });

  it("tracked state (#992): Enforce Oath sees a creature; Hungry Blade's target is pinned by its Strike; Nothing Personal sees one", () => {
    expect(parseMarkedTargetRequirement(descriptionOf("enforce-oath"))).toMatchObject({
      requirements: [{ type: "swornOathAgainst" }], needsSight: true,
    });
    expect(parseMarkedTargetRequirement(descriptionOf("hungry-blade"))).toMatchObject({
      requirements: [{ type: "previousActionWasStrike", weaponSlug: "spectral-dagger", damageType: "spirit" }], needsSight: false,
    });
    expect(parseMarkedTargetRequirement(descriptionOf("nothing-personal"))).toMatchObject({
      requirements: [{ type: "courseOfActionActive" }], needsSight: true, reDesignates: true,
    });
  });

  it("a state phrase in the body without its Requirements predicate is still untracked", () => {
    expect(parseMarkedTargetRequirement("<p>Designate a creature you can see that you've sworn an oath against.</p>")).toBeNull();
  });

  it("null when the text never says how the creature is perceived or how far it may be", () => {
    expect(parseMarkedTargetRequirement("<p>Designate a creature.</p>")).toBeNull();
    expect(parseMarkedTargetRequirement("")).toBeNull();
  });
});

describe("Spellstrike requirements (#1389), real Magus item text", () => {
  const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
  const auditDescription = (slug) => AUDIT.find((e) => e.slug === slug).description;
  it("Spell Swipe, Distracting Spellstrike and Cascading Ray", () => {
    expect(parseFeatRequirements(auditDescription("spell-swipe"))).toEqual([{ type: "spellstrikeCharged" }]);
    expect(parseFeatRequirements(auditDescription("distracting-spellstrike"))).toEqual([{ type: "handFree" }, { type: "spellstrikeCharged" }]);
    expect(parseFeatRequirements(auditDescription("cascading-ray"))).toEqual([
      { type: "lastActionWasSpellstrike", success: true, energyDamage: true },
    ]);
  });
  it("the bare successful-Spellstrike clause has no energy qualifier", () => {
    expect(parseFeatRequirements("<p><strong>Requirements</strong> Your last action was a successful Spellstrike.</p><hr /><p>x</p>")).toEqual([
      { type: "lastActionWasSpellstrike", success: true },
    ]);
  });
  it("only the audited blocks that really name a charged Spellstrike or a successful one gain these predicates", () => {
    const namesSpellstrike = new Set([
      "cascading-ray", "devastating-spellstrike", "distracting-spellstrike", "overwhelming-spellstrike",
      "unsheathing-the-sword-light", "dispelling-spellstrike", "spell-swipe", "whirlwind-spell", "double-spellstrike",
    ]);
    for (const e of AUDIT) {
      const parsed = JSON.stringify(parseFeatRequirements(e.description));
      expect(/spellstrikeCharged|lastActionWasSpellstrike/.test(parsed), e.slug).toBe(namesSpellstrike.has(e.slug));
    }
    expect(parseFeatRequirements(auditDescription("lunging-spellstrike"))).toEqual([{ type: "wielding", name: "staff" }]);
  });
});

describe("firearm requirements (#1390), real Gunslinger item text", () => {
  const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
  const BASELINE = JSON.parse(readFileSync(new URL("./fixtures/gunslinger-firearm-slice.json", import.meta.url), "utf8")).requirementBaseline;
  const auditDescription = (slug) => AUDIT.find((e) => e.slug === slug).description;
  const req = (slug) => parseFeatRequirements(auditDescription(slug));

  it("You're wielding a firearm (Risky Reload)", () => {
    expect(req("risky-reload")).toEqual([{ type: "wieldingFirearm" }]);
  });
  it("You're wielding a loaded firearm (Warning Shot)", () => {
    expect(req("warning-shot")).toEqual([{ type: "wieldingFirearm", loaded: true }]);
  });
  it("You're wielding a loaded firearm or crossbow (Headshot, Penetrating Fire, Cover Fire)", () => {
    for (const slug of ["headshot", "penetrating-fire", "cover-fire"]) {
      expect(req(slug), slug).toEqual([{ type: "wieldingFirearm", loaded: true, crossbowToo: true }]);
    }
  });
  it("the crossbow-only variant", () => {
    expect(parseFeatRequirements("<p><strong>Requirements</strong> You're wielding a loaded crossbow.</p><hr /><p>x</p>")).toEqual([
      { type: "wieldingFirearm", loaded: true, crossbowToo: true, crossbowOnly: true },
    ]);
  });
  it("both phrasings of the two-handed firearm or crossbow (Phalanx Breaker, Clear a Path)", () => {
    expect(req("phalanx-breaker")).toEqual([{ type: "wieldingTwoHandedRanged" }]);
    expect(req("clear-a-path")).toEqual([{ type: "wieldingTwoHandedRanged" }]);
  });
  it("Reloading Strike's one-handed firearm with a melee or empty other hand (the comma stays inside the clause)", () => {
    expect(req("reloading-strike")).toEqual([{ type: "wieldingFirearmOrCrossbowOneHand", otherHand: "meleeOrEmpty" }]);
  });
  it("a curly apostrophe parses the same", () => {
    expect(parseFeatRequirements("<p><strong>Requirements</strong> You’re wielding a loaded firearm.</p><hr /><p>x</p>")).toEqual([
      { type: "wieldingFirearm", loaded: true },
    ]);
  });

  it("every other audited Requirements block parses exactly as it did before", () => {
    const changed = new Set([
      "risky-reload", "blast-lock", "warning-shot", "black-powder-boost", "headshot", "penetrating-fire", "cover-fire",
      "phalanx-breaker", "clear-a-path", "reloading-strike",
    ]);
    let compared = 0;
    for (const e of AUDIT) {
      if (changed.has(e.slug)) continue;
      expect(parseFeatRequirements(e.description), e.slug).toEqual(BASELINE[e.slug]);
      compared += 1;
    }
    expect(compared).toBe(AUDIT.length - changed.size);
    expect(Object.keys(BASELINE)).toHaveLength(AUDIT.length);
  });
  it("near-miss firearm clauses stay unparsed", () => {
    const wrap = (text) => `<p><strong>Requirements</strong> ${text}</p><hr /><p>x</p>`;
    // a firearm with a trait condition, a conjunction with a bomb, "is either wielding" without "one-handed"
    expect(parseFeatRequirements(wrap("You're wielding a loaded firearm that has the scatter trait."))).toEqual(BASELINE["scatter-blast"]);
    expect(parseFeatRequirements(wrap("You're wielding a loaded firearm and are wearing or holding a dose of black powder."))).toEqual(BASELINE["smoke-curtain"]);
    expect(parseFeatRequirements(auditDescription("drifters-juke"))).toEqual(BASELINE["drifters-juke"]);
  });
});

// #1858: the five mythic feats' Requirements (real pf2e 8.7.2 texts), each pinned to exactly one predicate.
describe("nimbus, warshard and weapon-group Requirements (#1858)", () => {
  const wrap = (text) => `<p><strong>Requirements</strong> ${text}</p><hr /><p>x</p>`;
  const CASES = [
    ["Army of One / Shining Glory", "Your nimbus is active.", [{ type: "nimbusActive" }]],
    ["Athlete's Ally", "You're wielding your warshard weapon.", [{ type: "wieldingWarshardWeapon" }]],
    ["Athlete's Ally (curly)", "You’re wielding your warshard weapon.", [{ type: "wieldingWarshardWeapon" }]],
    ["Throw and Catch", "You are wielding a melee warshard weapon.", [{ type: "wieldingMeleeWarshardWeapon" }]],
    ["Writhing Runelord Weapon", "You are wielding a polearm or spear.", [{ type: "wieldingWeaponGroup", groups: ["polearm", "spear"] }]],
  ];
  for (const [name, text, expected] of CASES) {
    it(`${name}: "${text}" parses`, () => {
      expect(parseFeatRequirements(wrap(text))).toEqual(expected);
    });
  }
  it("near-miss wordings never produce one of the new predicates", () => {
    const NEW = new Set(["nimbusActive", "wieldingWarshardWeapon", "wieldingMeleeWarshardWeapon", "wieldingWeaponGroup"]);
    for (const text of [
      "Your nimbus is not active.",
      "You are wielding a warshard weapon.",
      "You're wielding a warshard weapon.",
      "You are wielding a polearm.",
      "You are wielding a spear.",
      "You are wielding a polearm or spear or sword.",
      "You are wielding a melee warshard weapon that is magical.",
      "Your nimbus is active, you are flying.",
    ]) {
      const parsed = parseFeatRequirements(wrap(text));
      expect((parsed ?? []).some((q) => NEW.has(q.type)), text).toBe(false);
    }
  });
  it("wordings no existing rule matches stay outside the closed set", () => {
    expect(parseFeatRequirements(wrap("Your nimbus is not active."))).toBeNull();
    expect(parseFeatRequirements(wrap("Your nimbus is active, you are flying."))).toBeNull();
  });
});
