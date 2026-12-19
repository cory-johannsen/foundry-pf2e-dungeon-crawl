import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateHpTierTable, hpTierEntryFor, tierFor } from "../scripts/hp-tier-effect.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #2730 Task 3: the reviewed Shadow's Displeasure table (four Unshadowed creatures, pinned by descriptionHash, the three reviewed tiers).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-hp-tier-effects.json");
const schema = load("data/schema/npc-hp-tier-effects.schema.json");
const FIX = load("tests/fixtures/npc-hp-tier-8.7.2.json").items;
const { entries, problems } = validateHpTierTable(raw);
const itemOf = (actor) => { const f = FIX.find((x) => x.actor === actor); return { type: f.type, name: f.name, system: structuredClone(f.system) }; };
const ROWS = [["Unshadowed Anchor Root", "092cc0210f0a07"], ["Unshadowed Haibram", "18346b8c8e79f1"], ["Unshadowed Koride", "161268f8ad0317"], ["Unshadowed Okoro", "15ba8b13027b42"]];
const TIERS = [{ below: 150, clumsy: 1, stupefied: 1 }, { below: 100, clumsy: 2, stupefied: 2 }, { below: 50, clumsy: 2, stupefied: 2, unconscious: true }];

describe("the shipped table", () => {
  it("validates against its schema and the runtime validator; four entries with the three reviewed tiers", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.descriptionHash).sort()).toEqual(ROWS.map((r) => r[1]).sort());
    for (const e of entries) {
      expect(e.name).toBe("Shadow's Displeasure");
      expect(e.tiers).toEqual(TIERS);
      expect(e.key).toMatch(/^hp-tier\|[a-z0-9-]+$/);
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
    }
  });
  it.each(ROWS)("%s: its real item matches exactly its entry (plain and live-shaped actor)", (actor, hash) => {
    const item = itemOf(actor);
    expect(descriptionHash(item.system.description.value)).toBe(hash);
    expect(hpTierEntryFor({ items: [item] }, entries)?.descriptionHash).toBe(hash); // an array
    const live = { items: { [Symbol.iterator]: () => [{ ...item, id: "i1", slug: "shadows-displeasure" }][Symbol.iterator](), get size() { return 1; } } };
    expect(hpTierEntryFor(live, entries)?.descriptionHash).toBe(hash); // a Collection stand-in
    expect(hpTierEntryFor({ itemTypes: { action: [item] } }, entries)?.descriptionHash).toBe(hash);
  });
  it("Unshadowed Mariama's shorter text matches no entry, and neither do a null actor, an empty actor or a changed text", () => {
    expect(hpTierEntryFor({ items: [itemOf("Unshadowed Mariama")] }, entries)).toBeNull();
    expect(hpTierEntryFor(null, entries)).toBeNull();
    expect(hpTierEntryFor({}, entries)).toBeNull();
    const item = itemOf("Unshadowed Okoro");
    const edited = { ...item, system: { ...item.system, description: { value: item.system.description.value.replace("150", "140") } } };
    expect(hpTierEntryFor({ items: [edited] }, entries)).toBeNull();
    expect(hpTierEntryFor({ items: [{ ...item, name: "Displeasure" }] }, entries)).toBeNull();
  });
  it("the validator accepts only the reviewed tiers, a changed hash or a mismatched fixture drops the entry", () => {
    const base = structuredClone(entries[0]);
    const bad = (patch) => validateHpTierTable({ entries: [{ ...base, ...patch }] });
    const t = (i, patch) => TIERS.map((x, k) => (k === i ? { ...x, ...patch } : x));
    for (const patch of [
      { tiers: t(0, { below: 140 }) }, { tiers: t(1, { below: 99 }) }, { tiers: t(2, { below: 51 }) }, { tiers: TIERS.slice(0, 2) }, { tiers: [...TIERS].reverse() },
      { tiers: [...TIERS, { below: 10, clumsy: 3, stupefied: 3 }] }, { tiers: t(0, { clumsy: 2 }) }, { tiers: t(2, { unconscious: false }) }, { tiers: t(1, { unconscious: true }) },
      { descriptionHash: "xyz" }, { fixture: { name: base.name, descriptionHash: "0".repeat(14) } }, { key: "bad key" }, { reviewer: "" }, { extra: 1 },
    ]) {
      const r = bad(patch);
      expect(r.entries, JSON.stringify(patch)).toEqual([]);
      expect(r.problems.length).toBeGreaterThan(0);
    }
    expect(bad({}).problems).toEqual([]);
    expect(validateHpTierTable({ entries: [base, base] }).problems.join()).toMatch(/duplicate/);
    expect(validateHpTierTable(null).entries).toEqual([]);
  });
});

describe("tierFor (the table's thresholds)", () => {
  const e = entries[0];
  it.each([[200, null], [150, null], [149, [1, 1, false]], [100, [1, 1, false]], [99, [2, 2, false]], [50, [2, 2, false]], [49, [2, 2, true]], [1, [2, 2, true]], [0, [2, 2, true]]])("HP %s", (hp, want) => {
    const t = tierFor(e, hp);
    if (want === null) expect(t).toBeNull();
    else expect([t.clumsy, t.stupefied, !!t.unconscious]).toEqual(want);
  });
  it("an unreadable HP is no tier (nothing changes)", () => {
    for (const hp of [undefined, null, NaN, "40"]) expect(tierFor(e, hp)).toBeNull();
  });
});
