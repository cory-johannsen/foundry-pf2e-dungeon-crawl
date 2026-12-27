import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";
import { FEAT_ACTION_OVERRIDES } from "../scripts/feat-action-overrides.mjs"; // #3318

// #3205-#3209: the reviewed record of the five stances from the #3147 audit. It and CHOICE_EFFECT_ALLOWLIST must agree: a stance
// admitted without a reviewed row, or a row marked allow/off that contradicts the list, fails here. Mantle (#3205) is `allow` since
// the numeric self:size predicate (plan Task 2).
const record = JSON.parse(readFileSync(new URL("./fixtures/stance-choice-review.json", import.meta.url), "utf8"));
// #3213: the five owned-item feats carry `group: "owned-item"`; the stance and action-feat tests below read only the other rows.
const ownedRows = record.rows.filter((r) => r.group === "owned-item");
// #3348: the two NPC skill-rank rows carry `group: "npc-skill-rank"`, also outside the stance and action-feat checks.
const npcRankRows = record.rows.filter((r) => r.group === "npc-skill-rank");
// #3360: Inventive Offensive carries `group: "weapon-traits"`.
const traitRows = record.rows.filter((r) => r.group === "weapon-traits");
// #3334: the four several-free-picks feats carry `group: "multi-pick"`.
const multiRows = record.rows.filter((r) => r.group === "multi-pick");
// #3335: the five one-unresolvable-ChoiceSet feats carry `group: "unresolvable-choice-set"`.
const unresolvableRows = record.rows.filter((r) => r.group === "unresolvable-choice-set");
// #3337: Energy Ward and Bespell Strikes carry `group: "cast-spell-derived"`.
const castRows = record.rows.filter((r) => r.group === "cast-spell-derived");
const rows = record.rows.filter((r) => r.group !== "owned-item" && r.group !== "npc-skill-rank" && r.group !== "weapon-traits" && r.group !== "multi-pick" && r.group !== "unresolvable-choice-set" && r.group !== "cast-spell-derived");
const ROUTES = ["allow", "off", "sequence", "funnel", "initiative"]; // #3319: "funnel" = a pre-roll step in the module's save funnel (Guided by the Stars), "initiative" = a reviewed #2051 initiative row (Living Fortification) // #3318: "sequence" = the feat runs as a reviewed strike sequence (feat-action-overrides.mjs), not the choice-effect route
const ALLOWED_ACTION_FEATS = ["animalistic-brutality", "crash-against-me", "dueling-parry", "elemental-assault", "extravagant-parry", "fulminating-shot", "invoke-defense", "invoke-movement", "null-field", "precious-ammunition", "renewed-vigor", "spirit-guide-form", "turn-aside-ambient-magic", "twin-parry", "worm-form"];
const OFF_ACTION_FEATS = ["blade-of-the-heart", "channel-elements", "recall-under-pressure"]; // #3319: Guided by the Stars and Living Fortification left this list
// #3319: Recall Under Pressure is never offered; the reason quotes the pack text it rests on.
const RECALL_REASON = "never offered (#3319): the trigger is \"You attempt to Recall Knowledge during a combat\" and the benefit turns on \"If the information you recall ends up being helpful and positive in an obvious way before you take your next turn, draw a random harrow card\", a GM judgement the module cannot read; the character AI has no combat Recall Knowledge action of its own to attach the trigger to (it rolls one only inside Magus's Analysis and Monster Hunter), so offering it would spend the once-per-day use for nothing.";
// The spec's per-feat reasons (docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md), copied verbatim.
const OFF_REASONS = {
  "blade-of-the-heart": "needs a willing adjacent ally and a Starlit Sentinel weapon; the GM adjudicates the first use per ally.",
  "recall-under-pressure": RECALL_REASON,
  "channel-elements": "needs the kinetic gate state and the free impulse.",
};

describe("stance choice review record", () => {
  it("has exactly the five reviewed stance tickets, each with a route, allowed values and a reason", () => {
    expect(rows.filter((r) => r.issue !== null).map((r) => r.issue).sort()).toEqual([3205, 3206, 3207, 3208, 3209]);
    for (const r of rows) {
      expect(ROUTES, String(r.name)).toContain(r.route);
      expect(Array.isArray(r.featSlugs), r.name).toBe(true);
      expect(typeof r.reason, r.name).toBe("string");
      expect(r.reason.length, r.name).toBeGreaterThan(20);
    }
  });
  it("every allow-list entry for a stance has an `allow` row, and every `allow` row has an entry (feat slugs agree)", () => {
    const allowRows = rows.filter((r) => r.route === "allow");
    const rowSlugs = allowRows.flatMap((r) => r.featSlugs).sort();
    const recorded = rows.flatMap((r) => r.featSlugs);
    const listed = Object.keys(CHOICE_EFFECT_ALLOWLIST).filter((s) => recorded.includes(s)).sort();
    expect(listed).toEqual(rowSlugs);
    for (const r of allowRows) for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeTruthy();
  });
  it("the allow-list's allowedChoices equals the row's allowed values (null = none, all legal options)", () => {
    for (const r of rows.filter((x) => x.route === "allow")) {
      for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s].allowedChoices ?? null, s).toEqual(r.allowedValues);
    }
  });
  it("the action-feat rows (#3210, #3211, #3212) have no stance ticket and name their trackers", () => {
    for (const r of rows.filter((x) => x.issue === null)) expect(r.trackers, r.name).toEqual([3210, 3211, 3212]);
  });
  it("the 3 action feats that stay off are exactly the reviewed ones, each with a reason and no allow-list entry", () => {
    const off = rows.filter((r) => r.issue === null && r.route === "off");
    expect(off.flatMap((r) => r.featSlugs).sort()).toEqual(OFF_ACTION_FEATS);
    for (const r of off) {
      expect(r.reason.length, r.name).toBeGreaterThan(20);
      for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeUndefined();
    }
  });
  it("Furious Finish (#3318) moved off the choice route: it is a `sequence` row, has no allow-list entry, and ships as a reviewed override", () => {
    const row = rows.find((r) => r.featSlugs.includes("furious-finish"));
    expect(row.route).toBe("sequence");
    expect(row.allowedValues).toBeNull();
    expect(row.reason).toContain("rounds left in Rage");
    expect(CHOICE_EFFECT_ALLOWLIST["furious-finish"]).toBeUndefined();
    expect(FEAT_ACTION_OVERRIDES.has("furious-finish")).toBe(true);
  });
  it("Guided by the Stars (#3319) is a `funnel` row: no allow-list entry, and the reason names saves only", () => {
    const row = rows.find((r) => r.featSlugs.includes("guided-by-the-stars"));
    expect(row.route).toBe("funnel");
    expect(row.allowedValues).toBeNull();
    expect(row.reason).toContain("saving throws only");
    expect(CHOICE_EFFECT_ALLOWLIST["guided-by-the-stars"]).toBeUndefined();
  });
  it("Living Fortification (#3319) is an `initiative` row: no allow-list entry, and the reason names the reviewed initiative row", () => {
    const row = rows.find((r) => r.featSlugs.includes("living-fortification"));
    expect(row.route).toBe("initiative");
    expect(row.allowedValues).toBeNull();
    expect(row.reason).toContain("npc-initiative-actions");
    expect(CHOICE_EFFECT_ALLOWLIST["living-fortification"]).toBeUndefined();
  });
  it("the four parry rows (#3320) carry `choicesFrom: parryBonus`, matching the allow-list, with the +1 fallback as allowedValues", () => {
    const parry = rows.filter((r) => r.choicesFrom === "parryBonus");
    expect(parry.flatMap((r) => r.featSlugs).sort()).toEqual(["extravagant-parry", "twin-parry", "twinned-defense-fighter", "twinned-defense-swashbuckler"]);
    for (const r of parry) for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s].choicesFrom, s).toBe("parryBonus");
    expect(rows.find((r) => r.featSlugs.includes("dueling-parry")).choicesFrom).toBeUndefined();
  });
  it("the reasons are the spec's text, verbatim", () => {
    const reason = (slug) => rows.find((r) => r.featSlugs.includes(slug)).reason;
    for (const [slug, text] of Object.entries(OFF_REASONS)) expect(reason(slug), slug).toBe(text);
  });
  it("the admitted action feats are the fifteen reviewed ones, each `allow` with the reviewed allowed values", () => {
    const allow = rows.filter((r) => r.issue === null && r.route === "allow");
    expect(allow.flatMap((r) => r.featSlugs).sort()).toEqual(ALLOWED_ACTION_FEATS);
    const vals = Object.fromEntries(allow.map((r) => [r.featSlugs[0], r.allowedValues]));
    expect(vals["extravagant-parry"]).toEqual([1]);
    expect(vals["renewed-vigor"]).toEqual([2]);
    expect(vals["twin-parry"]).toEqual(["no"]);
    expect(vals["dueling-parry"]).toEqual(["no"]);
    expect(vals["animalistic-brutality"]).toBeNull();
    expect(vals["precious-ammunition"]).toBeNull();
  });
  it("Fane's Fourberie (#3206) is off, with its reason, and has no allow-list entry", () => {
    const row = rows.find((r) => r.issue === 3206);
    expect(row.route).toBe("off");
    expect(row.featSlugs).toEqual(["fanes-fourberie"]);
    expect(row.reason).toContain("matters only for a creature holding playing cards");
    expect(CHOICE_EFFECT_ALLOWLIST["fanes-fourberie"]).toBeUndefined();
  });
  it("Assume Earth's Mantle (#3205) is `allow` with no allowedChoices: exactly one size option is legal for any actor", () => {
    const row = rows.find((r) => r.issue === 3205);
    expect(row.route).toBe("allow");
    expect(row.featSlugs).toEqual(["assume-earths-mantle"]);
    expect(row.allowedValues).toBeNull();
    expect(CHOICE_EFFECT_ALLOWLIST["assume-earths-mantle"]).toBeTruthy();
  });
});

// #3213: Ghost Strike, Starlit Transformation, Prayer-Touched Weapon, Tail Toxin admitted; Poison Weapon stays off.
describe("owned-item choice review rows (#3213)", () => {
  const ADMITTED = ["ghost-strike", "prayer-touched-weapon", "starlit-transformation", "tail-toxin"];
  it("has exactly five rows, all tracked by #3213, each with a route and a reason", () => {
    expect(ownedRows.flatMap((r) => r.featSlugs).sort()).toEqual([...ADMITTED, "poison-weapon"].sort());
    for (const r of ownedRows) {
      expect(r.issue, r.name).toBeNull();
      expect(r.trackers, r.name).toEqual([3213]);
      expect(ROUTES, r.name).toContain(r.route);
      expect(r.reason.length, r.name).toBeGreaterThan(20);
      expect(r.allowedValues, r.name).toBeNull(); // the choice is an item id: no fixed value list
    }
  });
  it("the four admitted feats are `allow` rows with an allow-list entry; the entry's equippedOnly matches the pack's wielding requirement", () => {
    const allow = ownedRows.filter((r) => r.route === "allow");
    expect(allow.flatMap((r) => r.featSlugs).sort()).toEqual(ADMITTED);
    for (const s of ADMITTED) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeTruthy();
    const equipped = ADMITTED.filter((s) => CHOICE_EFFECT_ALLOWLIST[s].equippedOnly === true).sort();
    expect(equipped).toEqual(["prayer-touched-weapon", "tail-toxin"]);
  });
  it("Poison Weapon is `off` with its reason and no allow-list entry", () => {
    const row = ownedRows.find((r) => r.featSlugs.includes("poison-weapon"));
    expect(row.route).toBe("off");
    expect(row.reason).toBe("needs a prepared simple injury poison (daily preparation equal to level); the module does not model poison items, so offering it would grant 1d4, 2d4 or 4d4 poison damage the creature never prepared");
    expect(CHOICE_EFFECT_ALLOWLIST["poison-weapon"]).toBeUndefined();
  });
});


// #3348: Sacred Defense and Memory of Skill were recorded as `off` pending a separate allow-list review; #3338 then moved Sacred Defense to the `sequence` route.
describe("npc skill-rank review rows (#3348, #3338)", () => {
  it("has exactly two rows (Sacred Defense, Memory of Skill), tracked by #3348, each with a reason and no allow-list entry", () => {
    expect(npcRankRows.flatMap((r) => r.featSlugs).sort()).toEqual(["memory-of-skill", "sacred-defense"]);
    expect(npcRankRows).toHaveLength(2);
    for (const r of npcRankRows) {
      expect(r.issue, r.name).toBeNull();
      expect(r.trackers, r.name).toEqual([3348]);
      expect(r.allowedValues, r.name).toBeNull();
      expect(r.reason.length, r.name).toBeGreaterThan(20);
      // #3335: the allow-list is keyed by feat slug, so the CHARACTER Memory of Skill entry (group unresolvable-choice-set) is listed; an NPC
      // still gets nothing from it (rank unproven, see tests/unresolvable-choice-set-feats.test.mjs), so this row stays `off`.
      for (const s of r.featSlugs.filter((x) => x !== "memory-of-skill")) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeUndefined();
    }
  });
  it("Memory of Skill stays `off`", () => {
    expect(npcRankRows.find((r) => r.featSlugs.includes("memory-of-skill")).route).toBe("off");
  });
  it("Sacred Defense (#3338) moved off the choice route: it is a `sequence` row and ships as a reviewed override", () => {
    const row = npcRankRows.find((r) => r.featSlugs.includes("sacred-defense"));
    expect(row.route).toBe("sequence");
    expect(row.reason).toContain("Religion-check sequence");
    expect(FEAT_ACTION_OVERRIDES.has("sacred-defense")).toBe(true);
  });
  it("the stance and action-feat checks ignore these rows", () => {
    for (const r of npcRankRows) expect(rows).not.toContain(r);
  });
});

// #3360: Inventive Offensive, admitted once the item:hands-held atom is readable.
describe("weapon-trait review row (#3360)", () => {
  it("has exactly one row, an `allow` row tracked by #3360, with an allow-list entry that ends with combat", () => {
    expect(traitRows).toHaveLength(1);
    const [r] = traitRows;
    expect(r.featSlugs).toEqual(["inventive-offensive"]);
    expect(r.issue).toBeNull();
    expect(r.trackers).toEqual([3360]);
    expect(r.route).toBe("allow");
    expect(r.trackers).toEqual([3360]); // #3611 narrows the offer on the same row
    expect(r.allowedValues).toEqual(CHOICE_EFFECT_ALLOWLIST["inventive-offensive"].allowedChoices);
    expect(r.allowedValues.inventiveOffensiveFirstTrait).not.toContain("nonlethal");
    expect(r.reason.length).toBeGreaterThan(20);
    expect(CHOICE_EFFECT_ALLOWLIST["inventive-offensive"].endsWithCombat).toBe(true);
  });
  it("the stance and action-feat checks ignore this row", () => {
    for (const r of traitRows) expect(rows).not.toContain(r);
  });
});

// #3334: Mineral Deposits, Mutate Weapon, Shielding Wave, Exploding Bullet. Inventive Offensive (also a several-free-picks feat) was done under #3360.
describe("multi-pick review rows (#3334)", () => {
  const SLUGS = ["exploding-bullet", "mineral-deposits", "mutate-weapon", "shielding-wave"];
  it("has exactly the four feats, each an `allow` row tracked by #3334 with an allow-list entry and the pack text in its reason", () => {
    expect(multiRows.flatMap((r) => r.featSlugs).sort()).toEqual(SLUGS);
    for (const r of multiRows) {
      expect(r.issue, r.name).toBeNull();
      expect(r.trackers, r.name).toEqual([3334]);
      expect(r.route, r.name).toBe("allow");
      expect(r.reason, r.name).toContain("Pack text:");
      for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeTruthy();
    }
  });
  it("each row's allowedValues and choicesFrom equal the allow-list entry (null = no allowedChoices)", () => {
    for (const r of multiRows) {
      const entry = CHOICE_EFFECT_ALLOWLIST[r.featSlugs[0]];
      expect(entry.allowedChoices ?? null, r.name).toEqual(r.allowedValues);
      expect(entry.choicesFrom, r.name).toBe(r.choicesFrom);
    }
  });
  it("the rows carry the reviewed choicesFrom keys and the entries the reviewed endings", () => {
    const by = Object.fromEntries(multiRows.map((r) => [r.featSlugs[0], r.choicesFrom ?? null]));
    expect(by).toEqual({ "exploding-bullet": "unloadedFirearm", "mineral-deposits": "ownedUnarmed", "mutate-weapon": null, "shielding-wave": "waterDivisor" });
    expect(CHOICE_EFFECT_ALLOWLIST["mineral-deposits"].until).toBe("endOfTurn");
    expect(CHOICE_EFFECT_ALLOWLIST["exploding-bullet"].reloadsFirearm).toBe("explodingBulletWeapon");
    for (const s of SLUGS) expect(CHOICE_EFFECT_ALLOWLIST[s].endsWithCombat, s).toBe(true);
  });
  it("the named limits are in the rows (Shielding Wave level 1 and every-hit resistance; Exploding Bullet multi-action reloads and volatile spark)", () => {
    const reason = (slug) => multiRows.find((r) => r.featSlugs.includes(slug)).reason;
    expect(reason("shielding-wave")).toContain("gives 0 although the text says minimum 1");
    expect(reason("shielding-wave")).toContain("every hit");
    expect(reason("exploding-bullet")).toContain("more than one action is not offered");
    expect(reason("exploding-bullet")).toContain("volatile spark");
  });
  it("the stance and action-feat checks ignore these rows", () => {
    for (const r of multiRows) expect(rows).not.toContain(r);
  });
});

// #3335: Inspiring Recitation, Memory of Skill (character), Psi Strikes, Herald's Weapon, Apparition's Enhancement.
describe("unresolvable-ChoiceSet review rows (#3335)", () => {
  const SLUGS = ["apparitions-enhancement", "heralds-weapon", "inspiring-recitation", "memory-of-skill", "psi-strikes"];
  const COMBAT = ["acrobatics", "athletics", "deception", "intimidation", "medicine", "stealth", "thievery"];
  it("has exactly the five feats, each an `allow` row tracked by #3335 with an allow-list entry and the pack text in its reason", () => {
    expect(unresolvableRows.flatMap((r) => r.featSlugs).sort()).toEqual(SLUGS);
    for (const r of unresolvableRows) {
      expect(r.issue, r.name).toBeNull();
      expect(r.trackers, r.name).toEqual([3335]);
      expect(r.route, r.name).toBe("allow");
      expect(r.reason, r.name).toContain("Pack text:");
      for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeTruthy();
    }
  });
  it("each row's allowedValues, choicesFrom, weaponPick and cast gate equal the allow-list entry", () => {
    for (const r of unresolvableRows) {
      const entry = CHOICE_EFFECT_ALLOWLIST[r.featSlugs[0]];
      expect(entry.allowedChoices ?? null, r.name).toEqual(r.allowedValues);
      expect(entry.choicesFrom, r.name).toBe(r.choicesFrom);
      expect(entry.weaponPick, r.name).toBe(r.weaponPick);
      expect(entry.requiresLastActionCast ?? false, r.name).toBe(r.requiresLastActionCast ?? false);
      expect(entry.nonCantrip ?? false, r.name).toBe(r.nonCantrip ?? false);
    }
  });
  it("the reviewed skill set is the seven combat skills; the cast gates and endings are the reviewed ones", () => {
    expect(CHOICE_EFFECT_ALLOWLIST["inspiring-recitation"].allowedChoices).toEqual({ skill: COMBAT });
    expect(CHOICE_EFFECT_ALLOWLIST["memory-of-skill"].allowedChoices).toEqual({ skill: COMBAT });
    expect(CHOICE_EFFECT_ALLOWLIST["inspiring-recitation"].requiresSkillRank).toEqual({ skill: "performance", rank: 1 });
    expect(CHOICE_EFFECT_ALLOWLIST["psi-strikes"].requiresLastActionCast).toBe(true);
    expect(CHOICE_EFFECT_ALLOWLIST["psi-strikes"].nonCantrip).toBeUndefined();
    expect(CHOICE_EFFECT_ALLOWLIST["apparitions-enhancement"]).toMatchObject({ requiresLastActionCast: true, nonCantrip: true });
    for (const s of ["heralds-weapon", "memory-of-skill"]) expect(CHOICE_EFFECT_ALLOWLIST[s].endsWithCombat, s).toBe(true);
    for (const s of ["psi-strikes", "heralds-weapon", "apparitions-enhancement"]) expect(CHOICE_EFFECT_ALLOWLIST[s].weaponPick, s).toBe("primary");
  });
  it("the named limits are in the rows", () => {
    const reason = (slug) => unresolvableRows.find((r) => r.featSlugs.includes(slug)).reason;
    expect(reason("inspiring-recitation")).toContain("Sustaining is not modelled");
    expect(reason("psi-strikes")).toContain("Unleash Psyche is not an AI action");
    expect(reason("memory-of-skill")).toContain("npc-skill-rank");
  });
  it("the stance and action-feat checks ignore these rows", () => {
    for (const r of unresolvableRows) expect(rows).not.toContain(r);
  });
});

// #3337: Energy Ward and Bespell Strikes. Energy Ablation (the third feat of the ticket) is a spellshape: see the plan's Corrections section.
describe("cast-spell-derived review rows (#3337)", () => {
  it("has exactly Energy Ward and Bespell Strikes, each an `allow` row tracked by #3337 with an allow-list entry and the pack text in its reason", () => {
    expect(castRows.flatMap((r) => r.featSlugs).sort()).toEqual(["bespell-strikes", "energy-ward"]);
    for (const r of castRows) {
      expect(r.issue, r.name).toBeNull();
      expect(r.trackers, r.name).toEqual([3337]);
      expect(r.route, r.name).toBe("allow");
      expect(r.reason, r.name).toContain("Pack text:");
      for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeTruthy();
    }
  });
  it("each row's allowedValues, choicesFrom, weaponPick and cast gates equal the allow-list entry", () => {
    for (const r of castRows) {
      const entry = CHOICE_EFFECT_ALLOWLIST[r.featSlugs[0]];
      expect(entry.allowedChoices ?? null, r.name).toEqual(r.allowedValues);
      expect(entry.choicesFrom, r.name).toBe(r.choicesFrom);
      expect(entry.weaponPick, r.name).toBe(r.weaponPick);
      expect(entry.requiresLastActionCast ?? false, r.name).toBe(r.requiresLastActionCast ?? false);
      expect(entry.nonCantrip ?? false, r.name).toBe(r.nonCantrip ?? false);
      expect(entry.dealtEnergy ?? false, r.name).toBe(r.dealtEnergy ?? false);
    }
    expect(CHOICE_EFFECT_ALLOWLIST["energy-ward"].choicesFrom).toBe("castRank");
    expect(CHOICE_EFFECT_ALLOWLIST["bespell-strikes"].choicesFrom).toBe("castInstead");
  });
  it("the named limits are in the rows (the free energy type; force not kept beside a different type)", () => {
    const reason = (slug) => castRows.find((r) => r.featSlugs.includes(slug)).reason;
    expect(reason("energy-ward")).toContain("free pick");
    expect(reason("bespell-strikes")).toContain("force is not kept");
  });
  it("the stance and action-feat checks ignore these rows", () => {
    for (const r of castRows) expect(rows).not.toContain(r);
  });
});
