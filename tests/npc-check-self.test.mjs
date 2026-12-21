import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { validateCheckTable } from "../scripts/npc-check-abilities.mjs";
import { simpleDcForLevel } from "../scripts/skill-challenge-mechanics.mjs";
import { levelStandardDc, bestSkillMod } from "../scripts/npc-check-self.mjs";

// #3215 Task 1: the `self` mode and the `levelStandard` DC of the check family (pure half).
// GM Core "DC by level" (-1..25: 13 14 15 16 18 19 20 22 23 24 26 27 28 30 31 32 34 35 36 38 39 40 42 44 46 48 50) was compared with
// SIMPLE_DC_BY_LEVEL in skill-challenge-mechanics.mjs line by line: they agree for every level, so levelStandardDc delegates to simpleDcForLevel.
const GM_CORE = [13, 14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];

const hash = "0123456789abcd";
function selfEntry(over = {}) {
  return {
    key: "check-vs-dc|test-stance", name: "Test Stance", descriptionHash: hash, cost: 1,
    check: { kind: "skill", skills: ["deception"], dc: "levelStandard" },
    targets: { mode: "self" },
    outcomes: { criticalSuccess: [{ kind: "grantEffect", uuid: "Compendium.pf2e.feat-effects.Item.kyrvZfZfzKK1vx9b", name: "Stance: Test", preset: { flag: "auraRadius", value: 20 } }] },
    immunity: { trigger: "critFailure", seconds: 60 },
    reviewer: "#3215 test entry, long enough",
    fixture: { name: "Test Stance", cost: 1, descriptionHash: hash },
    ...over,
  };
}
const problemsOf = (e) => validateCheckTable({ entries: [e] }).problems;

describe("levelStandardDc", () => {
  it("is the GM Core DC by level", () => {
    expect(levelStandardDc(4)).toBe(19);
    expect(levelStandardDc(0)).toBe(14);
    expect(levelStandardDc(1)).toBe(15);
    expect(levelStandardDc(10)).toBe(27);
    GM_CORE.forEach((dc, i) => expect(levelStandardDc(i - 1), `level ${i - 1}`).toBe(dc));
    expect(GM_CORE.map((_, i) => simpleDcForLevel(i - 1))).toEqual(GM_CORE);
  });
});

describe("validateCheckTable: the self mode and the levelStandard DC", () => {
  it("accepts a self entry with skills and the levelStandard DC", () => {
    expect(problemsOf(selfEntry())).toEqual([]);
    expect(problemsOf(selfEntry({ check: { kind: "skill", skills: ["society", "warfare-lore"], dc: "levelStandard" } }))).toEqual([]);
  });
  it("rejects a self entry carrying a range, hearing or understanding", () => {
    expect(problemsOf(selfEntry({ targets: { mode: "self", rangeFeet: 30 } })).join()).toMatch(/rangeFeet/);
    expect(problemsOf(selfEntry({ targets: { mode: "self", hear: true } })).join()).toMatch(/hear/);
  });
  it("rejects levelStandard with a foe mode, with a Demoralize, an empty skills list, or a single `skill` field", () => {
    expect(problemsOf(selfEntry({ targets: { mode: "one", rangeFeet: 30 } })).join()).toMatch(/levelStandard/);
    expect(problemsOf(selfEntry({ check: { kind: "demoralize" } })).join()).toMatch(/self/);
    expect(problemsOf(selfEntry({ check: { kind: "skill", skills: [], dc: "levelStandard" } })).join()).toMatch(/skills/);
    expect(problemsOf(selfEntry({ check: { kind: "skill", skill: "deception", dc: "levelStandard" } })).join()).toMatch(/skills/);
  });
  it("rejects a self entry whose check is a foe DC, or whose skills are not slugs", () => {
    expect(problemsOf(selfEntry({ check: { kind: "skill", skills: ["deception"], dc: "will" } })).join()).toMatch(/self/);
    expect(problemsOf(selfEntry({ check: { kind: "skill", skills: ["Not A Slug"], dc: "levelStandard" } })).join()).toMatch(/skill slug/);
  });
  it("rejects a self entry whose immunity is not { trigger: critFailure, seconds }", () => {
    expect(problemsOf(selfEntry({ immunity: { trigger: "always", seconds: 60 } })).join()).toMatch(/critFailure/);
    expect(problemsOf(selfEntry({ immunity: undefined }))).toEqual([]);
  });
  it("keeps every shipped foe entry valid", () => {
    const raw = JSON.parse(readFileSync(new URL("../data/npc-check-abilities.json", import.meta.url), "utf8"));
    expect(validateCheckTable(raw).problems).toEqual([]);
  });
});

describe("bestSkillMod (live shape: actor.skills keyed by slug, Lore included, each with a numeric mod)", () => {
  const actor = (skills, stats = {}) => ({ skills, getStatistic: (s) => stats[s] ?? null });
  it("returns the higher of two skills", () => {
    expect(bestSkillMod(actor({ society: { mod: 5 }, "warfare-lore": { mod: 9 } }), ["society", "warfare-lore"])).toEqual({ skill: "warfare-lore", mod: 9 });
    expect(bestSkillMod(actor({ society: { mod: 11 }, "warfare-lore": { mod: 9 } }), ["society", "warfare-lore"])).toEqual({ skill: "society", mod: 11 });
  });
  it("returns the one present when the other is absent, a tie keeps the first listed", () => {
    expect(bestSkillMod(actor({ society: { mod: 5 } }), ["society", "warfare-lore"])).toEqual({ skill: "society", mod: 5 });
    expect(bestSkillMod(actor({ society: { mod: 7 }, "warfare-lore": { mod: 7 } }), ["society", "warfare-lore"])).toEqual({ skill: "society", mod: 7 });
  });
  it("falls back to getStatistic and returns null when neither is readable", () => {
    expect(bestSkillMod(actor({}, { "warfare-lore": { mod: 4 } }), ["society", "warfare-lore"])).toEqual({ skill: "warfare-lore", mod: 4 });
    expect(bestSkillMod(actor({}), ["society", "warfare-lore"])).toBeNull();
    expect(bestSkillMod(actor({ society: { mod: "x" } }), ["society"])).toBeNull();
    expect(bestSkillMod(null, ["society"])).toBeNull();
  });
});
