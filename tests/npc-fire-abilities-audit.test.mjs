import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateFireTable, fireEntryFor } from "../scripts/npc-fire-abilities.mjs";

// #1591: every reviewed fire-table entry has a real pf2e item behind it, and the shipped table obeys its JSON schema.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
const shipped = load("data/npc-fire-abilities.json");
const { entries } = validateFireTable(shipped);

describe("fire abilities audit", () => {
  it("every slice item named in the table matches exactly one entry", () => {
    for (const f of slice) {
      const matches = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(f.item.system.description.value));
      const named = entries.some((e) => e.name === f.name);
      expect(matches.length, f.name).toBe(named ? 1 : 0);
      if (named) expect(fireEntryFor(f.item, entries), f.name).toBe(matches[0]);
    }
  });
  it("the table has no entry without a slice item", () => {
    for (const e of entries) expect(slice.some((f) => f.name === e.name && descriptionHash(f.item.system.description.value) === e.descriptionHash), e.name).toBe(true);
  });
  it("the shipped table obeys its JSON schema", () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(load("data/schema/npc-fire-abilities.schema.json"));
    expect(validate(shipped), JSON.stringify(validate.errors)).toBe(true);
  });
  it("the schema rejects an entry with an unknown family", () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(load("data/schema/npc-fire-abilities.schema.json"));
    const bad = structuredClone(shipped);
    bad.entries[0].family = "mystery";
    expect(validate(bad)).toBe(false);
  });
});
