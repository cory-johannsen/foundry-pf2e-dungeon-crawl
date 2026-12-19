import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { renderPlain } from "../scripts/npc-self-parse.mjs";
import { validateSaveOverridesTable, saveOverrideFor, getSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { findNpcAbilityOverride, NPC_ABILITY_OVERRIDES } from "../scripts/npc-ability-overrides.mjs";

// #1613: the reviewed JSON table of NPC save-ability outcomes, pinned to each item's text by descriptionHash.
const HTML = "<p>The ooze gasps. Creatures within @Template[emanation|distance:20] must attempt a @Check[will|dc:20] save.</p><p><strong>Failure</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened} 2.</p>";
const itemOf = (html = HTML, name = "Gasp") => ({ type: "action", name, system: { description: { value: html }, actionType: { value: "action" } } });
const degree = (over = {}) => ({ none: false, conditions: [], penalties: [], immuneSeconds: null, ...over });
const descriptor = () => ({
  degrees: {
    criticalSuccess: degree({ none: true }),
    success: degree({ none: true }),
    failure: degree({ conditions: [{ slug: "frightened", value: 2, durationSeconds: null }] }),
    criticalFailure: degree({ conditions: [{ slug: "frightened", value: 3, durationSeconds: null }] }),
  },
});
const entry = (over = {}) => ({
  key: "save-override|gasp", name: "Gasp", save: "will", descriptionHash: descriptionHash(HTML), descriptor: descriptor(),
  reviewer: "test", approvedBy: "https://github.com/x/y/issues/1#issuecomment-1", fixture: { name: "Gasp", descriptionHash: descriptionHash(HTML) },
  ...over,
});
const raw = (...entries) => ({ version: 1, entries });

describe("validateSaveOverridesTable (#1613)", () => {
  it("an empty table is valid", () => {
    expect(validateSaveOverridesTable(raw())).toEqual({ entries: [], problems: [] });
  });
  it("accepts a well-formed entry", () => {
    const r = validateSaveOverridesTable(raw(entry()));
    expect(r.problems).toEqual([]);
    expect(r.entries).toHaveLength(1);
  });
  it.each([
    ["an entry without approvedBy", { approvedBy: undefined }, /approvedBy/],
    ["a non-hex hash", { descriptionHash: "nope" }, /descriptionHash/],
    ["a fixture that disagrees with the entry", { fixture: { name: "Gasp", descriptionHash: "00000000000000" } }, /fixture/],
    ["an unknown save", { save: "luck" }, /save/],
    ["an unknown degree key", { descriptor: { degrees: { ...descriptor().degrees, partial: degree() } } }, /degree/],
    ["a missing degree", { descriptor: { degrees: { success: degree() } } }, /degree/],
    ["an unknown condition slug", { descriptor: { degrees: { ...descriptor().degrees, failure: degree({ conditions: [{ slug: "grumpy", value: 1, durationSeconds: null }] }) } } }, /condition/],
    ["a rolled duration in another unit (only rounds are supported, #2448)", { descriptor: { degrees: { ...descriptor().degrees, failure: degree({ conditions: [{ slug: "confused", value: null, durationSeconds: { dice: "1d4", unit: "minutes" } }] }) } } }, /duration/],
    ["an unknown descriptor field", { descriptor: { ...descriptor(), sneaky: true } }, /sneaky/],
    ["an unknown target filter field", { descriptor: { ...descriptor(), targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: false, requiresMagic: true } } }, /targetFilter/],
  ])("drops %s with a problem while the rest load", (_n, over, re) => {
    const r = validateSaveOverridesTable(raw(entry(over), entry({ key: "save-override|other", name: "Other", fixture: { name: "Other", descriptionHash: descriptionHash(HTML) } })));
    expect(r.entries.map((e) => e.name)).toEqual(["Other"]);
    expect(r.problems.join("\n")).toMatch(re);
  });
  it("drops a duplicate name, save and hash", () => {
    const r = validateSaveOverridesTable(raw(entry(), entry({ key: "save-override|dup" })));
    expect(r.entries).toHaveLength(1);
    expect(r.problems.join("\n")).toMatch(/duplicate/);
  });
  it("a bad table shape is a problem, not a throw", () => {
    expect(validateSaveOverridesTable(null).problems).toHaveLength(1);
    expect(validateSaveOverridesTable({ entries: "x" }).problems).toHaveLength(1);
  });
  it("the shipped table and its schema both parse and validate", () => {
    const shipped = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
    expect(validateSaveOverridesTable(shipped).problems).toEqual([]);
    const schema = JSON.parse(readFileSync(new URL("../data/schema/npc-save-overrides.schema.json", import.meta.url), "utf8"));
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(shipped), JSON.stringify(validate.errors)).toBe(true);
  });
  it("the JSON schema agrees with the validator on a good and a bad entry", () => {
    const schema = JSON.parse(readFileSync(new URL("../data/schema/npc-save-overrides.schema.json", import.meta.url), "utf8"));
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw(entry()))).toBe(true);
    expect(validate(raw(entry({ approvedBy: undefined })))).toBe(false);
    expect(validate(raw(entry({ descriptionHash: "nope" })))).toBe(false);
    expect(validate(raw(entry({ descriptor: { ...descriptor(), sneaky: 1 } })))).toBe(false);
  });
});

describe("a degree's effectItem (#2449)", () => {
  const UUID = "Compendium.pf2e.bestiary-effects.Item.8ecPVgMeWDxc4jI4";
  const withCrit = (over) => ({ descriptor: { degrees: { ...descriptor().degrees, criticalFailure: degree({ conditions: [{ slug: "frightened", value: 2, durationSeconds: null }], ...over }) } } });
  const schema = () => new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(readFileSync(new URL("../data/schema/npc-save-overrides.schema.json", import.meta.url), "utf8")));
  it("a pack effect UUID on a degree with a condition passes both the validator and the schema", () => {
    const e = entry(withCrit({ effectItem: UUID }));
    expect(validateSaveOverridesTable(raw(e)).problems).toEqual([]);
    expect(schema()(raw(e))).toBe(true);
  });
  it.each([
    ["a malformed UUID", { effectItem: "Compendium.pf2e.bestiary-effects.Item.short" }],
    ["a name-form UUID", { effectItem: "Compendium.pf2e.bestiary-effects.Item.Effect: Funereal Dirge" }],
    ["a non-string", { effectItem: 5 }],
    ["an effectItem with none: true", { effectItem: UUID, none: true, conditions: [] }],
    ["an effectItem with no condition to link to", { effectItem: UUID, conditions: [] }],
  ])("%s is dropped with a problem naming the degree", (_n, over) => {
    const r = validateSaveOverridesTable(raw(entry(withCrit(over))));
    expect(r.entries).toEqual([]);
    expect(r.problems.join("|")).toMatch(/criticalFailure/);
  });
  it("the schema rejects a malformed UUID and an unknown degree field", () => {
    expect(schema()(raw(entry(withCrit({ effectItem: "nope" }))))).toBe(false);
    expect(schema()(raw(entry(withCrit({ surprise: 1 }))))).toBe(false);
  });
});

describe("saveOverrideFor (#1613)", () => {
  const table = [entry()];
  const plain = renderPlain(HTML);
  it("returns a clone of the descriptor for a matching name, save and text hash", () => {
    const d = saveOverrideFor(itemOf(), plain, "will", table);
    expect(d.degrees.failure.conditions[0]).toEqual({ slug: "frightened", value: 2, durationSeconds: null });
    d.degrees.failure.conditions[0].value = 9;
    expect(table[0].descriptor.degrees.failure.conditions[0].value).toBe(2);
    expect(saveOverrideFor(itemOf(), plain, "will", table).degrees.failure.conditions[0].value).toBe(2);
  });
  it("matches the same HTML on a live-shaped item (an Item-like object with extra fields)", () => {
    const live = { ...itemOf(), id: "abc", uuid: "Actor.x.Item.abc", img: "i.svg", flags: {}, parent: { name: "Ooze" } };
    expect(saveOverrideFor(live, plain, "will", table)).not.toBeNull();
  });
  it("one changed character disables it", () => {
    const drifted = HTML.replace("gasps", "gasp5");
    expect(saveOverrideFor(itemOf(drifted), renderPlain(drifted), "will", table)).toBeNull();
    const reworded = HTML.replace("Frightened} 2", "Frightened} 3");
    expect(saveOverrideFor(itemOf(reworded), renderPlain(reworded), "will", table)).toBeNull();
  });
  it("a different save or name returns null", () => {
    expect(saveOverrideFor(itemOf(), plain, "fortitude", table)).toBeNull();
    expect(saveOverrideFor(itemOf(HTML, "Other"), plain, "will", table)).toBeNull();
  });
  it("an empty or missing table, or an item with no name, returns null", () => {
    expect(saveOverrideFor(itemOf(), plain, "will", [])).toBeNull();
    expect(saveOverrideFor(itemOf(), plain, "will", null)).toBeNull();
    expect(saveOverrideFor({ system: itemOf().system }, plain, "will", table)).toBeNull();
  });
});

describe("findNpcAbilityOverride consults the JSON table (#1613)", () => {
  afterEach(() => setSaveOverridesTable([]));
  it("the shipped table starts unloaded and empty", () => {
    expect(getSaveOverridesTable()).toEqual([]);
  });
  it("the JSON entry applies when the in-file table misses", () => {
    setSaveOverridesTable([entry()]);
    const d = findNpcAbilityOverride(itemOf(), renderPlain(HTML), "will");
    expect(d.degrees.failure.conditions[0].slug).toBe("frightened");
  });
  it("the in-file table wins when both match the same name and save", () => {
    const inFile = NPC_ABILITY_OVERRIDES[0];
    setSaveOverridesTable([entry({ name: inFile.name, save: inFile.save, key: "save-override|dup" })]);
    const item = itemOf(HTML, inFile.name);
    const plain = inFile.verifiedText.join(" ");
    expect(findNpcAbilityOverride(item, plain, inFile.save)).toEqual(inFile.descriptor);
  });
  it("without a table loaded, an unknown ability is still null", () => {
    expect(findNpcAbilityOverride(itemOf(), renderPlain(HTML), "will")).toBeNull();
  });
});
