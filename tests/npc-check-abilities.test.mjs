import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateCheckTable, checkEntryFor, checkEntriesFor, setCheckTable, legalCheckTargets, targetCap, skipImmune, degreesForTargets,
  outcomesFor, immunityToWrite, toDegree, marksOf, immuneToTraits, describeCheckEntry, LEFT_OUT,
} from "../scripts/npc-check-abilities.mjs";

// #1761 Task 1: the reviewed check-and-debuff table, pinned per item by descriptionHash, against the real pf2e
// 8.7.2 items (tests/fixtures/npc-check-abilities-slice.json), and the pure rules around it.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-check-abilities-slice.json");
const raw = load("data/npc-check-abilities.json");
const schema = load("data/schema/npc-check-abilities.schema.json");

const idOf = (uuid) => uuid.split(".").at(-1);
const effectRules = (uuid) => slice.effects[idOf(uuid)]?.rules ?? null;
const { entries, problems } = validateCheckTable(raw, { effectRules });
const entryNamed = (name) => entries.find((e) => e.name === name);
const textOf = (f) => f.item.system.description.value;
const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });

afterEach(() => setCheckTable(null));

describe("the slice of real pf2e items", () => {
  it("holds a text for every accepted and left-out ability, each hashing to its recorded hash", () => {
    for (const f of slice.entries) expect(descriptionHash(textOf(f)), f.actors.join()).toBe(f.descriptionHash);
    const names = new Set(slice.entries.map((f) => f.name));
    for (const e of entries) expect(names.has(e.name), e.name).toBe(true);
    for (const l of LEFT_OUT) expect(names.has(l.name), l.name).toBe(true);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, granted effects included", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has unique check-vs-dc|<slug> keys, a reviewer and a matching fixture on each", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.key).toMatch(/^check-vs-dc\|[a-z0-9-]+$/);
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("every accepted real text matches exactly its own entry (its cost the item's); a one-word change or another name matches none", () => {
    setCheckTable(entries);
    for (const e of entries) {
      const f = slice.entries.find((x) => x.name === e.name && x.descriptionHash === e.descriptionHash);
      expect(f, e.key).toBeTruthy();
      if (e.side === undefined) expect(checkEntryFor(f.item), e.key).toBe(e);
      else expect(checkEntriesFor(f.item), e.key).toContain(e); // #4549: an item with an ally and a foe row (Witty Repartee) resolves to both rows; checkEntryFor is the first
      expect(e.cost, e.key).toBe(f.item.system.actions.value);
      const changed = textOf(f).replace(/\b(the|check|target|creature|for|against|attempts?|takes?|on)\b/, "XXX");
      expect(changed, e.key).not.toBe(textOf(f));
      expect(checkEntryFor(withText(f, changed)), e.key).toBeNull();
      expect(checkEntryFor({ ...f.item, name: `${f.name}?` }), e.key).toBeNull();
    }
  });
  it("a left-out ability has no entry and its real text matches nothing", () => {
    setCheckTable(entries);
    for (const l of LEFT_OUT) {
      expect(entryNamed(l.name), l.name).toBeUndefined();
      for (const f of slice.entries.filter((x) => x.name === l.name)) expect(checkEntryFor(f.item), l.name).toBeNull();
      expect(l.reason.length, l.name).toBeGreaterThan(40);
    }
  });
  it("an entry's granted effect is the one its text links, and its rules carry what the text says", () => {
    const rules = (name) => entryNamed(name).outcomes.success.concat(entryNamed(name).outcomes.criticalSuccess ?? []).filter((o) => o.kind === "grantEffect").map((o) => effectRules(o.uuid));
    expect(rules("Call to Halt")[0]).toEqual([{ key: "FlatModifier", selector: "speed", type: "status", value: -10 }]);
    expect(rules("Goblin Song")[0][0]).toMatchObject({ selector: ["perception", "will"], value: -1 });
    expect(rules("Pyre's Mercy")[0][0]).toMatchObject({ key: "Weakness", type: "fire", value: 5, predicate: ["self:condition:frightened"] });
    expect(entryNamed("Fiery Rhetoric").onUse.map((o) => effectRules(o.uuid)[0])).toEqual([{ key: "FlatModifier", selector: ["perception", "will"], type: "status", value: -2 }]);
    expect(entryNamed("Unbelievable Connection").outcomes.success.map((o) => o.kind)).toEqual(["condition", "mark"]);
    expect(effectRules(entryNamed("Unbelievable Connection").outcomes.success[1].uuid)[0]).toEqual({ key: "TokenMark", slug: "unbelievable-connection" });
    const oath = effectRules(entryNamed("Remember, You're Under Oath").outcomes.success[0].uuid);
    expect(oath[0]).toMatchObject({ key: "ChoiceSet", flag: "penalty" });
    expect(oath[0].choices.map((c) => c.value)).toEqual([-2, -4]);
  });
});

describe("validateCheckTable", () => {
  const base = () => structuredClone(raw.entries.find((e) => e.name === "Goblin Song"));
  const problemsOf = (e) => validateCheckTable({ entries: [e] }).problems.join("\n");
  it("rejects an outcome kind outside the #987 vocabulary", () => {
    const e = base();
    e.outcomes.success = [{ kind: "wasteActions", n: 1 }];
    expect(problemsOf(e)).toMatch(/kind must be one of condition\/grantEffect/);
  });
  it("rejects a debuff with no roll that has no onUse, or a check that has onUse", () => {
    const noRoll = structuredClone(raw.entries.find((e) => e.name === "Fiery Rhetoric"));
    delete noRoll.onUse;
    expect(problemsOf(noRoll)).toMatch(/needs onUse/);
    const withBoth = base();
    withBoth.onUse = [{ kind: "condition", slug: "frightened" }];
    expect(problemsOf(withBoth)).toMatch(/takes outcomes, not onUse/);
  });
  it("rejects bad fields: an unknown defence, a missing target mode, understand without hear, a bad immunity", () => {
    let e = base(); e.check.dc = "ac";
    expect(problemsOf(e)).toMatch(/dc must be one of/);
    e = base(); e.targets.mode = "all";
    expect(problemsOf(e)).toMatch(/mode must be one of/);
    e = base(); e.targets.hear = false;
    expect(problemsOf(e)).toMatch(/understand needs hear/);
    e = base(); e.immunity = { trigger: "sometimes", seconds: 10 };
    expect(problemsOf(e)).toMatch(/trigger must be one of/);
    e = base(); e.fixture.cost = 7;
    expect(problemsOf(e)).toMatch(/fixture must be/);
  });
  it("a mark outcome's linked effect must carry exactly one TokenMark with its slug (when the effect rules are readable)", () => {
    const e = structuredClone(raw.entries.find((x) => x.name === "Unbelievable Connection"));
    const rulesOf = (rules) => () => rules;
    expect(validateCheckTable({ entries: [e] }, { effectRules: effectRules }).problems).toEqual([]);
    expect(validateCheckTable({ entries: [e] }, { effectRules: rulesOf([]) }).problems.join()).toMatch(/exactly one TokenMark/);
    expect(validateCheckTable({ entries: [e] }, { effectRules: rulesOf([{ key: "TokenMark", slug: "other" }]) }).problems.join()).toMatch(/exactly one TokenMark/);
    expect(validateCheckTable({ entries: [e] }, { effectRules: rulesOf([{ key: "TokenMark", slug: "unbelievable-connection" }, { key: "TokenMark", slug: "unbelievable-connection" }]) }).problems.join()).toMatch(/exactly one TokenMark/);
    e.outcomes.success[1].markSlug = "Bad Slug";
    expect(validateCheckTable({ entries: [e] }).problems.join()).toMatch(/markSlug must be/);
  });
  it("drops a duplicate key and a duplicate name and hash but keeps the rest", () => {
    const a = base();
    const b = { ...structuredClone(a), key: "check-vs-dc|other" };
    const { entries: kept, problems: probs } = validateCheckTable({ entries: [a, structuredClone(a), b] });
    expect(kept).toHaveLength(1);
    expect(probs).toHaveLength(2);
  });
});

describe("degrees for one roll against several DCs", () => {
  it("one total gives each target its own degree, the natural 1 / 20 stepping per target", () => {
    const targets = [{ id: "a", dc: 20 }, { id: "b", dc: 30 }, { id: "c", dc: 12 }];
    expect(degreesForTargets(25, 10, targets)).toEqual([
      { targetId: "a", degree: "success" }, { targetId: "b", degree: "failure" }, { targetId: "c", degree: "criticalSuccess" },
    ]);
    expect(degreesForTargets(25, 20, [{ id: "a", dc: 20 }])).toEqual([{ targetId: "a", degree: "criticalSuccess" }]);
    expect(degreesForTargets(25, 1, [{ id: "a", dc: 20 }])).toEqual([{ targetId: "a", degree: "failure" }]);
    expect(degreesForTargets(25, 10, [])).toEqual([]);
  });
});

describe("outcomes, immunity and the degree shape", () => {
  it("outcomesFor reads the entry's degree; a degree it does not list has none; no-roll entries give onUse", () => {
    const halt = entryNamed("Call to Halt");
    expect(outcomesFor(halt, "criticalSuccess").map((o) => o.slug ?? o.name)).toEqual(["paralyzed", "frightened"]);
    expect(outcomesFor(halt, "failure")).toEqual([]);
    expect(outcomesFor(entryNamed("Fiery Rhetoric"), "success")).toHaveLength(1);
  });
  it("immunityToWrite: always on any degree (Call to Halt 10 min, Remember 24 h), critFailure only on a critical failure (Goblin Song)", () => {
    for (const d of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
      expect(immunityToWrite(entryNamed("Call to Halt"), d)).toEqual({ seconds: 600 });
      expect(immunityToWrite(entryNamed("Remember, You're Under Oath"), d)).toEqual({ seconds: 86400 });
      expect(immunityToWrite(entryNamed("Goblin Song"), d)).toEqual(d === "criticalFailure" ? { seconds: 3600 } : null);
    }
    expect(immunityToWrite(entryNamed("Fiery Rhetoric"), "success")).toBeNull();
  });
  it("toDegree builds the applyNpcAbilityDegree shape: conditions and granted effects, the preset kept", () => {
    const d = toDegree(outcomesFor(entryNamed("Call to Halt"), "criticalSuccess"));
    expect(d.conditions).toEqual([{ slug: "paralyzed", durationSeconds: 60 }, { slug: "frightened", value: 2 }]);
    const uc = outcomesFor(entryNamed("Unbelievable Connection"), "success");
    expect(toDegree(uc)).toEqual({ conditions: [{ slug: "stupefied", value: 1, durationSeconds: 60 }], penalties: [], effects: [] });
    expect(marksOf(uc)).toEqual([{ uuid: "Compendium.pf2e.bestiary-effects.Item.Q4LJQDtEYEYw5Sjo", markSlug: "unbelievable-connection", abilitySlug: "unbelievable-connection" }]);
    const oath = toDegree(outcomesFor(entryNamed("Remember, You're Under Oath"), "criticalSuccess"));
    expect(oath.effects[0]).toMatchObject({ kind: "grantEffect", preset: { flag: "penalty", value: -4 } });
  });
});

describe("which foes an entry affects", () => {
  const foe = (id, over = {}) => ({ id, distanceFeet: 20, hasLineOfSight: true, canHear: true, understands: true, dc: 20, immune: false, immuneToTraits: false, ...over });
  it("an area entry covers every legal foe; one covers each legal foe; two the best two (cap 2)", () => {
    const halt = entryNamed("Call to Halt");
    const foes = [foe("a"), foe("b"), foe("c")];
    expect(legalCheckTargets(halt, foes).map((f) => f.id)).toEqual(["a", "b", "c"]);
    expect(targetCap(halt)).toBe(Infinity);
    expect(targetCap(entryNamed("Goblin Song"))).toBe(2);
    expect(targetCap(entryNamed("Fiery Rhetoric"))).toBe(1);
  });
  it("excludes a foe out of range, without line of sight, that cannot hear, lacks a language, is immune, defeated or has no readable DC", () => {
    const song = entryNamed("Goblin Song");
    const foes = [
      foe("ok"), foe("far", { distanceFeet: 35 }), foe("blind", { hasLineOfSight: false }), foe("deaf", { canHear: false }),
      foe("nolang", { understands: false }), foe("imm", { immune: true }), foe("trait", { immuneToTraits: true }),
      foe("dead", { defeated: true }), foe("nodc", { dc: null }),
    ];
    expect(legalCheckTargets(song, foes).map((f) => f.id)).toEqual(["ok"]);
    // a hearing-only entry needs no shared language; a no-roll entry needs no DC
    expect(legalCheckTargets(entryNamed("Call to Halt"), [foe("nolang", { understands: false })]).map((f) => f.id)).toEqual(["nolang"]);
    expect(legalCheckTargets(entryNamed("Fiery Rhetoric"), [foe("nodc", { dc: null })]).map((f) => f.id)).toEqual(["nodc"]);
    expect(legalCheckTargets(null, foes)).toEqual([]);
  });
  it("skipImmune drops the immune targets, and leaves nothing to roll for when all are immune", () => {
    const halt = entryNamed("Call to Halt");
    const targets = [{ id: "a" }, { id: "b" }];
    expect(skipImmune(halt, targets, (t) => t.id === "a")).toEqual([{ id: "b" }]);
    expect(skipImmune(halt, targets, () => true)).toEqual([]);
  });
  it("a foe immune to the check's traits (mental, emotion, fear, auditory) is excluded", () => {
    expect(immuneToTraits(["mental", "emotion"], [{ type: "emotion" }])).toBe(true);
    expect(immuneToTraits(["fear"], [{ type: "fear-effects" }])).toBe(true);
    expect(immuneToTraits(["auditory"], ["auditory"])).toBe(true);
    expect(immuneToTraits(["mental"], [{ type: "fire" }])).toBe(false);
    expect(immuneToTraits(["concentrate"], [{ type: "mental" }])).toBe(false);
    expect(immuneToTraits(undefined, undefined)).toBe(false);
  });
});

describe("vocabulary wording", () => {
  it("names the foes, the check and each degree's outcome, and the immunity", () => {
    expect(describeCheckEntry(entryNamed("Call to Halt"), ["Orc", "Ogre"])).toBe(
      "Call to Halt: rolls intimidation against Orc, Ogre's will DC (critical success: paralyzed for 1 min and frightened 2; success: Call to Halt (Success) and frightened 1); each target is immune for 10 min");
    expect(describeCheckEntry(entryNamed("Fiery Rhetoric"), ["Orc"])).toBe("Fiery Rhetoric: debuffs Orc (Fiery Rhetoric; no roll)");
    expect(describeCheckEntry(entryNamed("Pyre's Mercy"), ["Orc"])).toMatch(/attempts to Demoralize Orc/);
    expect(describeCheckEntry(entryNamed("Goblin Song"), ["A", "B"])).toMatch(/a target on a critical failure is immune for 1 hour/);
  });
});
