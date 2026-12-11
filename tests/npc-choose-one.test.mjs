import { describe, it, expect, vi } from "vitest";
import {
  expandOptions, outcomeFor, higherConditionValue, debilitationEffectSource, validateChooseOneTable, describeChooseOne,
  saveTraitsOf, applyChooseOne, matchChooseOneEntry, setChooseOneTable, getChooseOneTable,
} from "../scripts/npc-choose-one.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1701 Task 1: the pure choose-one helpers (the shipped table is tested in npc-choose-one-table.test.mjs).
const cond = (slug, value, durationSeconds) => ({ slug, value, ...(durationSeconds ? { durationSeconds } : {}) });
const wicked = (over = {}) => ({
  key: "choose-one|test-wicked-bite", name: "Wicked Bite", descriptionHash: "0123456789abcd", kind: "wickedBite", cost: 1,
  requirements: [{ type: "lastActionWas", kind: "strike", limb: "jaws", damaged: true }],
  save: { stat: "fortitude", dc: 26 },
  options: [
    { key: "drainBlood", label: "Drain Blood", outcomes: { failure: { conditions: [cond("drained", 1)], heal: 10 }, criticalFailure: { conditions: [cond("drained", 2)], heal: 20 } } },
    { key: "drainVitality", label: "Drain Vitality", traits: ["necromancy"], outcomes: { failure: { conditions: [cond("enfeebled", 1, 3600)] }, criticalFailure: { conditions: [cond("enfeebled", 2, 3600)] } } },
  ],
  reviewer: "a reviewer note long enough", fixture: { name: "Wicked Bite", cost: 1, descriptionHash: "0123456789abcd" },
  ...over,
});
const debil = (over = {}) => ({
  key: "choose-one|test-debilitating-strike", name: "Debilitating Strike", descriptionHash: "abcdef01234567", kind: "debilitation", cost: 0,
  trigger: "ownStrikeHit",
  options: [
    { key: "speed", label: "-10 ft status penalty to Speeds", effectUuid: "Compendium.pf2e.feat-effects.Item.yBTASi3FvnReAwHy" },
    { key: "enfeebled", label: "Enfeebled 1", condition: { slug: "enfeebled", value: 1 } },
    { key: "offGuard", label: "Off-Guard", condition: { slug: "off-guard" } },
  ],
  reviewer: "a reviewer note long enough", fixture: { name: "Debilitating Strike", cost: 0, descriptionHash: "abcdef01234567" },
  ...over,
});

describe("expandOptions", () => {
  it("one option per entry option, and no `both` without a critical hit", () => {
    expect(expandOptions(wicked(), { critical: false }).map((o) => o.key)).toEqual(["drainBlood", "drainVitality"]);
    expect(expandOptions(wicked()).map((o) => o.key)).toEqual(["drainBlood", "drainVitality"]);
  });
  it("adds `both` (every option id) after a critical hit", () => {
    const out = expandOptions(wicked(), { critical: true });
    expect(out.map((o) => o.key)).toEqual(["drainBlood", "drainVitality", "both"]);
    expect(out.at(-1).optionIds).toEqual(["drainBlood", "drainVitality"]);
    expect(out[0]).toEqual({ key: "drainBlood", label: "Drain Blood", optionIds: ["drainBlood"] });
  });
  it("a debilitation never has `both`", () => {
    expect(expandOptions(debil(), { critical: true }).map((o) => o.key)).toEqual(["speed", "enfeebled", "offGuard"]);
  });
});

describe("outcomeFor", () => {
  const [blood, vitality] = wicked().options;
  it("Drain Blood: failure Drained 1 and 10 HP, critical failure Drained 2 and 20 HP, a success nothing", () => {
    expect(outcomeFor(blood, "failure")).toEqual({ conditions: [cond("drained", 1)], heal: 10 });
    expect(outcomeFor(blood, "criticalFailure")).toEqual({ conditions: [cond("drained", 2)], heal: 20 });
    expect(outcomeFor(blood, "success")).toEqual({ conditions: [], heal: 0 });
    expect(outcomeFor(blood, "criticalSuccess")).toEqual({ conditions: [], heal: 0 });
  });
  it("Drain Vitality: Enfeebled 1 / 2 for one hour, no heal, nothing on a success", () => {
    expect(outcomeFor(vitality, "failure")).toEqual({ conditions: [cond("enfeebled", 1, 3600)], heal: 0 });
    expect(outcomeFor(vitality, "criticalFailure")).toEqual({ conditions: [cond("enfeebled", 2, 3600)], heal: 0 });
    expect(outcomeFor(vitality, "success")).toEqual({ conditions: [], heal: 0 });
  });
  it("Kharostan's Drain Blood carries Doomed with Drained and 20 / 40 HP", () => {
    const o = { key: "drainBlood", label: "Drain Blood", outcomes: { failure: { conditions: [cond("doomed", 1), cond("drained", 1)], heal: 20 }, criticalFailure: { conditions: [cond("doomed", 2), cond("drained", 2)], heal: 40 } } };
    expect(outcomeFor(o, "criticalFailure")).toEqual({ conditions: [cond("doomed", 2), cond("drained", 2)], heal: 40 });
  });
  it("a debilitation ignores the degree: its condition until the end of the user's next turn, or its effect", () => {
    const [speed, enf, off] = debil().options;
    expect(outcomeFor(enf)).toEqual({ conditions: [{ slug: "enfeebled", value: 1, durationUntil: "endOfNextTurn" }], heal: 0 });
    expect(outcomeFor(off, "success").conditions).toEqual([{ slug: "off-guard", durationUntil: "endOfNextTurn" }]);
    expect(outcomeFor(speed)).toEqual({ conditions: [], heal: 0, effectUuid: "Compendium.pf2e.feat-effects.Item.yBTASi3FvnReAwHy" });
  });
  it("does not hand out the table's own objects", () => {
    const out = outcomeFor(blood, "failure");
    out.conditions[0].value = 9;
    expect(blood.outcomes.failure.conditions[0].value).toBe(1);
  });
});

describe("higherConditionValue", () => {
  it("never lowers a condition", () => {
    expect(higherConditionValue(2, 1)).toBe(2);
    expect(higherConditionValue(0, 1)).toBe(1);
    expect(higherConditionValue(1, 2)).toBe(2);
    expect(higherConditionValue(undefined, 1)).toBe(1);
  });
});

describe("debilitationEffectSource", () => {
  const [speed, enf, off] = debil().options;
  it("the Speed penalty is the compendium effect, flagged with its source", () => {
    expect(debilitationEffectSource(speed, { sourceActorUuid: "Actor.a", itemName: "Debilitating Strike" })).toEqual({
      effectUuid: "Compendium.pf2e.feat-effects.Item.yBTASi3FvnReAwHy",
      flags: { debilitation: { key: "speed", source: "Actor.a", item: "Debilitating Strike" } },
    });
  });
  it("Enfeebled and Off-Guard are conditions", () => {
    expect(debilitationEffectSource(enf)).toEqual({ condition: "enfeebled", value: 1 });
    expect(debilitationEffectSource(off)).toEqual({ condition: "off-guard" });
  });
});

describe("saveTraitsOf and describeChooseOne", () => {
  it("only Drain Vitality carries necromancy, and `both` carries it for the one save", () => {
    expect(saveTraitsOf(wicked(), ["drainBlood"])).toEqual([]);
    expect(saveTraitsOf(wicked(), ["drainVitality"])).toEqual(["necromancy"]);
    expect(saveTraitsOf(wicked(), ["drainBlood", "drainVitality"])).toEqual(["necromancy"]);
  });
  it("states the DC, the save and each degree's numbers", () => {
    const [blood] = expandOptions(wicked());
    const text = describeChooseOne(wicked(), blood, { targetName: "Valeros" });
    expect(text).toContain("DC 26 Fortitude");
    expect(text).toContain("Drained 1 and the user regains 10 HP");
    expect(text).toContain("Drained 2 and the user regains 20 HP");
    expect(text).toContain("Valeros");
  });
});

describe("validateChooseOneTable", () => {
  const ok = (e) => validateChooseOneTable({ version: 1, entries: [e] });
  it("accepts a Wicked Bite and a debilitation entry", () => {
    expect(ok(wicked()).problems).toEqual([]);
    expect(ok(debil()).problems).toEqual([]);
    expect(validateChooseOneTable({ entries: [wicked(), debil()] }).entries).toHaveLength(2);
  });
  it("rejects an unknown kind, a missing hash and a missing DC", () => {
    expect(ok(wicked({ kind: "bogus" })).problems.join()).toContain("kind must be one of");
    expect(ok(wicked({ descriptionHash: undefined })).problems.join()).toContain("descriptionHash");
    expect(ok(wicked({ save: { stat: "fortitude" } })).problems.join()).toContain("save.dc");
    expect(ok(wicked({ save: undefined })).entries).toEqual([]);
  });
  it("needs exactly one of a trigger or requirements, and a trigger entry is free", () => {
    expect(ok(debil({ requirements: wicked().requirements })).entries).toEqual([]);
    expect(ok(debil({ trigger: undefined })).entries).toEqual([]);
    expect(ok(debil({ cost: 1 })).entries).toEqual([]);
  });
  it("rejects an unknown predicate, an option of the wrong kind and a bad effect uuid", () => {
    expect(ok(wicked({ requirements: [{ type: "bogus" }] })).entries).toEqual([]);
    const d = debil();
    d.options[0].effectUuid = "Compendium.pf2e.equipment.Item.abc";
    expect(ok(d).entries).toEqual([]);
    const w = wicked();
    w.options[0].condition = { slug: "x", value: 1 };
    expect(ok(w).entries).toEqual([]);
  });
  it("drops a duplicate key or pin, keeping the rest", () => {
    const r = validateChooseOneTable({ entries: [wicked(), wicked(), debil()] });
    expect(r.entries).toHaveLength(2);
    expect(r.problems.join()).toContain("duplicate");
  });
  it("rejects a non-object table", () => {
    expect(validateChooseOneTable(null).entries).toEqual([]);
    expect(validateChooseOneTable({}).problems[0]).toContain("entries array");
  });
});

describe("matchChooseOneEntry and the cache", () => {
  it("matches name and description hash, and the cache is settable", () => {
    const html = "<p>Some text</p>";
    const e = wicked({ descriptionHash: descriptionHash(html), fixture: { name: "Wicked Bite", cost: 1, descriptionHash: descriptionHash(html) } });
    const item = { name: "Wicked Bite", system: { description: { value: html } } };
    expect(matchChooseOneEntry([e], item)).toBe(e);
    expect(matchChooseOneEntry([e], { ...item, system: { description: { value: "<p>Other</p>" } } })).toBeNull();
    expect(matchChooseOneEntry([e], { ...item, name: "Other" })).toBeNull();
    expect(matchChooseOneEntry([], item)).toBeNull();
    setChooseOneTable([e]);
    expect(getChooseOneTable()).toEqual([e]);
    setChooseOneTable(null);
    expect(getChooseOneTable()).toEqual([]);
  });
});

describe("applyChooseOne", () => {
  const target = { id: "t1", name: "Valeros", actor: { id: "ta" } };
  const item = { name: "Wicked Bite" };
  const makeDeps = ({ degree = "failure", held = {}, heal = { performed: true, healed: 10 }, dup = false, effectOk = true } = {}) => ({
    rollSave: vi.fn(async () => degree),
    heal: vi.fn(async () => heal),
    conditionValue: vi.fn((_a, slug) => held[slug] ?? 0),
    raiseCondition: vi.fn(async () => {}),
    createEffect: vi.fn(async () => effectOk),
    hasDebilitation: vi.fn(async () => dup),
  });
  const optionOf = (entry, key, critical = false) => expandOptions(entry, { critical }).find((o) => o.key === key);
  const ctx = (entry, key, critical = false) => ({ combatant: { actor: { uuid: "Actor.a" } }, item, entry, option: optionOf(entry, key, critical), target });

  it("Drain Blood on a failure: Drained 1 and the failure heal, one save", async () => {
    const deps = makeDeps();
    const r = await applyChooseOne(ctx(wicked(), "drainBlood"), deps);
    expect(r).toMatchObject({ performed: true, healed: 10, tone: "success" });
    expect(deps.rollSave).toHaveBeenCalledTimes(1);
    expect(deps.rollSave).toHaveBeenCalledWith(target, { save: "fortitude", dc: 26, traits: [], rollOptions: [] });
    expect(deps.raiseCondition).toHaveBeenCalledWith(target.actor, "drained", 1, null);
    expect(deps.heal).toHaveBeenCalledWith(10);
  });
  it("Drain Blood on a critical failure: Drained 2 and the critical heal", async () => {
    const deps = makeDeps({ degree: "criticalFailure" });
    await applyChooseOne(ctx(wicked(), "drainBlood"), deps);
    expect(deps.raiseCondition).toHaveBeenCalledWith(target.actor, "drained", 2, null);
    expect(deps.heal).toHaveBeenCalledWith(20);
  });
  it("a success or critical success applies nothing but still spends the action", async () => {
    for (const degree of ["success", "criticalSuccess"]) {
      const deps = makeDeps({ degree });
      const r = await applyChooseOne(ctx(wicked(), "drainBlood"), deps);
      expect(r).toMatchObject({ performed: true, tone: "neutral" });
      expect(deps.raiseCondition).not.toHaveBeenCalled();
      expect(deps.heal).not.toHaveBeenCalled();
    }
  });
  it("Drain Vitality carries the necromancy trait and Enfeebled for an hour", async () => {
    const deps = makeDeps({ degree: "criticalFailure" });
    await applyChooseOne(ctx(wicked(), "drainVitality"), deps);
    expect(deps.rollSave).toHaveBeenCalledWith(target, { save: "fortitude", dc: 26, traits: ["necromancy"], rollOptions: [] });
    expect(deps.raiseCondition).toHaveBeenCalledWith(target.actor, "enfeebled", 2, { seconds: 3600 });
    expect(deps.heal).not.toHaveBeenCalled();
  });
  it("`both` rolls one save and applies both effects with it", async () => {
    const deps = makeDeps({ degree: "failure" });
    const r = await applyChooseOne(ctx(wicked(), "both", true), deps);
    expect(deps.rollSave).toHaveBeenCalledTimes(1);
    expect(deps.raiseCondition.mock.calls.map((c) => [c[1], c[2]])).toEqual([["drained", 1], ["enfeebled", 1]]);
    expect(deps.heal).toHaveBeenCalledWith(10);
    expect(r.performed).toBe(true);
  });
  it("an already more Drained target is not lowered, but the heal still applies", async () => {
    const deps = makeDeps({ held: { drained: 2 } });
    const r = await applyChooseOne(ctx(wicked(), "drainBlood"), deps);
    expect(deps.raiseCondition).not.toHaveBeenCalled();
    expect(deps.heal).toHaveBeenCalledWith(10);
    expect(r.text).toContain("already Drained 2");
  });
  it("a save that cannot be rolled spends nothing", async () => {
    const deps = makeDeps({ degree: null });
    expect(await applyChooseOne(ctx(wicked(), "drainBlood"), deps)).toEqual({ performed: false });
    expect(deps.heal).not.toHaveBeenCalled();
  });
  it("a missing target performs nothing", async () => {
    const deps = makeDeps();
    expect(await applyChooseOne({ ...ctx(wicked(), "drainBlood"), target: null }, deps)).toEqual({ performed: false });
    expect(deps.rollSave).not.toHaveBeenCalled();
  });

  it("a debilitation condition is raised until the end of the user's next turn, with no save", async () => {
    const deps = makeDeps();
    const r = await applyChooseOne(ctx(debil(), "enfeebled"), deps);
    expect(r.performed).toBe(true);
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.raiseCondition).toHaveBeenCalledWith(target.actor, "enfeebled", 1, { untilEndOfNextTurn: true, debilitation: "enfeebled" });
  });
  it("Off-Guard is raised without a value", async () => {
    const deps = makeDeps();
    await applyChooseOne(ctx(debil(), "offGuard"), deps);
    expect(deps.raiseCondition).toHaveBeenCalledWith(target.actor, "off-guard", undefined, { untilEndOfNextTurn: true, debilitation: "offGuard" });
  });
  it("the Speed penalty creates the compendium effect on the target", async () => {
    const deps = makeDeps();
    const r = await applyChooseOne(ctx(debil(), "speed"), deps);
    expect(r.performed).toBe(true);
    expect(deps.createEffect).toHaveBeenCalledWith(target, "Compendium.pf2e.feat-effects.Item.yBTASi3FvnReAwHy", { debilitation: { key: "speed", source: "Actor.a", item: "Wicked Bite" } });
    expect(deps.raiseCondition).not.toHaveBeenCalled();
  });
  it("the same debilitation is never applied twice, and a failed effect creation performs nothing", async () => {
    const dup = makeDeps({ dup: true });
    for (const key of ["speed", "enfeebled", "offGuard"]) expect(await applyChooseOne(ctx(debil(), key), dup)).toEqual({ performed: false });
    expect(dup.raiseCondition).not.toHaveBeenCalled();
    expect(dup.createEffect).not.toHaveBeenCalled();
    expect(await applyChooseOne(ctx(debil(), "speed"), makeDeps({ effectOk: false }))).toEqual({ performed: false });
  });
  it("a condition the target already has at that value (from elsewhere) performs nothing", async () => {
    const deps = makeDeps({ held: { enfeebled: 2, "off-guard": 1 } });
    expect(await applyChooseOne(ctx(debil(), "enfeebled"), deps)).toEqual({ performed: false });
    expect(await applyChooseOne(ctx(debil(), "offGuard"), deps)).toEqual({ performed: false });
    expect(deps.raiseCondition).not.toHaveBeenCalled();
  });
});
