import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateBloodSprayTable, bloodSprayEntryFor } from "../scripts/blood-engorged.mjs";
import { packItem, pack } from "./helpers/drain-riders-world.mjs";

// #2746: the reviewed Blood Spray table, pinned by descriptionHash to the REAL pf2e 8.7.2 Strangleroot item.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-blood-spray.json");
const schema = load("data/schema/npc-blood-spray.schema.json");
const { entries, problems } = validateBloodSprayTable(raw);
const ENTRY = { key: "blood-spray|19bed7", name: "Blood Spray", descriptionHash: "19bed7a1ebc43b", cost: 2, emanationFeet: 20, save: "reflex", dc: 25, damage: { formula: "6d10", type: "poison" }, heldBy: ["Strangleroot"] };
const real = () => packItem("Strangleroot", "Blood Spray");
const actorWith = (item, name = "Strangleroot") => ({ name, items: [item] });

describe("the shipped Blood Spray table", () => {
  it("validates against its JSON schema and the runtime validator and holds the one Strangleroot entry", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject(ENTRY);
  });
  it.runIf(pack.ok)("its pin is the hash of the real 8.7.2 item, and its numbers are the item's own text", () => {
    const text = real().system.description.value;
    expect(descriptionHash(text)).toBe("19bed7a1ebc43b");
    expect(real().system.actions.value).toBe(2);
    expect(text).toContain("@Template[type:emanation|distance:20]");
    expect(text).toContain("@Damage[6d10[poison]|options:area-damage]");
    expect(text).toContain("@Check[reflex|dc:25|basic|options:area-effect]");
    expect(text).toContain("the strangleroot is no longer blood engorged");
  });
});

describe("validateBloodSprayTable", () => {
  const bad = (patch) => validateBloodSprayTable({ version: 1, entries: [{ ...raw.entries[0], ...patch }] });
  it.each([
    ["a wrong cost", { cost: 3 }], ["a wrong save", { save: "fortitude" }], ["a missing heldBy", { heldBy: [] }],
    ["a bad hash", { descriptionHash: "xyz" }], ["a bad formula", { damage: { formula: "six", type: "poison" } }], ["an unknown field", { extra: 1 }],
    ["a fixture that is not the entry's own", { fixture: { name: "Blood Spray", descriptionHash: "00000000000000" } }],
  ])("rejects %s", (_l, patch) => {
    const r = bad(patch);
    expect(r.entries).toEqual([]);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("rejects a table that is not an object with entries, and a duplicate entry", () => {
    expect(validateBloodSprayTable(null).entries).toEqual([]);
    expect(validateBloodSprayTable({ entries: [raw.entries[0], raw.entries[0]] }).entries).toHaveLength(1);
  });
});

describe.runIf(pack.ok)("bloodSprayEntryFor", () => {
  it("matches the real item by name, hash and the holder's name; array or Collection items", () => {
    expect(bloodSprayEntryFor(actorWith(real()), entries)?.entry).toBe(entries[0]);
    const live = { name: "Strangleroot", items: new Map([["i", real()]]).values() };
    expect(bloodSprayEntryFor(live, entries)?.entry).toBe(entries[0]);
  });
  it("is null for a drifted text, another holder, an empty table or no actor", () => {
    const drifted = real();
    drifted.system.description.value = drifted.system.description.value.replace("dc:25", "dc:26");
    expect(bloodSprayEntryFor(actorWith(drifted), entries)).toBeNull();
    expect(bloodSprayEntryFor(actorWith(real(), "Vine Lasher"), entries)).toBeNull();
    expect(bloodSprayEntryFor(actorWith(real()), [])).toBeNull();
    expect(bloodSprayEntryFor(null, entries)).toBeNull();
  });
});
