import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateUnsettlingTable, unsettlingEntryFor } from "../scripts/unsettling-movement.mjs";

// #2016: the reviewed Unsettling Movement table, pinned per item by descriptionHash and the item's own Will DC.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-unsettling-movement-slice.json");
const raw = load("data/npc-unsettling-movement.json");
const { entries, problems } = validateUnsettlingTable(raw);
const asItem = (item, desc = item.system.description.value) => ({ type: "action", name: item.name, system: { ...item.system, description: { value: desc } } });

describe("the shipped table", () => {
  it("validates with no problems and holds four entries", () => {
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(4);
  });
  it("conforms to its JSON schema", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/npc-unsettling-movement.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it("each real vermlek item matches exactly one entry with the DC of its own @Check", () => {
    expect(slice.creatures).toHaveLength(5);
    for (const c of slice.creatures) {
      const item = asItem(c.item);
      const matches = entries.filter((e) => e.descriptionHash === descriptionHash(item.system.description.value));
      expect(matches, c.actor).toHaveLength(1);
      expect(unsettlingEntryFor(item, entries)?.dc, c.actor).toBe(Number(/dc:(\d+)/.exec(item.system.description.value)[1]));
    }
  });
  it("a one-word change, or a DC that differs from the entry's, matches none", () => {
    const c = slice.creatures[0];
    expect(unsettlingEntryFor(asItem(c.item, c.item.system.description.value.replace("24 hours", "25 hours")), entries)).toBeNull();
    // the hash matches but the item's own DC disagrees with the entry (a table error is caught)
    const wrongDc = entries.map((e) => ({ ...e, dc: e.dc + 1 }));
    expect(unsettlingEntryFor(asItem(c.item), wrongDc)).toBeNull();
    expect(unsettlingEntryFor({ name: "Other", system: c.item.system }, entries)).toBeNull();
    expect(unsettlingEntryFor(null, entries)).toBeNull();
  });
});

describe("validateUnsettlingTable", () => {
  const good = entries[0];
  it("drops a duplicate or a bad entry with a problem and keeps the good ones", () => {
    const r = validateUnsettlingTable({ version: 1, entries: [good, { ...good, key: "dupe" }, { ...entries[1], dc: 0 }, { ...entries[2], descriptionHash: "xyz" }, entries[3]] });
    expect(r.entries.map((e) => e.key)).toEqual([good.key, entries[3].key]);
    expect(r.problems).toHaveLength(3);
  });
  it("rejects a non-table", () => {
    expect(validateUnsettlingTable(null).entries).toEqual([]);
    expect(validateUnsettlingTable({ entries: "x" }).problems).toHaveLength(1);
  });
});
