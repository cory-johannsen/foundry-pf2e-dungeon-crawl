import { describe, it, expect } from "vitest";
import { classifyTransformation, rankTransformations, transformationRows, environmentCount, buildFixture, buildReport } from "../tools/audit-transformations.mjs";

// #1077: the transformation audit's pure pieces.
const item = (name, html, over = {}) => ({
  type: "action",
  name,
  system: { actionType: { value: "action" }, actions: { value: 1 }, description: { value: html }, traits: { value: ["polymorph"] }, ...over },
});
const SPELLS = new Set(["humanoid form", "vapor form", "enlarge", "swarm form"]);
const classify = (html, over) => classifyTransformation(item("X", html, over), { spellEffects: SPELLS });

describe("classifyTransformation (#1077)", () => {
  it("a Humanoid Form-like ability is table-clean on a spell-effect base, with duration and Dismiss", () => {
    const r = classify("<p>The dragon reshapes into a humanoid. This has the effects of @UUID[Compendium.pf2e.spells-srd.Item.Humanoid Form] except that it lasts only 1 minute. The dragon can Dismiss the effect.</p>");
    expect(r).toMatchObject({ cls: "table-clean", reason: "spell-effect-base", proposal: { base: "Spell Effect: Humanoid Form", durationSeconds: 60, dismiss: true } });
  });

  it("a vapor-form ability reads 'as the Vapor Form spell' and the return to normal as a Dismiss", () => {
    const r = classify("<p>The vampire turns into a cloud of vapor, as the Vapor Form spell, or back to its normal form.</p>");
    expect(r).toMatchObject({ cls: "table-clean", proposal: { base: "Spell Effect: Vapor Form", durationSeconds: null, dismiss: true } });
  });

  it("the hand-reviewed named entries are table-clean", () => {
    expect(classifyTransformation(item("Crystalline Dust Form", "<p>The axiomite shifts into dust.</p>"))).toMatchObject({ cls: "table-clean", reason: "named-entry" });
  });

  it("a stat-block replacement needs a battle form", () => {
    expect(classify("<p>The tanuki can transform into a raccoon dog, using the statistics of pest form.</p>")).toMatchObject({ cls: "needs-battleform" });
    expect(classify("<p>The creature coalesces into a Huge shape. Melee limb +30 Damage 4d8+9 bludgeoning</p>")).toMatchObject({ cls: "needs-battleform" });
  });

  it("everything else is unsupported with a reason", () => {
    expect(classify("<p>The dragon takes on the appearance of any Small or Medium humanoid.</p>")).toMatchObject({ cls: "unsupported", reason: "appearance-only" });
    expect(classify("<p>It grows to the size of its choice of Large or Huge.</p>")).toMatchObject({ cls: "unsupported", reason: "needs-a-choice" });
    expect(classify("<p>The creature transforms in some strange way.</p>")).toMatchObject({ cls: "unsupported", reason: "unclassified" });
    expect(classify("<p>It turns to stone and the target makes a @Check[fortitude|dc:20] save.</p>")).toMatchObject({ cls: "unsupported", reason: "other-mechanics" });
    expect(classify("<p>As the Humanoid Form spell.</p>", { actionType: { value: "reaction" } })).toMatchObject({ cls: "unsupported", reason: "not-an-active-action" });
    expect(classify("<p>The thing changes shape.</p>@Localize[PF2E.NPC.Abilities.Glossary.ChangeShape]")).toMatchObject({ cls: "unsupported", reason: "change-shape-appearance" });
  });

  it("a spell base that cannot be cloned faithfully, or outlasts the encounter, is not clean", () => {
    expect(classify("<p>They cast Swarm Form heightened to 6th rank, as the Swarm Form spell, for 1 hour.</p>")).toMatchObject({ cls: "unsupported", reason: "rank-scaled-base" });
    expect(classify("<p>It gains the effects of a Humanoid Form spell for 8 hours.</p>")).toMatchObject({ cls: "unsupported", reason: "outlasts-the-encounter" });
  });
});

describe("transformationRows / rankTransformations (#1077)", () => {
  const actor = (pack, slug, items) => ({ pack, slug, name: slug, items });
  const A = "<p>The wisp turns into a cloud of vapor, as the Vapor Form spell.</p>";
  const B = "<p>It transforms into something strange.</p>";
  const actors = [
    actor("pathfinder-bestiary", "a1", [item("Mist", A), item("Jump", "<p>It jumps.</p>", { traits: { value: [] } })]),
    actor("pathfinder-bestiary", "a2", [item("Mist", A)]),
    actor("pathfinder-monster-core", "b1", [item("Strange", B)]),
    actor("pathfinder-monster-core", "b2", [item("Mist", A), item("Strange", B)]),
    actor("pathfinder-monster-core", "c1", [item("Alpha Odd", B)]),
  ];
  const environments = {
    pathfinder_bestiary__a1: ["any"],
    pathfinder_bestiary__a2: ["forest", "plains"],
    pathfinder_monster_core__b1: ["any"],
    pathfinder_monster_core__b2: ["swamp"],
  };
  const rows = transformationRows(actors, { spellEffects: SPELLS });

  it("selects only transformation-like actions", () => {
    expect(rows.map((r) => r.name).sort()).toEqual(["Alpha Odd", "Mist", "Mist", "Mist", "Strange", "Strange"]);
  });

  it("counts the distinct environments (any counts as all of them)", () => {
    expect(environmentCount(environments)).toBe(3);
  });

  it("ranks by creatures x encounter frequency, ties by name", () => {
    const ranked = rankTransformations(rows, { environments });
    // Mist: a1 any(3) + a2 (2) + b2 (1) = 6 frequency x 3 creatures = 18; Strange: b1 any(3) + b2 (1) = 4 x 2 = 8; Alpha Odd: c1 missing (1) x 1 = 1
    expect(ranked.map((g) => [g.name, g.score])).toEqual([["Mist", 18], ["Strange", 8], ["Alpha Odd", 1]]);
    expect(ranked[0]).toMatchObject({ cls: "table-clean", creatureCount: 3, creaturesSharingName: 3, encounterFrequency: 6 });
    const tie = rankTransformations([
      { ...rows[0], name: "Zed", actor: "t1", pack: "p" },
      { ...rows[0], name: "Abe", actor: "t2", pack: "p" },
    ], { environments: {} });
    expect(tie.map((g) => g.name)).toEqual(["Abe", "Zed"]);
  });

  it("the fixture and report are deterministic", () => {
    const one = JSON.stringify(buildFixture(rankTransformations(rows, { environments }), "src"));
    const two = JSON.stringify(buildFixture(rankTransformations([...rows].reverse(), { environments }), "src"));
    expect(two).toBe(one);
    expect(buildReport(rankTransformations(rows, { environments }))).toMatch(/table-clean: 1 groups/);
  });
});
