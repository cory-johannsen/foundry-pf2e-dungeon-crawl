import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { validateProseTable } from "../scripts/npc-prose-table.mjs";

// #984: prose-ability inventory with a ratchet (#935's pattern). The fixture
// is every active, prose-only NPC action in the five source books (Bestiary
// 1-3, Monster Core 1-2) that no other NPC ability parser recognizes,
// grouped by name and description hash (tools/audit-prose-abilities.mjs;
// category and expressibility are heuristic text matches plus a few hand
// overrides). Only the three entries shipped with #984 are in
// data/npc-prose-abilities.json; every other "expressible" row is a
// *proposal* awaiting the owner's approval and must not be added to the table
// without it. The table may only grow, and each shipped entry's fixture hash
// must still equal the audit row's.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = load("tests/fixtures/npc-prose-audit.json");
const table = load("data/npc-prose-abilities.json");

const CATEGORIES = new Set(["zone", "concealment", "selfState", "transformation", "senses", "other"]);
// #984: 3 -> #1077: 12 transformation and prose entries -> #1078: +6 Drench, +1 Direct Halo.
const MIN_TABLE_ENTRIES = 19;

// #1773: the eight Focus Gaze / Focused Gaze rows served by the sibling-save entries left the inventory (215 -> 207, 235 -> 227, 160 -> 159 names).
// #1385: the carry table models Haul Away, Predatory Grab and both Slithers, so those four rows left it (207 -> 203, 227 -> 223, 159 -> 156 names).
// #1906: the swim entries (Aquatic Drag, x2 creatures) join the carry table's modeled rows (203 -> 201, 223 -> 221, 156 -> 155 names).
// #1784: the two Consume Death rows (Vrolikai, Nabasu) are served by the aura-linked table (201 -> 199, 221 -> 219, 155 -> 154 names).
// #1795: the Anguished Flame's Focus Gaze joins the aura-linked table (190 -> 189, 209 -> 208, 146 -> 145 names).
// #2011: the bond table models Fly Free (Tattoo Guardian), so its row left the inventory (189 -> 188, 208 -> 207, 145 -> 144 names).
// #2081 (2026-12-11): fixtures regenerated on pf2e 8.7.2 after the later modeling tickets and the Rider's Bond screen retirement (199 -> 190, 219 -> 209, 154 -> 146 names).
describe("prose-ability inventory (#984)", () => {
  it("covers the whole measured population", () => {
    expect(entries).toHaveLength(188);
    expect(entries.reduce((n, e) => n + e.creatureCount, 0)).toBe(207);
    expect(new Set(entries.map((e) => e.ability)).size).toBe(144);
  });

  it("every row has a known category, and every non-expressible row names the missing capability", () => {
    for (const e of entries) {
      expect(CATEGORIES.has(e.category), e.ability).toBe(true);
      expect(["yes", "no"]).toContain(e.expressible);
      if (e.expressible === "no") expect(typeof e.missingPrimitive, e.ability).toBe("string");
    }
  });

  it("is sorted by creature count, highest first (the first-batch ordering)", () => {
    const counts = entries.map((e) => e.creatureCount);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });

  it("the rows marked shipped are exactly the table's entries, with matching hashes", () => {
    const shipped = entries.filter((e) => e.shipped);
    // #1077's transformation entries come from a wider scan (tests/npc-transformation-coverage.test.mjs).
    // #1078's entries are covered by tests/npc-prose-long-tail-coverage.test.mjs.
    // #1774: an entry from outside the five audited books (the Baolen's Ink Cloud) has no audit row.
    const AUDITED = new Set(["pathfinder-bestiary", "pathfinder-bestiary-2", "pathfinder-bestiary-3", "pathfinder-monster-core", "pathfinder-monster-core-2"]);
    const own = table.filter((e) => AUDITED.has(e.source) && !e.steps.some((s) => ["assumeForm", "leaveForm", "grantLinkedEffect", "extinguishFires", "deployAuraSource", "counteractFire", "claimWealth", "lightOfAvarice"].includes(s.op)));
    expect(shipped.map((e) => e.ability).sort()).toEqual(own.map((e) => e.name).sort());
    for (const row of shipped) {
      // #1774: Ink Cloud has one entry per distinct text, so match by hash too.
      const entry = table.find((t) => t.name === row.ability && t.fixture.descriptionHash === row.descriptionHash);
      expect(entry, row.ability).toBeDefined();
      expect(entry.fixture.descriptionHash, row.ability).toBe(row.descriptionHash);
      expect(entry.fixture.cost, row.ability).toBe(row.cost);
      expect(row.expressible).toBe("yes");
    }
  });

  it("the proposed first batch (expressible, not yet shipped) is recorded for the owner and not in the table", () => {
    const proposed = entries.filter((e) => e.expressible === "yes" && !e.shipped).map((e) => e.ability).sort();
    expect(proposed).toEqual(["Ground Manipulation", "Vanish into the Wilds"]) // #1762: Conductive Downpour shipped;
    for (const name of proposed) expect(table.some((t) => t.name === name), name).toBe(false);
  });
});

describe("prose table ratchet (#984)", () => {
  it("only ever grows the entry count, and every entry validates", () => {
    const { entries: valid, problems } = validateProseTable(table);
    expect(problems).toEqual([]);
    expect(valid.length).toBeGreaterThanOrEqual(MIN_TABLE_ENTRIES);
  });
});
