import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateGlideTable, glideEntryFor, glideElevation, planGlide, setGlideTable, getGlideTable, glideBlocked, glideOffer,
} from "../scripts/npc-glide.mjs";

// #2316: the reviewed Glide / Flying Leap table, pinned per item by descriptionHash, against the real pf2e 8.7.2
// items (tests/fixtures/npc-glide-slice.json: the Desmohund's two abilities and the Wereant Disciple's Flying Leap).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-glide-slice.json");
const raw = load("data/npc-glide-abilities.json");
const schema = load("data/schema/npc-glide-abilities.schema.json");
const { entries, problems } = validateGlideTable(raw);

/** The pack shape of an item (no slug, plain system data), and the live shape (a prepared item: slug set, id, a getter-style cost). */
const packItem = (pack, over = {}) => ({ ...structuredClone(pack), ...over });
const liveItem = (pack, over = {}) => ({ ...structuredClone(pack), id: "itemX", slug: pack.name.toLowerCase().replace(/ /g, "-"), uuid: "Actor.a.Item.itemX", ...over });
const { flyingLeap: LEAP, glide: GLIDE } = slice.desmohund;
const WEREANT = slice.wereantDisciple.flyingLeap;

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds the three items and each text hashes to the pinned value", () => {
    expect(descriptionHash(LEAP.system.description.value)).toBe("0e3d82b123f24a");
    expect(descriptionHash(GLIDE.system.description.value)).toBe("196c8f5db5a065");
    expect(descriptionHash(WEREANT.system.description.value)).toBe("1af2132d3efdf2");
    expect([LEAP.system.actions.value, GLIDE.system.actions.value]).toEqual([2, 1]);
    expect(GLIDE.system.traits.value).toContain("move");
    expect(slice.desmohund.speed).toMatchObject({ value: 30, details: "Glide" });
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, with the two entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.key).sort()).toEqual(["glide|196c8f", "glide|flying-leap-desmohund-0e3d82"]);
    for (const e of entries) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it("Glide: 1 action, 30 ft forward, 5 ft down, 20 ft off a fall", () => {
    expect(glideEntryFor(packItem(GLIDE), entries)).toMatchObject({ ability: "glide", cost: 1, glideFeet: 30, descendFeet: 5, fallReductionFeet: 20 });
  });
  it("Flying Leap: 2 actions, 10 ft up, then the same Glide", () => {
    expect(glideEntryFor(packItem(LEAP), entries)).toMatchObject({ ability: "flyingLeap", cost: 2, leapUpFeet: 10, glideFeet: 30, descendFeet: 5 });
  });
  it("is the table the loader serves (setGlideTable seam)", () => {
    setGlideTable(entries);
    expect(getGlideTable()).toBe(entries);
    setGlideTable(null);
    expect(getGlideTable()).toEqual([]);
  });
});

describe("validateGlideTable", () => {
  const good = () => structuredClone(raw);
  it("drops a bad entry with a problem and keeps the rest", () => {
    const t = good();
    t.entries[0].glideFeet = -1;
    const out = validateGlideTable(t);
    expect(out.entries).toHaveLength(1);
    expect(out.problems.join("\n")).toMatch(/glideFeet/);
  });
  it("rejects a duplicate key, an unknown field, a bad hash and a fixture that disagrees", () => {
    for (const mut of [
      (t) => { t.entries[1].key = t.entries[0].key; },
      (t) => { t.entries[0].extra = 1; },
      (t) => { t.entries[0].descriptionHash = "xyz"; },
      (t) => { t.entries[0].fixture.name = "Other"; },
      (t) => { delete t.entries[1].leapUpFeet; },
      (t) => { delete t.entries[0].fallReductionFeet; },
    ]) {
      const t = good();
      mut(t);
      expect(validateGlideTable(t).problems.length).toBeGreaterThan(0);
    }
  });
  it("is not a table at all", () => {
    expect(validateGlideTable(null).entries).toEqual([]);
    expect(validateGlideTable({}).problems).toHaveLength(1);
  });
});

describe("glideEntryFor", () => {
  it("matches the pack shape and the live shape alike (the live item carries a slug and an id)", () => {
    expect(glideEntryFor(liveItem(GLIDE), entries)?.ability).toBe("glide");
    expect(glideEntryFor(liveItem(LEAP), entries)?.ability).toBe("flyingLeap");
  });
  it("the Wereant Disciple's Flying Leap matches neither entry", () => {
    expect(glideEntryFor(packItem(WEREANT), entries)).toBeNull();
    expect(glideEntryFor(liveItem(WEREANT), entries)).toBeNull();
  });
  it("a changed text, a changed name or a changed cost matches nothing", () => {
    const text = GLIDE.system.description.value;
    expect(glideEntryFor(packItem(GLIDE, { system: { ...GLIDE.system, description: { value: text.replace("30 feet", "40 feet") } } }), entries)).toBeNull();
    expect(glideEntryFor(packItem(GLIDE, { name: "Soar" }), entries)).toBeNull();
    expect(glideEntryFor(packItem(GLIDE, { system: { ...GLIDE.system, actions: { value: 2 } } }), entries)).toBeNull();
    expect(glideEntryFor(packItem(LEAP, { system: { ...LEAP.system, actions: { value: 1 } } }), entries)).toBeNull();
  });
  it("is null for no item, a non-action item and an empty table", () => {
    expect(glideEntryFor(null, entries)).toBeNull();
    expect(glideEntryFor(packItem(GLIDE, { type: "feat" }), entries)).toBeNull();
    expect(glideEntryFor(packItem(GLIDE), [])).toBeNull();
  });
});

describe("glideElevation", () => {
  it.each([[10, 5], [5, 0], [3, 0], [0, 0], [-4, 0], [15, 10]])("from %i ft the glide ends at %i", (from, to) => {
    expect(glideElevation(from)).toBe(to);
  });
  it("takes a different descent and reads junk as the ground", () => {
    expect(glideElevation(20, 10)).toBe(10);
    expect(glideElevation(undefined)).toBe(0);
    expect(glideElevation("12")).toBe(7);
    expect(glideElevation(Number.NaN)).toBe(0);
  });
});

describe("planGlide", () => {
  const glide = entries.find((e) => e.ability === "glide");
  const leap = entries.find((e) => e.ability === "flyingLeap");
  it("Glide lowers the elevation by 5 and never below 0, with no rise", () => {
    expect(planGlide({ elevation: 10, entry: glide })).toEqual({ peak: 10, elevation: 5 });
    expect(planGlide({ elevation: 0, entry: glide })).toEqual({ peak: 0, elevation: 0 });
    expect(planGlide({ elevation: 3, entry: glide })).toEqual({ peak: 3, elevation: 0 });
  });
  it("Flying Leap rises 10 ft then glides, ending 5 ft below the peak", () => {
    expect(planGlide({ elevation: 0, entry: leap })).toEqual({ peak: 10, elevation: 5 });
    expect(planGlide({ elevation: 5, entry: leap })).toEqual({ peak: 15, elevation: 10 });
  });
});

describe("glideBlocked and glideOffer", () => {
  const conds = (...slugs) => slugs.map((slug) => ({ slug }));
  class LiveConditions { constructor(i) { this.i = i; } [Symbol.iterator]() { return this.i[Symbol.iterator](); } }
  it.each(["immobilized", "grabbed", "restrained"])("%s blocks it, in plain and live-shaped conditions", (slug) => {
    expect(glideBlocked({ conditions: conds(slug) })).toBe(true);
    expect(glideBlocked({ conditions: new LiveConditions(conds(slug)) })).toBe(true);
  });
  it("other conditions and none do not", () => {
    expect(glideBlocked({ conditions: conds("frightened") })).toBe(false);
    expect(glideBlocked({})).toBe(false);
    expect(glideBlocked(null)).toBe(false);
  });
  it("Glide is offered with a forward cell, Flying Leap only for a foe beyond a Stride too", () => {
    expect(glideOffer({ ability: "glide", hasForwardCell: true, foeFeet: 20, speedFeet: 30 })).toBe(true);
    expect(glideOffer({ ability: "glide", hasForwardCell: false, foeFeet: 20, speedFeet: 30 })).toBe(false);
    expect(glideOffer({ ability: "flyingLeap", hasForwardCell: true, foeFeet: 20, speedFeet: 30 })).toBe(false);
    expect(glideOffer({ ability: "flyingLeap", hasForwardCell: true, foeFeet: 35, speedFeet: 30 })).toBe(true);
    expect(glideOffer({ ability: "flyingLeap", hasForwardCell: false, foeFeet: 60, speedFeet: 30 })).toBe(false);
  });
});

beforeEach(() => setGlideTable(null));
