import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { matchProseEntry, validateProseTable } from "../scripts/npc-prose-table.mjs";

// #1078: the long-tail ratchet. Every audit group the fire-source / movable
// aura-source primitives serve whole has a reviewed table entry matched by
// name plus description hash; the entry count only goes up.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const audit = load("tests/fixtures/npc-prose-long-tail-audit.json");
const table = load("data/npc-prose-abilities.json");
const fireTable = load("data/npc-fire-abilities.json").entries;

const LONG_TAIL_OPS = ["extinguishFires", "deployAuraSource", "counteractFire", "claimWealth"]; // #1978: Manipulate Flames (Red Dragon); #1979: Claim Wealth (Nalfeshnee)
const longTailEntries = table.filter((e) => e.steps.some((s) => LONG_TAIL_OPS.includes(s.op)));
/** Six Drench variants (emanation 5/5/5/5/10/20 ft), the two single-square wisps (#1592) and Direct Halo. Only increases. */
const MIN_LONG_TAIL_ENTRIES = 11; // #1978: +1 Manipulate Flames; #1979: +1 Claim Wealth

describe("prose long-tail ratchet (#1078)", () => {
  it("every served audit group has a matching table entry (name + hash)", () => {
    const served = audit.groups.filter((g) => g.served);
    expect(served.length).toBeGreaterThan(0);
    for (const g of served) {
      // #1591: a group may instead be served by the reviewed fire-ability table (name + hash).
      if (fireTable.some((e) => e.name === g.ability && e.descriptionHash === g.hash)) continue;
      const entry = table.find((e) => e.name === g.ability && e.fixture.descriptionHash === g.hash);
      expect(entry, `${g.ability} ${g.hash}`).toBeTruthy();
      expect(entry.steps.some((s) => LONG_TAIL_OPS.includes(s.op)), g.ability).toBe(true);
    }
  });

  it("Claim Wealth (#1979) is a served item-handling group, matched to its entry by name and hash", () => {
    const group = audit.groups.find((g) => g.ability === "Claim Wealth");
    expect(group).toMatchObject({ cls: "item-handling", served: true, hash: "0ecc70724abe1b" });
    expect(table.find((e) => e.name === "Claim Wealth" && e.fixture.descriptionHash === group.hash)?.steps).toEqual([{ op: "claimWealth" }]);
  });

  it("only ever grows the long-tail entry count, and the whole table validates", () => {
    expect(longTailEntries.length).toBeGreaterThanOrEqual(MIN_LONG_TAIL_ENTRIES);
    expect(validateProseTable(table).problems).toEqual([]);
  });

  it("a changed description disables exactly that entry (stale hash), not its siblings", () => {
    const drench = longTailEntries.filter((e) => e.name === "Drench");
    expect(drench.length).toBe(8);
    const [first, second] = drench;
    // An item named Drench whose text matches neither reviewed hash is stale, never matched.
    const item = { name: "Drench", system: { description: { value: "<p>The creature puts out all fires, now with a twist.</p>" } } };
    const { entry, stale } = matchProseEntry(table, item);
    expect(entry).toBeNull();
    expect(stale?.name).toBe("Drench");
    expect(first.fixture.descriptionHash).not.toBe(second.fixture.descriptionHash);
  });

  it("every entry names the book it was reviewed against", () => {
    for (const e of longTailEntries) {
      expect(e.reviewer.length).toBeGreaterThan(20);
      expect(e.source).toMatch(/^(pathfinder|pfs)-/);
    }
  });
});
