import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateWordTable, wordEntryFor, setWordTable, getWordTable, loadWordTable } from "../scripts/word-of-advice.mjs";
import { TIERS, VIZIER, packWordItem, wordItem } from "./helpers/word-of-advice-fixture.mjs";

// #2831: the reviewed Word of Advice table, pinned per item by descriptionHash, against the real pf2e 8.7.2 Vizier dragon items
// (all eight actors through tools/lib/pf2e-data-dir.mjs). The four distinct texts differ only in the extra dice.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = () => load("data/npc-word-of-advice.json");
const schema = load("data/schema/npc-word-of-advice.schema.json");
const { entries, problems } = validateWordTable(raw());
const TEXT = "The dragon is a skilled mentor, and commands its students like a general. An ally within 60 feet of the dragon can Stride once and Strike once, in any order. If it hits, the Strike deals an additional";

describe("the real Vizier dragon items", () => {
  it.each(Object.entries(TIERS).flatMap(([tier, t]) => t.files.map((file, i) => [tier, file, i])))("%s (%s): the item hashes to the pinned value and has the one-action, once-per-round shape", (tier, _file, i) => {
    const item = packWordItem(VIZIER[tier][i]);
    expect(item.name).toBe("Word of Advice");
    expect(descriptionHash(item.system.description.value)).toBe(TIERS[tier].hash);
    expect(item.system.actions.value).toBe(1);
    expect(item.system.frequency).toEqual({ max: 1, per: "round" });
    expect(item.system.traits.value).toEqual(["auditory", "linguistic", "mental", "occult"]);
    expect(item.system.description.value).toContain(`${TEXT} ${TIERS[tier].dice} fire damage.`);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, with the four entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw()), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(4);
    expect(new Set(entries.map((e) => e.key)).size).toBe(4);
  });
  it.each(Object.entries(TIERS))("the %s entry pins its own hash and dice, 60 feet of fire", (tier, t) => {
    const e = entries.find((x) => x.descriptionHash === t.hash);
    expect(e).toMatchObject({ name: "Word of Advice", dice: t.dice, type: "fire", rangeFeet: 60 });
    expect(e.fixture).toEqual({ name: "Word of Advice", cost: 1, descriptionHash: t.hash });
    expect(e.key).toMatch(/^word-of-advice\|[a-z0-9-]+$/);
    expect(typeof e.reviewer).toBe("string");
  });
  it("the dice by tier are exactly 6d6, 4d6, 3d6 and 2d6 (a swap of two hashes is caught)", () => {
    expect(Object.fromEntries(entries.map((e) => [e.descriptionHash, e.dice]))).toEqual({
      "047021b2f66beb": "6d6", "0ceef517c5ff1d": "4d6", "1c97353629c571": "3d6", "0e742f54030472": "2d6",
    });
  });
});

describe("wordEntryFor", () => {
  it.each(Object.entries(TIERS).flatMap(([tier, t]) => t.files.flatMap((_f, i) => [[tier, i, false], [tier, i, true]])))("%s actor %i matches its entry (live shape %s)", (tier, i, live) => {
    const item = wordItem(tier, { live, actor: VIZIER[tier][i] });
    expect(wordEntryFor(item, entries)?.dice).toBe(TIERS[tier].dice);
  });
  it("matches the live compiled shape, where the effect link is written by id", () => {
    const item = wordItem("young", { live: true });
    item.system.description.value = item.system.description.value.replace("@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Word of Advice]", "@UUID[Compendium.pf2e.bestiary-effects.Item.iTjPZQneHwBqlRiq]{Effect: Word of Advice}");
    expect(wordEntryFor(item, entries)?.dice).toBe("2d6");
  });
  it("a changed text or a corrected name matches nothing", () => {
    const changed = wordItem("young");
    changed.system.description.value = changed.system.description.value.replace("60 feet", "120 feet");
    expect(wordEntryFor(changed, entries)).toBeNull();
    const dice = wordItem("young");
    dice.system.description.value = dice.system.description.value.replace("2d6", "3d6");
    expect(wordEntryFor(dice, entries)?.dice).toBe("3d6"); // the adult text is a real, different entry
    const renamed = wordItem("young");
    renamed.name = "Word of Counsel";
    expect(wordEntryFor(renamed, entries)).toBeNull();
  });
  it("is null for no item, an empty table and a table the module has not loaded", () => {
    expect(wordEntryFor(null, entries)).toBeNull();
    expect(wordEntryFor(wordItem("young"), [])).toBeNull();
    setWordTable(null);
    expect(wordEntryFor(wordItem("young"))).toBeNull();
  });
});

describe("validateWordTable", () => {
  const good = () => structuredClone(raw());
  it("drops a bad entry with a problem and keeps the rest", () => {
    const t = good();
    t.entries[0].rangeFeet = 120;
    const out = validateWordTable(t);
    expect(out.entries).toHaveLength(3);
    expect(out.problems.join("\n")).toMatch(/rangeFeet/);
  });
  it("rejects a duplicate key, a duplicate pin, an unknown field, a bad hash, bad dice, a wrong type and a fixture that disagrees", () => {
    for (const mut of [
      (t) => { t.entries[1].key = t.entries[0].key; },
      (t) => { t.entries[1].descriptionHash = t.entries[0].descriptionHash; t.entries[1].fixture.descriptionHash = t.entries[0].descriptionHash; },
      (t) => { t.entries[0].extra = 1; },
      (t) => { t.entries[0].descriptionHash = "xyz"; },
      (t) => { t.entries[0].dice = "6d8"; },
      (t) => { t.entries[0].type = "cold"; },
      (t) => { t.entries[0].fixture.cost = 2; },
      (t) => { t.entries[0].fixture.name = "Other"; },
      (t) => { delete t.entries[0].reviewer; },
    ]) {
      const t = good();
      mut(t);
      expect(validateWordTable(t).problems.length).toBeGreaterThan(0);
    }
  });
  it("is not a table at all", () => {
    expect(validateWordTable(null).entries).toEqual([]);
    expect(validateWordTable({}).problems).toHaveLength(1);
  });
});

describe("loadWordTable", () => {
  beforeEach(() => setWordTable(null));
  afterEach(() => { setWordTable(null); vi.restoreAllMocks(); });
  it("loads the shipped file once and caches it", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw() }));
    expect(await loadWordTable()).toHaveLength(4);
    expect(await loadWordTable()).toHaveLength(4);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(getWordTable()).toHaveLength(4);
  });
  it("never rejects: a failed fetch yields no entries and is not cached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    expect(await loadWordTable()).toEqual([]);
    expect(getWordTable()).toEqual([]);
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw() }));
    expect(await loadWordTable()).toHaveLength(4);
  });
});
