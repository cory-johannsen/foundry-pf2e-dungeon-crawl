import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateUndyingMythTable, undyingMythEntryFor, undyingMythHeal, getUndyingMythTable, setUndyingMythTable,
} from "../scripts/undying-myth.mjs";

// #1675: the reviewed Undying Myth heal table, pinned per item by descriptionHash, against the real pf2e 8.7.2 items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-undying-myth-slice.json");
const raw = load("data/npc-undying-myth.json");
const schema = load("data/schema/npc-undying-myth.schema.json");
const { entries, problems } = validateUndyingMythTable(raw);

const textOf = (f) => f.item.system.description.value;
const itemOf = (f, desc = textOf(f)) => ({ name: f.name, system: { description: { value: desc } } });
const actorNamed = (f, name) => f.actors.includes(name);
const entryOfCreature = (name) => {
  const f = slice.entries.find((s) => actorNamed(s, name));
  return { f, entry: undyingMythEntryFor(itemOf(f), entries) };
};
const unreviewed = (sliceEntries, table) => sliceEntries.filter((f) => !table.some((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f))));

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds every real Undying Myth action item on a creature (15 items, 12 distinct texts)", () => {
    expect(slice.entries).toHaveLength(12);
    expect(slice.entries.flatMap((f) => f.actors)).toHaveLength(15);
    for (const f of slice.entries) expect(descriptionHash(textOf(f))).toBe(f.descriptionHash);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has undying-myth|<slug> keys, unique, and a reviewer on each", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.key).toMatch(/^undying-myth\|[a-z0-9-]+$/);
      expect(e.reviewer.length).toBeGreaterThan(3);
    }
  });
  it("every real item (all 15) matches exactly one entry; a one-word change matches none", () => {
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actors.join()).toHaveLength(1);
      expect(undyingMythEntryFor(itemOf(f), entries)).toBe(hits[0]);
      expect(undyingMythEntryFor(itemOf(f, textOf(f).replace("remains", "stays")), entries), f.actors.join()).toBeNull();
      expect(undyingMythEntryFor(itemOf(f, textOf(f).replace("Mythic Points", "Mythic Point")), entries)).toBeNull();
    }
  });
  it("has one entry per distinct text and no entry the slice lacks", () => {
    expect(entries).toHaveLength(slice.entries.length);
    for (const e of entries) expect(slice.entries.some((f) => f.name === e.name && f.descriptionHash === e.descriptionHash), e.key).toBe(true);
  });
  it("Xanderghul (no Trigger line), Lythazossa (destroyed / remains active) and the Ancient One (remains conscious) match their own entries", () => {
    const x = entryOfCreature("Runelord Xanderghul");
    expect(x.f.item.system.description.value).not.toMatch(/Trigger/);
    expect(x.entry.key).toBe("undying-myth|runelord-xanderghul");
    expect(x.entry.heal).toEqual({ shape: "halfMax" });
    const l = entryOfCreature("Lythazossa");
    expect(textOf(l.f)).toMatch(/destroyed/);
    expect(l.entry.key).toBe("undying-myth|lythazossa");
    expect(l.entry.heal).toEqual({ shape: "fixed", amount: 140 });
    const a = entryOfCreature("Ancient One");
    expect(textOf(a.f)).toMatch(/remains conscious/);
    expect(a.entry.heal).toEqual({ shape: "halfMax" });
    expect(new Set([x.entry.key, l.entry.key, a.entry.key]).size).toBe(3);
    // The two Ancient One items share one text, hence one entry.
    expect(entryOfCreature("Ancient One (The Ashen Man's Anger)").entry).toBe(a.entry);
  });
  it("each fixed amount equals the item's @Damage[N[healing]]", () => {
    const fixed = entries.filter((e) => e.heal.shape === "fixed");
    expect(fixed.map((e) => [e.key, e.heal.amount]).sort()).toEqual([
      ["undying-myth|areelu-vorlesh", 200],
      ["undying-myth|belimarius", 175],
      ["undying-myth|lythazossa", 140],
      ["undying-myth|risen-runelord-alaznist", 193],
      ["undying-myth|yig", 250],
    ]);
    for (const e of fixed) {
      const f = slice.entries.find((s) => s.descriptionHash === e.descriptionHash);
      expect(Number(/@Damage\[(\d+)\[healing\]\]/.exec(textOf(f))?.[1]), e.key).toBe(e.heal.amount);
    }
  });
  it("every halfMax entry's text says 50% of maximum Hit Points or floor(max/2)", () => {
    for (const e of entries.filter((x) => x.heal.shape === "halfMax")) {
      const f = slice.entries.find((s) => s.descriptionHash === e.descriptionHash);
      expect(textOf(f), e.key).toMatch(/50% of (?:its|his|their) maximum Hit Points|floor\(@actor\.system\.attributes\.hp\.max\/2\)/);
    }
  });
  it("Yig's item is named (Mythic) Undying Myth and has its own entry under that name", () => {
    const y = entryOfCreature("Yig");
    expect(y.f.name).toBe("(Mythic) Undying Myth");
    expect(y.entry.name).toBe("(Mythic) Undying Myth");
  });
  it("the audit: no real item is unreviewed, and an unseen variant is", () => {
    expect(unreviewed(slice.entries, entries)).toEqual([]);
    const made = { name: "Undying Myth", actors: ["Test Lich"], item: { system: { description: { value: "<p><strong>Cost</strong> all Mythic Points</p><hr /><p><strong>Effect</strong> The creature recovers 99% of its maximum Hit Points.</p>" } } } };
    expect(unreviewed([...slice.entries, made], entries)).toEqual([made]);
  });
  it("the set/get table seam", () => {
    setUndyingMythTable(entries);
    expect(getUndyingMythTable()).toBe(entries);
    setUndyingMythTable(null);
    expect(getUndyingMythTable()).toEqual([]);
  });
});

describe("undyingMythHeal", () => {
  const actor = (max) => ({ system: { attributes: { hp: { max } } } });
  it("fixed returns the amount whatever the maximum", () => {
    expect(undyingMythHeal({ heal: { shape: "fixed", amount: 200 } }, actor(500))).toBe(200);
    expect(undyingMythHeal({ heal: { shape: "fixed", amount: 200 } }, actor(undefined))).toBe(200);
  });
  it("halfMax floors half the maximum, odd included", () => {
    expect(undyingMythHeal({ heal: { shape: "halfMax" } }, actor(400))).toBe(200);
    expect(undyingMythHeal({ heal: { shape: "halfMax" } }, actor(401))).toBe(200);
    expect(undyingMythHeal({ heal: { shape: "halfMax" } }, actor(3))).toBe(1);
  });
  it("halfMax is null without a positive maximum", () => {
    for (const max of [undefined, null, 0, -4, "x", NaN]) expect(undyingMythHeal({ heal: { shape: "halfMax" } }, actor(max))).toBeNull();
    expect(undyingMythHeal({ heal: { shape: "halfMax" } }, {})).toBeNull();
    expect(undyingMythHeal({ heal: { shape: "halfMax" } }, actor(1))).toBeNull();
  });
  it("is null for a missing entry or an unknown shape", () => {
    expect(undyingMythHeal(null, actor(100))).toBeNull();
    expect(undyingMythHeal({ heal: { shape: "third" } }, actor(100))).toBeNull();
  });
});

describe("validateUndyingMythTable", () => {
  const good = { key: "undying-myth|test", name: "Undying Myth", descriptionHash: "0123456789abcd", heal: { shape: "halfMax" }, reviewer: "tester" };
  const run = (...es) => validateUndyingMythTable({ version: 1, entries: es });
  it("accepts a good entry of each shape", () => {
    const r = run(good, { ...good, key: "undying-myth|b", descriptionHash: "1".repeat(14), heal: { shape: "fixed", amount: 7 } });
    expect(r.entries).toHaveLength(2);
    expect(r.problems).toEqual([]);
  });
  it("rejects an unknown shape, a missing or malformed hash, a bad fixed amount, a bad key and a missing reviewer", () => {
    for (const bad of [
      { ...good, heal: { shape: "third" } },
      { ...good, descriptionHash: undefined },
      { ...good, descriptionHash: "xyz" },
      { ...good, heal: { shape: "fixed" } },
      { ...good, heal: { shape: "fixed", amount: 0 } },
      { ...good, heal: { shape: "fixed", amount: 1.5 } },
      { ...good, heal: { shape: "halfMax", amount: 5 } },
      { ...good, key: "test" },
      { ...good, reviewer: "" },
      { ...good, name: "" },
    ]) {
      const r = run(bad);
      expect(r.entries, JSON.stringify(bad)).toHaveLength(0);
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
  it("drops a duplicate key and a duplicate name and hash, keeping the rest", () => {
    const r = run(good, good, { ...good, key: "undying-myth|other" }, { ...good, key: "undying-myth|c", descriptionHash: "2".repeat(14) });
    expect(r.entries).toHaveLength(2);
    expect(r.problems).toHaveLength(2);
  });
  it("reports a non-table", () => {
    expect(validateUndyingMythTable(null).problems).toHaveLength(1);
    expect(validateUndyingMythTable({}).entries).toEqual([]);
  });
});
