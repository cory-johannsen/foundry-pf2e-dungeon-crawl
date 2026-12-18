import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { vi } from "vitest";
import { actorTraitSet, conditionsForTarget, thenConditionsFor, applyRiderConditions, withThenConditions } from "../scripts/npc-coupled-conditions.mjs";

// #2390: coupled and trait-conditional conditions in the #1613 reviewed save-override table.
const HTML = "<p>The ooze gasps. Creatures within @Template[emanation|distance:20] must attempt a @Check[will|dc:20] save.</p><p><strong>Failure</strong> The creature is Frightened 2.</p>";
const degree = (over = {}) => ({ none: false, conditions: [], penalties: [], immuneSeconds: null, ...over });
const cond = (slug, value = null, durationSeconds = null, extra = {}) => ({ slug, value, durationSeconds, ...extra });
const entryWith = (failure, name = "Gasp") => ({
  key: `save-override|${name}`, name, save: "will", descriptionHash: descriptionHash(HTML),
  reviewer: "test", approvedBy: "https://github.com/x/y/issues/1#issuecomment-1", fixture: { name, descriptionHash: descriptionHash(HTML) },
  descriptor: { degrees: { criticalSuccess: degree({ none: true }), success: degree({ none: true }), failure, criticalFailure: degree() } },
});
const GOOD = entryWith(degree({ conditions: [cond("frightened", 2)] }), "Good");
const load = (...entries) => validateSaveOverridesTable({ version: 1, entries });
const schema = JSON.parse(readFileSync(new URL("../data/schema/npc-save-overrides.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv({ allErrors: true, strict: false }).compile(schema);

describe("validator: while:<slug> durations", () => {
  it("accepts a duration tied to a known condition", () => {
    const r = load(entryWith(degree({ conditions: [cond("slowed", 1, "while:sickened")] })));
    expect(r.problems).toEqual([]);
    expect(r.entries).toHaveLength(1);
  });
  it.each(["while:grumpy", "while:", "whilst:sickened", "untilNextWeek"])("rejects %s and the rest still loads", (bad) => {
    const r = load(entryWith(degree({ conditions: [cond("slowed", 1, bad)] }), "Bad"), GOOD);
    expect(r.entries.map((e) => e.name)).toEqual(["Good"]);
    expect(r.problems.join("\n")).toMatch(/duration/);
  });
  it("accepts the named untilNextTurn duration", () => {
    expect(load(entryWith(degree({ conditions: [cond("off-guard", null, "untilNextTurn")] }))).problems).toEqual([]);
  });
});

describe("validator: requiresTrait / excludesTrait on a condition", () => {
  it("accepts a non-empty trait string", () => {
    const r = load(entryWith(degree({ conditions: [cond("slowed", 1, "while:frightened", { requiresTrait: "animal" }), cond("stunned", 3, null, { excludesTrait: "holy" })] })));
    expect(r.problems).toEqual([]);
  });
  it.each([[{ requiresTrait: "" }], [{ requiresTrait: 3 }], [{ excludesTrait: ["a"] }], [{ requiresTrait: "a", excludesTrait: "b" }], [{ mustHave: "animal" }]])("rejects %j and the rest still loads", (extra) => {
    const r = load(entryWith(degree({ conditions: [cond("slowed", 1, null, extra)] }), "Bad"), GOOD);
    expect(r.entries.map((e) => e.name)).toEqual(["Good"]);
    expect(r.problems.join("\n")).toMatch(/Bad/);
  });
});

describe("validator: a degree's `after` (a rider that applies once a condition ends)", () => {
  const after = (over = {}) => ({ slug: "fascinated", conditions: [cond("sickened", 1)], ...over });
  it("accepts an after tied to a condition the same degree applies for a fixed time", () => {
    const r = load(entryWith(degree({ conditions: [cond("fascinated", null, 60)], after: after() })));
    expect(r.problems).toEqual([]);
  });
  it.each([
    ["an unknown slug", after({ slug: "grumpy" })],
    ["no conditions", after({ conditions: [] })],
    ["a nested after", after({ conditions: [cond("sickened", 1, null, { requiresTrait: "x" })], extra: 1 })],
    ["a timed follow-up", after({ conditions: [cond("sickened", 1, 60)] })],
  ])("rejects %s and the rest still loads", (_n, bad) => {
    const r = load(entryWith(degree({ conditions: [cond("fascinated", null, 60)], after: bad }), "Bad"), GOOD);
    expect(r.entries.map((e) => e.name)).toEqual(["Good"]);
    expect(r.problems.join("\n")).toMatch(/after/);
  });
  it("rejects an after whose governing condition the degree does not apply", () => {
    const r = load(entryWith(degree({ conditions: [cond("sickened", 1)], after: after() }), "Bad"), GOOD);
    expect(r.entries.map((e) => e.name)).toEqual(["Good"]);
    expect(r.problems.join("\n")).toMatch(/after/);
  });
});

describe("the JSON schema agrees with the validator on the additions", () => {
  const wrap = (e) => ({ version: 1, entries: [e] });
  it.each([
    ["a while duration", degree({ conditions: [cond("slowed", 1, "while:sickened")] }), true],
    ["a trait gate", degree({ conditions: [cond("slowed", 1, null, { requiresTrait: "animal" })] }), true],
    ["an after", degree({ conditions: [cond("fascinated", null, 60)], after: { slug: "fascinated", conditions: [cond("sickened", 1)] } }), true],
    ["a bad duration string", degree({ conditions: [cond("slowed", 1, "soon")] }), false],
    ["an empty trait", degree({ conditions: [cond("slowed", 1, null, { requiresTrait: "" })] }), false],
  ])("%s", (_n, d, ok) => {
    const e = entryWith(d);
    expect(ajv(wrap(e))).toBe(ok);
    expect(load(e).entries.length === 1).toBe(ok);
  });
});

describe("the rows that existed before #2390 are unchanged", () => {
  it("every pre-existing override row is identical to the committed snapshot of the table before #2390", () => {
    const now = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8")).entries;
    const before = JSON.parse(readFileSync(new URL("./fixtures/npc-save-overrides-pre-2390.json", import.meta.url), "utf8")).entries;
    expect(before).toHaveLength(6);
    expect(now.slice(0, before.length)).toEqual(before);
    for (const e of before) expect(validateSaveOverridesTable({ version: 1, entries: [e] }).problems).toEqual([]);
  });
});

describe("actorTraitSet: the live shapes", () => {
  it("reads a prepared actor's Set", () => expect(actorTraitSet({ traits: new Set(["animal", "beast"]) })).toEqual(new Set(["animal", "beast"])));
  it("reads source data's Array", () => expect(actorTraitSet({ system: { traits: { value: ["unholy", "fiend"] } } })).toEqual(new Set(["unholy", "fiend"])));
  it("merges the two when both are present", () => expect([...actorTraitSet({ traits: new Set(["a"]), system: { traits: { value: ["b"] } } })].sort()).toEqual(["a", "b"]));
  it.each([[null], [undefined], [{}], [{ traits: "animal" }], [{ system: { traits: { value: "animal" } } }]])("is null when unreadable: %j", (a) => expect(actorTraitSet(a)).toBeNull());
});

describe("conditionsForTarget: the trait gate fails closed", () => {
  const list = [cond("frightened", 2), cond("slowed", 1, "while:frightened", { requiresTrait: "animal" }), cond("stunned", 3, null, { excludesTrait: "holy" })];
  const slugs = (a) => conditionsForTarget(list, a).map((c) => c.slug);
  it("keeps the ungated condition and applies a gate that is met", () => expect(slugs({ traits: new Set(["animal"]) })).toEqual(["frightened", "slowed", "stunned"]));
  it("drops a requiresTrait the target lacks and an excludesTrait it has", () => expect(slugs({ system: { traits: { value: ["holy"] } } })).toEqual(["frightened"]));
  it("with unreadable traits applies only the ungated condition", () => expect(slugs({})).toEqual(["frightened"]));
  it("never mutates the table's list and strips the gate fields", () => {
    const out = conditionsForTarget(list, { traits: new Set(["animal"]) });
    expect(out[1]).toEqual({ slug: "slowed", value: 1, durationSeconds: "while:frightened" });
    expect(list[1].requiresTrait).toBe("animal");
  });
  it("a list with no gates is returned as it is", () => {
    const plain = [cond("frightened", 1)];
    expect(conditionsForTarget(plain, {})).toEqual(plain);
  });
});

describe("thenConditionsFor", () => {
  it("returns the degree's after conditions for the ending slug and nothing for another", () => {
    const d = degree({ conditions: [cond("fascinated", null, 60)], after: { slug: "fascinated", conditions: [cond("sickened", 1)] } });
    expect(thenConditionsFor(d, "fascinated")).toEqual([cond("sickened", 1)]);
    expect(thenConditionsFor(d, "sickened")).toEqual([]);
    expect(thenConditionsFor(degree(), "fascinated")).toEqual([]);
    expect(thenConditionsFor(null, "fascinated")).toEqual([]);
  });
});

describe("applyRiderConditions / withThenConditions", () => {
  it("increases a valued condition by its value and a bare one plainly; one that throws does not stop the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const inc = vi.fn(async (slug) => { if (slug === "bad") throw new Error("boom"); });
    await applyRiderConditions({ increaseCondition: inc }, [cond("bad"), cond("sickened", 2), cond("off-guard")]);
    expect(inc.mock.calls).toEqual([["bad"], ["sickened", { value: 2 }], ["off-guard"]]);
  });
  it("tolerates no actor and no riders", async () => {
    await expect(applyRiderConditions(null, [cond("sickened", 1)])).resolves.toBeUndefined();
    await expect(applyRiderConditions({ increaseCondition: vi.fn() }, undefined)).resolves.toBeUndefined();
  });
  it("adds `then` only when the degree has a rider for that condition", () => {
    const d = degree({ conditions: [cond("fascinated", null, 60)], after: { slug: "fascinated", conditions: [cond("sickened", 1)] } });
    expect(withThenConditions(d, "fascinated")).toEqual({ then: [cond("sickened", 1)] });
    expect(withThenConditions(d, "sickened")).toEqual({});
  });
});
