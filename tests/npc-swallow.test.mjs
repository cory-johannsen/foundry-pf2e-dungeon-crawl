import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  parseSwallowWhole, validateSwallowTable, swallowEntryFor, swallowDecision, swallowFull, ruptureFrees, swallowedAttackLegal,
  getSwallowTable, setSwallowTable,
} from "../scripts/npc-swallow.mjs";

// #1421: Swallow Whole -- the reviewed table and the pure rules helpers.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-swallow-whole-slice.json");
const itemOf = (f, desc = f.item.system.description.value) => ({ name: f.name, system: { description: { value: desc } } });
const html = (inner) => `<p>${inner}</p><hr /><p>@Localize[PF2E.NPC.Abilities.Glossary.SwallowWhole]</p>`;

describe("parseSwallowWhole", () => {
  it("reads size, damage, damage types and rupture", () => {
    expect(parseSwallowWhole({ system: { description: { value: html("Large, @Damage[(3d12+10)[acid]], Rupture 33") } } })).toEqual({ size: "large", damage: "(3d12+10)[acid]", damageTypes: ["acid"], rupture: 33 });
  });
  it("handles several comma-separated damage parts and a label", () => {
    const d = "Large, @Damage[(2d10+9)[force],(2d10)[fire]]{2d10+9 force and 2d10 fire}, Rupture 32";
    expect(parseSwallowWhole({ system: { description: { value: html(d) } } })).toMatchObject({ size: "large", damage: "(2d10+9)[force],(2d10)[fire]", damageTypes: ["force", "fire"], rupture: 32 });
  });
  it("accepts the optional damage word and a newline between the rule and the glossary", () => {
    const v = "<p>Medium, @Damage[(1d8+3)[bludgeoning]] damage, Rupture 8</p>\n<p>@Localize[PF2E.NPC.Abilities.Glossary.SwallowWhole]</p>";
    expect(parseSwallowWhole({ system: { description: { value: v } } })).toMatchObject({ size: "medium", rupture: 8 });
  });
  it("returns null for extra clauses, a typo, no damage and non-items", () => {
    for (const d of ["Medium, @Damage[(2d10+6)[acid]] plus Bog Rot, Rupture 20", "Hiuge, @Damage[(4d10+9)[bludgeoning]], Rupture 60", "Huge, no damage, Rupture 20", "Gargantuan, @Damage[(20d6+9)[acid]] damage, Rupture 37."]) {
      expect(parseSwallowWhole({ system: { description: { value: html(d) } } })).toBeNull();
    }
    expect(parseSwallowWhole(null)).toBeNull();
    expect(parseSwallowWhole({})).toBeNull();
  });
  it("parses exactly the clean slice items and no other", () => {
    const parsed = slice.entries.filter((f) => parseSwallowWhole(itemOf(f)));
    expect(parsed).toHaveLength(119);
    for (const f of parsed) {
      const p = parseSwallowWhole(itemOf(f));
      expect(["tiny", "small", "medium", "large", "huge", "gargantuan"]).toContain(p.size);
      expect(p.rupture).toBeGreaterThan(0);
      expect(p.damageTypes.length).toBeGreaterThan(0);
    }
  });
});

describe("the shipped table", () => {
  const raw = load("data/npc-swallow-whole.json");
  const schema = load("data/schema/npc-swallow-whole.schema.json");
  const { entries, problems } = validateSwallowTable(raw);
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.length).toBe(raw.entries.length);
  });
  it("matches the parse of its slice item and pins the hash", () => {
    for (const e of entries) {
      const f = slice.entries.find((s) => s.descriptionHash === e.descriptionHash && s.name === e.name);
      expect(f, e.name).toBeTruthy();
      expect(descriptionHash(f.item.system.description.value)).toBe(e.descriptionHash);
      const p = parseSwallowWhole(itemOf(f));
      expect({ size: e.size, damage: e.damage, rupture: e.rupture }).toEqual({ size: p.size, damage: p.damage, rupture: p.rupture });
      expect(e.damageTypes).toEqual(p.damageTypes);
      expect(e.heldBy).toEqual(["jaws"]);
    }
  });
  it("drops malformed and duplicate entries with a problem", () => {
    const good = entries[0];
    const r = validateSwallowTable({ entries: [good, good, { ...good, descriptionHash: "xyz" }, { ...good, size: "enormous", descriptionHash: "0".repeat(14) }, { ...good, capacity: 0, descriptionHash: "1".repeat(14) }] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems).toHaveLength(4);
    expect(validateSwallowTable(null).problems).toHaveLength(1);
  });
  it("swallowEntryFor finds the entry by name and hash, and not after a text change", () => {
    const f = slice.entries.find((s) => entries.some((e) => e.descriptionHash === s.descriptionHash));
    const actor = { items: [itemOf(f)] };
    expect(swallowEntryFor(actor, entries)).toMatchObject({ entry: { name: "Swallow Whole", descriptionHash: f.descriptionHash }, item: actor.items[0] });
    const changed = { items: [itemOf(f, f.item.system.description.value.replace("Rupture", "Rupture 1"))] };
    expect(swallowEntryFor(changed, entries)).toBeNull();
    expect(swallowEntryFor({ items: [] }, entries)).toBeNull();
    expect(swallowEntryFor(null, entries)).toBeNull();
  });
  it("set/get table seam", () => {
    setSwallowTable(entries);
    expect(getSwallowTable()).toBe(entries);
    setSwallowTable(null);
    expect(getSwallowTable()).toEqual([]);
  });
});

describe("swallowDecision", () => {
  const base = { size: "large", swallowedSizes: [], capacity: 1 };
  it("allows a target at or below the listed size", () => {
    for (const t of ["tiny", "small", "medium", "large"]) expect(swallowDecision({ ...base, targetSize: t }).ok).toBe(true);
  });
  it("refuses a target above the listed size", () => {
    const r = swallowDecision({ ...base, targetSize: "huge" });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/size/i);
  });
  it("capacity defaults to 1 and a swallowed creature fills it", () => {
    expect(swallowDecision({ size: "large", targetSize: "small", swallowedSizes: ["small"] }).ok).toBe(false);
    expect(swallowDecision({ ...base, targetSize: "small", swallowedSizes: ["small"], capacity: 2 }).ok).toBe(true);
    expect(swallowDecision({ ...base, targetSize: "small", swallowedSizes: ["small", "tiny"], capacity: 2 }).ok).toBe(false);
  });
  it("a swallowed creature of the maximum size makes the swallower full regardless of capacity", () => {
    expect(swallowDecision({ ...base, targetSize: "small", swallowedSizes: ["large"], capacity: 5 })).toMatchObject({ ok: false });
    expect(swallowDecision({ ...base, targetSize: "small", swallowedSizes: ["medium"], capacity: 5 }).ok).toBe(true);
  });
  it("an unreadable target size is refused", () => {
    expect(swallowDecision({ ...base, targetSize: null }).ok).toBe(false);
  });
});

describe("swallowFull", () => {
  it("is full at capacity (default 1) or with a maximum-size creature", () => {
    expect(swallowFull({ swallowedSizes: [], size: "large" })).toBe(false);
    expect(swallowFull({ swallowedSizes: ["small"], size: "large" })).toBe(true);
    expect(swallowFull({ swallowedSizes: ["small"], size: "large", capacity: 2 })).toBe(false);
    expect(swallowFull({ swallowedSizes: ["small", "large"], size: "large", capacity: 3 })).toBe(true);
  });
});

describe("ruptureFrees", () => {
  it("frees only on a single piercing or slashing amount at or above Rupture", () => {
    expect(ruptureFrees({ damageTypes: ["slashing"], amount: 20, rupture: 20 })).toBe(true);
    expect(ruptureFrees({ damageTypes: ["piercing"], amount: 21, rupture: 20 })).toBe(true);
    expect(ruptureFrees({ damageTypes: ["slashing"], amount: 19, rupture: 20 })).toBe(false);
    expect(ruptureFrees({ damageTypes: ["bludgeoning"], amount: 50, rupture: 20 })).toBe(false);
    expect(ruptureFrees({ damageTypes: ["fire"], amount: 50, rupture: 20 })).toBe(false);
    expect(ruptureFrees({ damageTypes: ["bludgeoning", "slashing"], amount: 20, rupture: 20 })).toBe(true);
    expect(ruptureFrees({ damageTypes: [], amount: 20, rupture: 20 })).toBe(false);
    expect(ruptureFrees({ damageTypes: ["slashing"], amount: 0, rupture: 20 })).toBe(false);
    expect(ruptureFrees({ damageTypes: ["slashing"], amount: 20 })).toBe(false);
  });
});

describe("swallowedAttackLegal", () => {
  const strike = (type, bulk) => ({ type, system: { bulk: { value: bulk } } });
  it("allows unarmed attacks and weapons of light Bulk or less", () => {
    expect(swallowedAttackLegal({ type: "melee", system: {} })).toBe(true);
    expect(swallowedAttackLegal({ type: "weapon", system: { slug: "fist", category: "unarmed", bulk: { value: 0 } } })).toBe(true);
    expect(swallowedAttackLegal(strike("weapon", 0.1))).toBe(true);
    expect(swallowedAttackLegal(strike("weapon", 0))).toBe(true);
    expect(swallowedAttackLegal(strike("weapon", 1))).toBe(false);
    expect(swallowedAttackLegal(strike("weapon", 2))).toBe(false);
    expect(swallowedAttackLegal(null)).toBe(false);
  });
});
