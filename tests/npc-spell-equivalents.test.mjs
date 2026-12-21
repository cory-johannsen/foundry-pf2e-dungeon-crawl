import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { loadSpellEquivalents, validateSpellEquivalents, spellReviewHash } from "../scripts/npc-spell-outcome.mjs";

// #1105: data/npc-spell-equivalents.json -- the reviewed fallback for Charm and Sleep.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-spell-equivalents.json");
const schema = load("data/schema/npc-spell-equivalents.schema.json");
const { spells } = load("tests/fixtures/spells-charm-sleep-8.7.2.json");
const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(schema);
const entry = (slug) => structuredClone(raw.entries.find((e) => e.slug === slug));

describe("npc-spell-equivalents.json (#1105)", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    expect(validateSchema(raw), JSON.stringify(validateSchema.errors)).toBe(true);
    const { entries, problems } = validateSpellEquivalents(raw);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.slug).sort()).toEqual(["calm", "charm", "dominate", "sleep"]);
    expect(loadSpellEquivalents(raw)).toHaveLength(4);
  });

  it("each textHash is the hash of the real 8.7.2 spell text it was reviewed against", () => {
    for (const slug of ["charm", "sleep"]) expect(entry(slug).textHash).toBe(spellReviewHash(spells[slug]));
  });

  it("encodes the real durations: Charm 1 hour, Sleep 1 minute (failure)", () => {
    expect(entry("charm").failure.durationSeconds).toBe(3600);
    expect(entry("sleep").failure.durationSeconds).toBe(60);
    expect(entry("sleep").failure.wakesOnDamage).toBe(true);
  });

  it("Charm ends only when the charmer uses a hostile action against the target (real text says 'you')", () => {
    expect(entry("charm").failure.effects[0]).toMatchObject({ kind: "hostileActionBlock", endsOn: "hostileActionBySource" });
  });

  const bad = [
    ["a missing textHash", (e) => { delete e.textHash; }],
    ["a malformed textHash", (e) => { e.textHash = "xyz"; }],
    ["an unknown effect kind", (e) => { e.failure.effects = [{ kind: "polymorph" }]; }],
    ["a non-positive duration", (e) => { e.failure.durationSeconds = 0; }],
    ["a bad slug", (e) => { e.slug = "Bad Slug"; }],
    ["no failure block", (e) => { delete e.failure; }],
    ["an understood heightening without a duration", (e) => { e.heightened = [{ fromRank: 4, understood: true, note: "x" }]; }],
  ];
  for (const [label, mutate] of bad) {
    it(`rejects ${label} in both validators, dropping only that entry`, () => {
      const table = structuredClone(raw);
      mutate(table.entries.find((e) => e.slug === "charm"));
      expect(validateSchema(table)).toBe(false);
      const { entries, problems } = validateSpellEquivalents(table);
      expect(problems.length).toBeGreaterThan(0);
      expect(entries.map((e) => e.slug).sort()).toEqual(["calm", "dominate", "sleep"]);
    });
  }

  it("rejects a duplicate slug", () => {
    const table = structuredClone(raw);
    table.entries.push(structuredClone(table.entries[0]));
    expect(validateSpellEquivalents(table).problems.join(" ")).toMatch(/duplicate/);
  });

  it("a non-table input loads as no entries", () => {
    expect(loadSpellEquivalents(null)).toEqual([]);
    expect(validateSpellEquivalents({}).problems.length).toBeGreaterThan(0);
  });
});
