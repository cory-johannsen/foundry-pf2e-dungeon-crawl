import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateSwallowTable, parseSwallowWhole } from "../scripts/npc-swallow.mjs";

// #1421: every Swallow Whole variant in the real pf2e 8.7.2 data is either in the reviewed table or
// recorded with a reason as excluded. A new compendium variant fails this until it is reviewed.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-swallow-whole-slice.json");
const audit = load("tests/fixtures/npc-swallow-whole-audit.json");
const { entries } = validateSwallowTable(load("data/npc-swallow-whole.json"));

describe("Swallow Whole audit", () => {
  it("every slice item has a table entry or a recorded exclusion reason", () => {
    const unreviewed = slice.entries.filter((f) => {
      const hash = descriptionHash(f.item.system.description.value);
      const inTable = entries.some((e) => e.name === f.name && e.descriptionHash === hash);
      const excluded = audit.excluded.some((x) => x.name === f.name && x.descriptionHash === hash && x.reason);
      return !inTable && !excluded;
    });
    expect(unreviewed.map((f) => f.actors.join(", "))).toEqual([]);
  });
  it("no item is both in the table and excluded, and every exclusion matches a slice item", () => {
    for (const x of audit.excluded) {
      expect(entries.some((e) => e.descriptionHash === x.descriptionHash)).toBe(false);
      expect(slice.entries.some((f) => f.descriptionHash === x.descriptionHash)).toBe(true);
      expect(x.reason.length).toBeGreaterThan(3);
    }
  });
  it("the table covers exactly the items the parser reads, and the exclusions the rest", () => {
    for (const f of slice.entries) {
      const parsed = parseSwallowWhole({ name: f.name, system: { description: { value: f.item.system.description.value } } });
      const hash = descriptionHash(f.item.system.description.value);
      expect(entries.some((e) => e.descriptionHash === hash), f.actors.join()).toBe(!!parsed);
    }
  });
  it("fails for a made-up variant with neither", () => {
    const hash = descriptionHash("<p>Large, @Damage[1d6[acid]], Rupture 5 and a new rider</p>");
    expect(entries.some((e) => e.descriptionHash === hash) || audit.excluded.some((x) => x.descriptionHash === hash)).toBe(false);
  });
});
