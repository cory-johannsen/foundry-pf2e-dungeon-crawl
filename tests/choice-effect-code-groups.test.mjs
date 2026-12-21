import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyChoice, legalChoices, restrictChoices, choiceCombinations, CHOICE_ENTRIES_PER_FEAT_CAP } from "../scripts/feat-effect-choices.mjs";
import { choiceSelfEffectEntries } from "../scripts/combat-leaves-2.mjs";

// #3214 Task 1: several free ChoiceSets in one effect. Rule shapes are the pack's (Mutate Weapon, Shielding Wave, Exploding Bullet).
const pf2e = checkPf2eDataDir();
const packEffect = (n) => JSON.parse(readFileSync(join(pf2e.packsDir, `feat-effects/${n}.json`), "utf8"));
// Live shape: getRollOptions() returns an Array; items expose getRollOptions("item") as an Array.
const live = ({ rollOptions = [], items = [] } = {}) => ({ type: "character", getRollOptions: () => rollOptions, items });
const set = (flag, values, extra = {}) => ({ key: "ChoiceSet", flag, choices: values.map((v) => ({ label: String(v), value: v })), ...extra });
const effect = (rules, extra = {}) => ({ name: "Effect: T", system: { rules }, ...extra });
const twoSets = () => effect([set("a", ["x", "y"]), set("b", [1, 2])]);

describe("applyChoice picks (#3214)", () => {
  it("bakes every pick and mirrors each into rulesSelections under its own flag", () => {
    const out = applyChoice(twoSets(), live(), { picks: [{ ruleIndex: 0, value: "x" }, { ruleIndex: 1, value: 2 }] });
    expect(out.system.rules[0].selection).toBe("x");
    expect(out.system.rules[1].selection).toBe(2);
    expect(out.flags.pf2e.rulesSelections).toEqual({ a: "x", b: 2 });
  });
  it("returns null for a forged or stale pick list and applies nothing", () => {
    const e = twoSets();
    const bad = [
      { picks: [{ ruleIndex: 0, value: "x" }] }, // too short
      { picks: [{ ruleIndex: 0, value: "x" }, { ruleIndex: 1, value: 2 }, { ruleIndex: 1, value: 1 }] }, // extra
      { picks: [{ ruleIndex: 0, value: "z" }, { ruleIndex: 1, value: 2 }] }, // illegal for its own set
      { picks: [{ ruleIndex: 0, value: 2 }, { ruleIndex: 1, value: "x" }] }, // values swapped between sets
      { picks: [{ ruleIndex: 1, value: 2 }, { ruleIndex: 0, value: "x" }] }, // out of order
      { picks: [{ ruleIndex: 0, value: "x" }, { ruleIndex: 0, value: "y" }] }, // duplicate index
      { ruleIndex: 0, value: "x" }, // single pick against a multi-set effect
      { picks: "x" },
      { picks: [] },
      { picks: [null, null] },
    ];
    for (const c of bad) expect(applyChoice(e, live(), c), JSON.stringify(c)).toBeNull();
    expect(applyChoice(e, live(), null)).toBeNull();
  });
  it("a set skipped by its own predicate takes no pick and does not shift the others", () => {
    const e = effect([set("a", ["x"]), set("skipped", ["q"], { predicate: ["never"] }), set("c", ["z"])]);
    const out = applyChoice(e, live(), { picks: [{ ruleIndex: 0, value: "x" }, { ruleIndex: 2, value: "z" }] });
    expect(out.flags.pf2e.rulesSelections).toEqual({ a: "x", c: "z" });
    expect(applyChoice(e, live(), { picks: [{ ruleIndex: 0, value: "x" }, { ruleIndex: 1, value: "q" }, { ruleIndex: 2, value: "z" }] })).toBeNull();
  });
  it("the single-set form and the no-ChoiceSet form are unchanged", () => {
    const one = effect([set("a", ["x", "y"])]);
    expect(applyChoice(one, live(), { ruleIndex: 0, value: "y" }).flags.pf2e.rulesSelections).toEqual({ a: "y" });
    expect(applyChoice(one, live(), { picks: [{ ruleIndex: 0, value: "y" }] }).flags.pf2e.rulesSelections).toEqual({ a: "y" });
    const none = effect([{ key: "FlatModifier" }]);
    expect(applyChoice(none, live(), null)).toBe(none);
    expect(applyChoice(none, live(), { picks: [{ ruleIndex: 0, value: "x" }] })).toBeNull();
  });
  it("does not mutate its input", () => {
    const e = twoSets();
    const before = structuredClone(e);
    applyChoice(e, live(), { picks: [{ ruleIndex: 0, value: "x" }, { ruleIndex: 1, value: 2 }] });
    expect(e).toEqual(before);
  });
  it("an object allowedChoices restricts only the sets it names; an array still means the single set", () => {
    const cfg = { allowedChoices: { a: ["y"] } };
    const ok = { picks: [{ ruleIndex: 0, value: "y" }, { ruleIndex: 1, value: 1 }] };
    expect(applyChoice(twoSets(), live(), ok, undefined, cfg)).not.toBeNull();
    expect(applyChoice(twoSets(), live(), { picks: [{ ruleIndex: 0, value: "x" }, { ruleIndex: 1, value: 1 }] }, undefined, cfg)).toBeNull();
    const one = effect([set("a", ["x", "y"])]);
    expect(applyChoice(one, live(), { ruleIndex: 0, value: "x" }, undefined, { allowedChoices: ["y"] })).toBeNull();
    expect(applyChoice(one, live(), { ruleIndex: 0, value: "y" }, undefined, { allowedChoices: ["y"] })).not.toBeNull();
    // an array on a multi-set effect cannot say which set it means: nothing is offered
    expect(applyChoice(twoSets(), live(), ok, undefined, { allowedChoices: ["y", 1] })).toBeNull();
  });
  it("a later set's options see the roll option an earlier pick sets (Inventive Offensive's second trait)", () => {
    const first = set("t1", ["a", "b"], { rollOption: "io" });
    const second = { key: "ChoiceSet", flag: "t2", choices: ["a", "b"].map((v) => ({ label: v, value: v, predicate: [{ not: `io:${v}` }] })) };
    const e = effect([first, second]);
    expect(applyChoice(e, live(), { picks: [{ ruleIndex: 0, value: "a" }, { ruleIndex: 1, value: "a" }] })).toBeNull();
    expect(applyChoice(e, live(), { picks: [{ ruleIndex: 0, value: "a" }, { ruleIndex: 1, value: "b" }] })).not.toBeNull();
    expect(choiceCombinations(legalChoices(e, live()), null, (picks) => legalChoices(e, live(), undefined, null, picks)).map((c) => c.picks.map((p) => p.value))).toEqual([["a", "b"], ["b", "a"]]);
  });
});

describe("pick order and a later set that an earlier pick removes (#3214)", () => {
  it("picks for sets with the same legal values must still be in rule order", () => {
    const e = effect([set("a", [1, 2]), set("b", [1, 2])]);
    expect(applyChoice(e, live(), { picks: [{ ruleIndex: 1, value: 1 }, { ruleIndex: 0, value: 1 }] })).toBeNull();
    expect(applyChoice(e, live(), { picks: [{ ruleIndex: 0, value: 1 }, { ruleIndex: 1, value: 1 }] })).not.toBeNull();
  });
  // second set only exists while the first pick is not "a" (its own predicate reads the first set's roll option)
  const dependent = () => effect([set("first", ["a", "b"], { rollOption: "r" }), set("second", ["z"], { predicate: [{ not: "r:a" }] })]);
  it("a pick that removes a later set makes the pick list stale (null, no throw)", () => {
    expect(applyChoice(dependent(), live(), { picks: [{ ruleIndex: 0, value: "a" }, { ruleIndex: 1, value: "z" }] })).toBeNull();
    expect(applyChoice(dependent(), live(), { picks: [{ ruleIndex: 0, value: "b" }, { ruleIndex: 1, value: "z" }] })).not.toBeNull();
  });
  it("choiceCombinations with refine drops that branch", () => {
    const e = dependent();
    const combos = choiceCombinations(legalChoices(e, live()), null, (picks) => legalChoices(e, live(), undefined, null, picks));
    expect(combos.map((c) => c.picks.map((p) => p.value))).toEqual([["b", "z"]]);
  });
});

describe("restrictChoices choicesFrom lastSpellCast (#3146)", () => {
  const cfg = { choicesFrom: "lastSpellCast" };
  const opts = ["weapon-damage", "fire", "cold", "force", "acid"].map((value) => ({ value, label: value }));
  it("keeps force first, then the spell's types that are options of the set, never weapon damage", () => {
    expect(restrictChoices(opts, cfg, { setCount: 1, spellTypes: ["cold", "fire", "weapon-damage", "banana"] }).map((o) => o.value)).toEqual(["force", "fire", "cold"]);
  });
  it("without a cast (no ctx, no types, or types that are not an array) it is force only; with several sets nothing", () => {
    for (const ctx of [null, {}, { spellTypes: [] }, { spellTypes: "fire" }]) expect(restrictChoices(opts, cfg, ctx).map((o) => o.value)).toEqual(["force"]);
    expect(restrictChoices(opts, cfg, { setCount: 2, spellTypes: ["fire"] })).toEqual([]);
  });
  it("applyChoice threads the context: a type is accepted only while it is offered", () => {
    const source = { system: { rules: [{ key: "ChoiceSet", flag: "x", choices: [{ value: "fire", label: "fire" }, { value: "force", label: "force" }] }] } };
    const pick = (value, ctx) => applyChoice(source, { getRollOptions: () => [] }, { ruleIndex: 0, value, label: value }, (k) => k, cfg, ctx);
    expect(pick("fire", { spellTypes: ["fire"] })).not.toBeNull();
    expect(pick("fire", { spellTypes: [] })).toBeNull();
    expect(pick("fire")).toBeNull();
    expect(pick("force")).not.toBeNull();
  });
});

describe("restrictChoices ctx (#3214)", () => {
  const opts = [{ value: "x" }, { value: "y" }];
  it("keeps the two-argument array form and the no-config form", () => {
    expect(restrictChoices(opts, { allowedChoices: ["y"] })).toEqual([{ value: "y" }]);
    expect(restrictChoices(opts, null)).toBe(opts);
  });
  it("object form: the named flag is restricted, an unnamed flag is fully legal", () => {
    expect(restrictChoices(opts, { allowedChoices: { a: ["y"] } }, { flag: "a", setCount: 2 })).toEqual([{ value: "y" }]);
    expect(restrictChoices(opts, { allowedChoices: { a: ["y"] } }, { flag: "b", setCount: 2 })).toBe(opts);
  });
});

describe("choiceCombinations (#3214)", () => {
  it("is the product of each set's restricted options, in set order", () => {
    const legal = legalChoices(twoSets(), live());
    const combos = choiceCombinations(legal, { allowedChoices: { b: [2] } });
    expect(combos.map((c) => c.picks.map((p) => [p.ruleIndex, p.value]))).toEqual([[[0, "x"], [1, 2]], [[0, "y"], [1, 2]]]);
    expect(choiceCombinations(legal, null)).toHaveLength(4);
  });
  it("is empty when any set has no option", () => {
    expect(choiceCombinations([{ ruleIndex: 0, flag: "a", options: [] }], null)).toEqual([]);
  });
});

describe("choiceSelfEffectEntries with several ChoiceSets (#3214)", () => {
  const item = { id: "i1", slug: "feat-x", name: "Feat X", system: { traits: { value: [] }, frequency: null, actionType: { value: "action" } } };
  const build = (eff, actor = live(), config = { note: "n" }) => {
    const effectDoc = { slug: "effect-feat-x", toObject: () => structuredClone(eff) };
    return choiceSelfEffectEntries(actor, item, effectDoc, config, { cost: 1, isStance: false });
  };
  it("lists one entry per surviving combination and the executor's applyChoice accepts each (round trip)", async () => {
    const eff = effect([{ key: "FlatModifier" }, ...twoSets().system.rules], { system: { rules: [{ key: "FlatModifier", selector: "x", value: 1 }, set("a", ["x", "y"]), set("b", [1, 2])], duration: { unit: "rounds", value: 1 } } });
    const entries = await build(eff);
    expect(entries).toHaveLength(4);
    const slugs = entries.map((e) => e.entry.slug);
    expect(new Set(slugs).size).toBe(4);
    for (const { entry } of entries) {
      expect(entry.baseSlug).toBe("feat-x");
      expect(entry.choice.picks).toHaveLength(2);
      expect(applyChoice(eff, live(), entry.choice, undefined, { note: "n" })).not.toBeNull();
    }
  });
  it("lists only the combinations the per-flag allowedChoices leaves", async () => {
    const eff = { system: { rules: [set("a", ["x", "y"]), set("b", [1, 2])], duration: { unit: "rounds", value: 1 } } };
    const entries = await build(eff, live(), { note: "n", allowedChoices: { a: ["x"] } });
    expect(entries.map((e) => e.entry.choice.picks.map((p) => p.value))).toEqual([["x", 1], ["x", 2]]);
  });
  it(`returns no entries and a debug line naming the cap when combinations exceed ${CHOICE_ENTRIES_PER_FEAT_CAP}`, async () => {
    const dbg = vi.spyOn(console, "debug").mockImplementation(() => {});
    const eff = { system: { rules: [set("a", ["x", "y", "z"]), set("b", [1, 2, 3])], duration: { unit: "rounds", value: 1 } } };
    expect(await build(eff)).toEqual([]);
    expect(dbg.mock.calls.flat().join(" ")).toMatch(/CHOICE_ENTRIES_PER_FEAT_CAP/);
    dbg.mockRestore();
  });
  it("the builder lists only combinations whose later set stays legal after the earlier pick (Inventive Offensive's second trait)", async () => {
    const first = set("t1", ["a", "b"], { rollOption: "io" });
    const second = { key: "ChoiceSet", flag: "t2", choices: ["a", "b"].map((v) => ({ label: v, value: v, predicate: [{ not: `io:${v}` }] })) };
    const eff = { system: { rules: [first, second], duration: { unit: "rounds", value: 1 } } };
    const entries = await build(eff);
    expect(entries.map((e) => e.entry.choice.picks.map((p) => p.value))).toEqual([["a", "b"], ["b", "a"]]);
  });
  it("the single-set path is unchanged (one entry per option, choice without picks)", async () => {
    const eff = { system: { rules: [set("a", ["x", "y"])], duration: { unit: "rounds", value: 1 } } };
    const entries = await build(eff);
    expect(entries.map((e) => e.entry.slug)).toEqual(["feat-x:x", "feat-x:y"]);
    expect(entries[0].entry.choice).toEqual({ ruleIndex: 0, value: "x", label: "x" });
  });
  it.skipIf(pf2e.missing)("the real Shielding Wave pack effect yields 4 combinations that applyChoice accepts", async () => {
    const eff = packEffect("effect-shielding-wave");
    const entries = await build(eff);
    expect(entries).toHaveLength(4);
    for (const { entry } of entries) expect(applyChoice(eff, live(), entry.choice, undefined, { note: "n" })).not.toBeNull();
  });
  it.skipIf(pf2e.missing)("the real Mutate Weapon effect: the first set is gated by living-weapon roll options, the second is free", () => {
    const eff = packEffect("effect-mutate-weapon");
    const actor = live({ rollOptions: ["living-weapon:claw", "living-weapon:jaws"] });
    const legal = legalChoices(eff, actor);
    expect(legal.map((s) => s.flag)).toEqual(["mutateWeaponTarget", "effectMutateWeapon"]);
    expect(legal[0].options.map((o) => o.value)).toEqual(["claw", "jaws"]);
    expect(choiceCombinations(legal, null)).toHaveLength(4);
    expect(applyChoice(eff, actor, { picks: [{ ruleIndex: 0, value: "claw" }, { ruleIndex: 2, value: "reach" }] }).flags.pf2e.rulesSelections).toEqual({ mutateWeaponTarget: "claw", effectMutateWeapon: "reach" });
  });
});
