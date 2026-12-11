import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validatePossessionTable, matchPossessionEntry, getPossessionTable, setPossessionTable, hostSpaceOrigin,
} from "../scripts/npc-fungal-possession.mjs";

// #1702: the reviewed Fungal Possession table, pinned by descriptionHash against the real pf2e 8.7.2 item
// (tests/fixtures/npc-fungal-possession-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-fungal-possession-slice.json");
const raw = load("data/npc-fungal-possession.json");
const schema = load("data/schema/npc-fungal-possession.schema.json");
const { entries, problems } = validatePossessionTable(raw);
const real = slice.entries[0];
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

afterEach(() => setPossessionTable(null));

describe("the real item", () => {
  it("is one row, one text: the Cythnophorian's 2-action concentrate manipulate move possession item with no frequency", () => {
    expect(slice.entries).toHaveLength(1);
    expect(real.actor).toBe("Cythnophorian");
    expect(real.item.system.actions.value).toBe(2);
    expect(real.item.system.traits.value).toEqual(["concentrate", "manipulate", "move", "possession"]);
    expect(real.item.system.frequency).toBeNull();
  });
  it("the text asks for what the entry models", () => {
    const t = plain(real.item.system.description.value);
    expect(t).toMatch(/last action was a Strike that killed a target of size Medium or smaller/);
    expect(t).toMatch(/regaining @Damage\[3d4\[healing\]\] Hit Points/);
    expect(t).toMatch(/enters the space of its new host/);
    expect(t).toMatch(/doesn't change the cythnophorian's abilities or movement Speeds/);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
  });
  it("the item matches its entry by name and hash; a one-word change or another name does not", () => {
    const entry = entries[0];
    expect(entry.descriptionHash).toBe(descriptionHash(real.item.system.description.value));
    expect(matchPossessionEntry(entries, real.item)).toBe(entry);
    const changed = real.item.system.description.value.replace("3d4", "4d4");
    expect(changed).not.toBe(real.item.system.description.value);
    expect(matchPossessionEntry(entries, { ...real.item, system: { ...real.item.system, description: { value: changed } } })).toBeNull();
    expect(matchPossessionEntry(entries, { ...real.item, name: "Fungal Possession!" })).toBeNull();
  });
  it("the heal formula equals the item's own @Damage healing and the cost its action count", () => {
    const entry = entries[0];
    expect(real.item.system.description.value).toContain(`@Damage[${entry.healFormula}[healing]]`);
    expect(entry.cost).toBe(real.item.system.actions.value);
    expect(entry.requirements).toEqual([{ type: "lastActionWas", kind: "strike", killed: true, targetSizeAtMost: "med" }]);
    expect(entry.fixture).toEqual({ name: "Fungal Possession", cost: 2, descriptionHash: entry.descriptionHash });
  });
});

describe("the validator", () => {
  const withEntry = (patch) => ({ ...raw, entries: [{ ...structuredClone(raw.entries[0]), ...patch }] });
  it("rejects a bad key, hash, cost, formula, requirement and fixture, under both validators", () => {
    const ajv = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const bad = [
      { key: "other|x" }, { descriptionHash: "xyz" }, { cost: 0 }, { healFormula: "heal" }, { requirements: [] },
      { requirements: [{ type: "lastActionWas", kind: "strike", killed: true }] },
      { requirements: [{ type: "lastActionWas", kind: "move", killed: true, targetSizeAtMost: "med" }] },
      { requirements: [{ type: "lastActionWas", kind: "strike", killed: true, targetSizeAtMost: "colossal" }] },
      { reviewer: "" }, { extra: 1 },
    ];
    for (const patch of bad) {
      expect(validatePossessionTable(withEntry(patch)).entries, JSON.stringify(patch)).toEqual([]);
      expect(ajv(withEntry(patch)), JSON.stringify(patch)).toBe(false);
    }
  });
  it("a fixture that differs from the entry's own is dropped by the runtime validator (a schema cannot compare)", () => {
    expect(validatePossessionTable(withEntry({ fixture: { name: "Fungal Possession", cost: 1, descriptionHash: "1c7a551569d145" } })).entries).toEqual([]);
  });
  it("drops a duplicate key and a non-table", () => {
    expect(validatePossessionTable({ entries: [raw.entries[0], raw.entries[0]] }).entries).toHaveLength(1);
    expect(validatePossessionTable(null).problems).not.toEqual([]);
  });
});

describe("the cache and the placement helper", () => {
  it("getPossessionTable is empty until set; setPossessionTable replaces it", () => {
    expect(getPossessionTable()).toEqual([]);
    setPossessionTable(entries);
    expect(getPossessionTable()).toBe(entries);
  });
  it("hostSpaceOrigin centers the creature's footprint on the host's", () => {
    expect(hostSpaceOrigin({ host: { x: 300, y: 200, width: 1, height: 1 }, self: { width: 1, height: 1 } })).toEqual({ x: 300, y: 200 });
    expect(hostSpaceOrigin({ host: { x: 300, y: 200, width: 1, height: 1 }, self: { width: 2, height: 2 } })).toEqual({ x: 250, y: 150 });
    expect(hostSpaceOrigin({ host: { x: 300, y: 200, width: 2, height: 2 }, self: { width: 1, height: 1 } })).toEqual({ x: 350, y: 250 });
  });
});
