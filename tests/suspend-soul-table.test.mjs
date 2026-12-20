import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateSuspendBrandTable, suspendBrandEntryFor } from "../scripts/suspend-soul.mjs";
import { actorOf, liveItem, packItem, pack } from "./helpers/suspend-brand-world.mjs";

// #2766: the reviewed Suspend Soul / Brand table, pinned by descriptionHash to the REAL pf2e 8.7.2 items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-suspend-brand.json");
const schema = load("data/schema/npc-suspend-brand.schema.json");
const { entries, problems } = validateSuspendBrandTable(raw);
const suspend = entries.find((e) => e.ability === "suspendSoul");
const brand = entries.find((e) => e.ability === "brand");

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator and holds the two entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.ability).sort()).toEqual(["brand", "suspendSoul"]);
  });
  it.runIf(pack.ok)("the pins are the hashes of the real 8.7.2 items and the numbers are the items' own text", () => {
    const s = packItem("Quintessivore", "Suspend Soul");
    const b = packItem("Balisse", "Brand of the Impenitent");
    expect(descriptionHash(s.system.description.value)).toBe(suspend.descriptionHash);
    expect(descriptionHash(b.system.description.value)).toBe(brand.descriptionHash);
    expect(suspend.descriptionHash).toBe("0e46ecc0c8bf85");
    expect(brand.descriptionHash).toBe("1e6e0df55038ce");
    expect(s.system.description.value).toContain("@Check[will|dc:29]");
    expect(b.system.description.value).toContain("@Check[will|dc:26]");
    expect(b.system.description.value).toContain("The duration is 1 round");
    expect(b.system.description.value).toContain("The duration is 1 day");
    expect(b.system.description.value).toContain("The duration is unlimited");
    expect(b.system.actions.value).toBe(brand.cost);
    expect(b.system.frequency).toMatchObject({ max: 1, per: "day" });
    expect(brand.effect.uuid).toBe("Compendium.pf2e.bestiary-effects.Item.BmAw66zEkifSvOtg");
  });
});

describe("validateSuspendBrandTable", () => {
  const bad = (i, patch) => validateSuspendBrandTable({ version: 1, entries: [{ ...raw.entries[i], ...patch }] });
  it.each([
    ["a wrong cost", 0, { cost: 2 }], ["a wrong save", 0, { save: { type: "fortitude", dc: 29, traits: [] } }], ["a missing heldBy", 0, { heldBy: [] }],
    ["a bad hash", 0, { descriptionHash: "xyz" }], ["an unknown field", 0, { extra: 1 }], ["an unknown ability", 0, { ability: "other" }],
    ["a fixture that is not the entry's own", 0, { fixture: { name: "Suspend Soul", descriptionHash: "00000000000000" } }],
    ["a brand with a wrong cost", 1, { cost: 1 }], ["a brand with no frequency", 1, { frequency: undefined }], ["a brand with a bad effect uuid", 1, { effect: { uuid: "nope", name: "x" } }],
    ["a brand with a bad reduction", 1, { resistanceReduction: 0 }],
  ])("rejects %s", (_l, i, patch) => {
    const r = bad(i, patch);
    expect(r.entries).toEqual([]);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("rejects a table that is not an object with entries, and a duplicate entry", () => {
    expect(validateSuspendBrandTable(null).entries).toEqual([]);
    expect(validateSuspendBrandTable({ entries: [raw.entries[0], raw.entries[0]] }).entries).toHaveLength(1);
  });
});

describe.runIf(pack.ok)("suspendBrandEntryFor", () => {
  const item = (creature, name) => liveItem(packItem(creature, name));
  it("matches the real items by name, hash, holder and the item's own save numbers; Array or Collection items", () => {
    const q = actorOf("q", { name: "Quintessivore", items: [item("Quintessivore", "Suspend Soul")] });
    const found = suspendBrandEntryFor(q, q.items[0], entries);
    expect(found).toBe(suspend);
    const live = actorOf("q2", { name: "Quintessivore", items: [item("Quintessivore", "Suspend Soul")], live: true });
    expect(suspendBrandEntryFor(live, Array.from(live.items)[0], entries)).toBe(suspend);
    const b = actorOf("b", { name: "Balisse", items: [item("Balisse", "Brand of the Impenitent")] });
    expect(suspendBrandEntryFor(b, b.items[0], entries)).toBe(brand);
  });
  it("is null for a drifted text or number, another holder, an empty table or no actor", () => {
    const i = item("Quintessivore", "Suspend Soul");
    const q = actorOf("q", { name: "Quintessivore", items: [i] });
    const drifted = { ...i, system: { ...i.system, description: { value: i.system.description.value.replace("dc:29", "dc:30") } } };
    expect(suspendBrandEntryFor(q, drifted, entries)).toBeNull();
    const prose = { ...i, system: { ...i.system, description: { value: i.system.description.value.replace("for 10 minutes", "for 1 minute") } } };
    expect(suspendBrandEntryFor(q, prose, entries)).toBeNull(); // same numbers, different prose: the pin is the hash
    const b = item("Balisse", "Brand of the Impenitent");
    const balisse = actorOf("b", { name: "Balisse", items: [b] });
    const brandProse = { ...b, system: { ...b.system, description: { value: b.system.description.value.replace("The duration is 1 round", "The duration is 2 rounds") } } };
    expect(suspendBrandEntryFor(balisse, brandProse, entries)).toBeNull();
    expect(suspendBrandEntryFor({ ...q, name: "Vampire" }, i, entries)).toBeNull();
    expect(suspendBrandEntryFor(q, i, [])).toBeNull();
    expect(suspendBrandEntryFor(null, i, entries)).toBeNull();
    expect(suspendBrandEntryFor(q, null, entries)).toBeNull();
  });
});
