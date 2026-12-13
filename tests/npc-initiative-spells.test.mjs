import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateInitiativeSpellTable,
  setInitiativeSpellTable,
  getInitiativeSpellTable,
  initiativeSpellFor,
  initiativeSpellItemFor,
  initiativeSpellRank,
} from "../scripts/npc-initiative-spells.mjs";

// #1903 Task 3: the four hash-pinned Diplomatic Solution entries, checked against
// the REAL pf2e 8.7.2 item text of all eight Whisper Dragon family stat blocks
// (tests/fixtures/npc-diplomatic-solution-slice.json, read verbatim from the pack).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-initiative-spells.json");
const schema = load("data/schema/npc-initiative-spells.schema.json");
const { entries: slice } = load("tests/fixtures/npc-diplomatic-solution-slice.json");
const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(schema);
const { entries: table } = validateInitiativeSpellTable(raw);

/** The live item shape: a Document-like with `name`, `type`, `system` (not the pack's `_id`-keyed JSON). */
const liveItem = (e) => ({ id: e.item._id, name: e.item.name, type: e.item.type, system: structuredClone(e.item.system) });
/** pf2e's EmbeddedCollection: a Map whose iterator yields the values. */
class Collection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
}
const actorWith = (...items) => ({ id: "dragonA", items: new Collection(items.map((i) => [i.id, i])) });

describe("data/npc-initiative-spells.json", () => {
  it("validates against its JSON schema and the runtime validator, four rows", () => {
    expect(validateSchema(raw), JSON.stringify(validateSchema.errors)).toBe(true);
    const { entries, problems } = validateInitiativeSpellTable(raw);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(4);
    expect(entries.map((r) => r.dc).sort((a, b) => a - b)).toEqual([23, 28, 35, 42]);
    for (const r of entries) {
      expect(r).toMatchObject({ name: "Diplomatic Solution", spell: "calm", rangeFeet: 60, rankRule: "halfLevelUp" });
      expect(r.key).toMatch(/^initiative-spell\|[a-z0-9-]+$/);
      expect(r.fixture).toEqual({ name: r.name, descriptionHash: r.descriptionHash });
    }
  });

  it("each row's hash and DC are the real text's: every one of the eight real items maps to exactly one row, with its own DC", () => {
    expect(slice).toHaveLength(8);
    for (const e of slice) {
      const rows = table.filter((r) => r.descriptionHash === descriptionHash(e.item.system.description.value));
      expect(rows, e.actor).toHaveLength(1);
      expect(rows[0].dc, e.actor).toBe(Number(/dc:(\d+)/.exec(e.item.system.description.value)[1]));
    }
  });
});

describe("initiativeSpellFor (real items)", () => {
  it("returns each row for its own real item (the live item shape), all eight", () => {
    for (const e of slice) {
      const row = initiativeSpellFor(liveItem(e), table);
      expect(row, e.actor).toBeTruthy();
      expect(row.dc, e.actor).toBe(Number(/dc:(\d+)/.exec(e.item.system.description.value)[1]));
    }
  });
  it("also reads the pack-JSON shape (the compendium form of the same item)", () => {
    for (const e of slice) expect(initiativeSpellFor(e.item, table)?.name, e.actor).toBe("Diplomatic Solution");
  });
  it("a drifted text matches nothing (the entry is disabled)", () => {
    const e = liveItem(slice[0]);
    e.system.description.value = e.system.description.value.replace("60 feet", "30 feet");
    expect(initiativeSpellFor(e, table)).toBeNull();
    const dc = liveItem(slice[0]);
    dc.system.description.value = dc.system.description.value.replace("dc:23", "dc:13");
    expect(initiativeSpellFor(dc, table)).toBeNull();
  });
  it("another item with the same text but a different name matches nothing", () => {
    const e = liveItem(slice[0]);
    e.name = "Peaceful Words";
    expect(initiativeSpellFor(e, table)).toBeNull();
  });
  it("garbage in is null, never a throw", () => {
    expect(initiativeSpellFor(null, table)).toBeNull();
    expect(initiativeSpellFor({}, table)).toBeNull();
    expect(initiativeSpellFor(liveItem(slice[0]), [])).toBeNull();
  });
  it("uses the loaded table by default and honours the test seam", () => {
    setInitiativeSpellTable(null);
    expect(getInitiativeSpellTable()).toEqual([]);
    expect(initiativeSpellFor(liveItem(slice[0]))).toBeNull();
    setInitiativeSpellTable(table);
    expect(initiativeSpellFor(liveItem(slice[0]))).toBeTruthy();
    setInitiativeSpellTable(null);
  });
});

describe("initiativeSpellItemFor (a live actor's embedded items)", () => {
  beforeEach(() => setInitiativeSpellTable(table));
  it("finds the item among a Collection of items", () => {
    const real = liveItem(slice[0]);
    const other = { id: "x", name: "Jaws", type: "melee", system: { description: { value: "" } } };
    const found = initiativeSpellItemFor(actorWith(other, real));
    expect(found?.item).toBe(real);
    expect(found?.row.dc).toBe(23);
  });
  it("finds nothing on an actor without it, or with a drifted copy", () => {
    expect(initiativeSpellItemFor(actorWith())).toBeNull();
    const drifted = liveItem(slice[0]);
    drifted.system.description.value += "<p>Changed.</p>";
    expect(initiativeSpellItemFor(actorWith(drifted))).toBeNull();
    expect(initiativeSpellItemFor(null)).toBeNull();
    expect(initiativeSpellItemFor({ items: [] })).toBeNull();
  });
  it("accepts a plain array of items too", () => {
    expect(initiativeSpellItemFor({ items: [liveItem(slice[0])] })?.row.dc).toBe(23);
  });
});

describe("initiativeSpellRank: half the dragon's level, rounded up", () => {
  it("the real levels 7, 11, 16 and 20 give 4, 6, 8 and 10", () => {
    const byLevel = Object.fromEntries(slice.map((e) => [e.level, initiativeSpellRank(table[0], e.level)]));
    expect(byLevel).toEqual({ 7: 4, 11: 6, 16: 8, 20: 10 });
  });
  it("an unreadable level is null (no cast), a level-1 creature is rank 1", () => {
    expect(initiativeSpellRank(table[0], undefined)).toBeNull();
    expect(initiativeSpellRank(table[0], "x")).toBeNull();
    expect(initiativeSpellRank(table[0], 0)).toBeNull();
    expect(initiativeSpellRank(table[0], 1)).toBe(1);
  });
});

describe("validateInitiativeSpellTable rejects", () => {
  const cases = [
    ["a malformed hash", (r) => { r.descriptionHash = "xyz"; r.fixture.descriptionHash = "xyz"; }],
    ["a non-positive dc", (r) => { r.dc = 0; }],
    ["a fractional dc", (r) => { r.dc = 23.5; }],
    ["a zero range", (r) => { r.rangeFeet = 0; }],
    ["an unknown rank rule", (r) => { r.rankRule = "double"; }],
    ["an unknown spell", (r) => { r.spell = "fireball"; }],
    ["a fixture that disagrees with the row (the runtime validator only: a schema cannot compare two fields)", (r) => { r.fixture.descriptionHash = "00000000000000"; }, false],
    ["a missing reviewer", (r) => { delete r.reviewer; }],
    ["a bad key", (r) => { r.key = "Bad Key"; }],
    ["an unknown field", (r) => { r.extra = 1; }],
  ];
  for (const [label, mutate, inSchema = true] of cases) {
    it(`${label}, dropping only that row`, () => {
      const t = structuredClone(raw);
      mutate(t.entries[0]);
      if (inSchema) expect(validateSchema(t)).toBe(false);
      const { entries, problems } = validateInitiativeSpellTable(t);
      expect(problems.length).toBeGreaterThan(0);
      expect(entries).toHaveLength(3);
    });
  }
  it("a duplicate key or a duplicate name and hash, and a non-table", () => {
    const t = structuredClone(raw);
    t.entries.push(structuredClone(t.entries[0]));
    expect(validateInitiativeSpellTable(t).problems.join(" ")).toMatch(/duplicate/);
    expect(validateInitiativeSpellTable(null).entries).toEqual([]);
    expect(validateInitiativeSpellTable({}).problems.length).toBeGreaterThan(0);
  });
});
