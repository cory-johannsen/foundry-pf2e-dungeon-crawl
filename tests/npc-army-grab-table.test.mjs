import { describe, it, expect, afterEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateArmyGrabTable, loadArmyGrabTable, getArmyGrabTable, setArmyGrabTable, armyGrabEntryFor,
} from "../scripts/npc-army-grab-table.mjs";

// #2229: the reviewed table of the Giant Ant Army's Grasping Mandibles and Overwhelm, pinned per item by descriptionHash
// against the real pf2e 8.7.2 items (tests/fixtures/giant-ant-army-slice.json, copied unchanged from the pack).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/giant-ant-army-slice.json");
const raw = load("data/npc-army-grab-abilities.json");
const schema = load("data/schema/npc-army-grab-abilities.schema.json");
const { entries, problems } = validateArmyGrabTable(raw);

const sliceItem = (name) => slice.items.find((i) => i.name === name);
const itemOf = (name, desc = sliceItem(name).system.description.value) => ({ name, system: { description: { value: desc } } });
afterEach(() => setArmyGrabTable(null));

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds the six Giant Ant Army items the work reads, each fixture hash the hash of its text, costs from system.actions", () => {
    expect(slice.items.map((i) => i.name).sort()).toEqual(["Giant Ant Venom", "Grasping Mandibles", "Haul Away", "Mandible Frenzy", "Overwhelm", "Troop Defenses"]);
    for (const i of slice.items) expect(descriptionHash(i.system.description.value), i.name).toBe(i.descriptionHash);
    expect(sliceItem("Grasping Mandibles").system.actions.value).toBe(1);
    expect(sliceItem("Overwhelm").system.actions.value).toBe(2);
    expect(slice.actor.system.attributes.hp).toMatchObject({ max: 120, value: 120, details: "(4 segments); Thresholds 80 (3 segments), 40 (2 segments)" });
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, and holds the two entries pinned to the real items", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => [e.name, e.role, e.descriptionHash])).toEqual([
      ["Grasping Mandibles", "grasp", sliceItem("Grasping Mandibles").descriptionHash],
      ["Overwhelm", "overwhelm", sliceItem("Overwhelm").descriptionHash],
    ]);
  });
  it("Grasping Mandibles follows the Mandible Frenzy item by name and hash; Overwhelm names Large and the 2d6 piercing sting with the venom row", () => {
    const [grasp, overwhelm] = entries;
    expect(grasp).toMatchObject({ heldBy: ["Giant Ant Army"], afterAbility: { name: "Mandible Frenzy", descriptionHash: sliceItem("Mandible Frenzy").descriptionHash } });
    expect(overwhelm).toMatchObject({ heldBy: ["Giant Ant Army"], minTargetSize: "large", sting: { formula: "2d6", type: "piercing", affliction: "giant-ant-venom" } });
  });
});

describe("armyGrabEntryFor", () => {
  it("matches the real items of the Giant Ant Army and nothing else", () => {
    expect(armyGrabEntryFor(itemOf("Grasping Mandibles"), "Giant Ant Army", entries)).toBe(entries[0]);
    expect(armyGrabEntryFor(itemOf("Overwhelm"), "Giant Ant Army", entries)).toBe(entries[1]);
    expect(armyGrabEntryFor(itemOf("Haul Away"), "Giant Ant Army", entries)).toBeNull();
    expect(armyGrabEntryFor(itemOf("Grasping Mandibles"), "Giant Ant", entries)).toBeNull();
  });
  it("a changed text disables the entry (a fixed typo upstream must be re-reviewed)", () => {
    const text = sliceItem("Grasping Mandibles").system.description.value;
    expect(text).toContain("If used after Grasping Mandibles");
    expect(armyGrabEntryFor(itemOf("Grasping Mandibles", text.replace("If used after Grasping Mandibles", "If used after Mandible Frenzy")), "Giant Ant Army", entries)).toBeNull();
    expect(armyGrabEntryFor(itemOf("Overwhelm", sliceItem("Overwhelm").system.description.value.replace("2d6", "3d6")), "Giant Ant Army", entries)).toBeNull();
  });
  it("is null for no item, no table or an empty table", () => {
    expect(armyGrabEntryFor(null, "Giant Ant Army", entries)).toBeNull();
    expect(armyGrabEntryFor(itemOf("Overwhelm"), "Giant Ant Army", [])).toBeNull();
    expect(armyGrabEntryFor(itemOf("Overwhelm"), "Giant Ant Army", null)).toBeNull();
  });
});

describe("the live pack", () => {
  it("only the Giant Ant Army's Grasping Mandibles and Overwhelm match; the other creatures' items of those names do not", () => {
    const root = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : d.name.endsWith(".json") ? [`${dir}/${d.name}`] : []));
    const matched = [];
    for (const file of walk(`${root}/battlecry-bestiary`).concat(walk(`${root}/pathfinder-monster-core`), walk(`${root}/pfs-season-4-bestiary`), walk(`${root}/fists-of-the-ruby-phoenix-bestiary`), walk(`${root}/menace-under-otari-bestiary`))) {
      const actor = JSON.parse(readFileSync(file, "utf8"));
      for (const i of actor.items ?? []) if (["Grasping Mandibles", "Overwhelm"].includes(i.name) && armyGrabEntryFor(i, actor.name, entries)) matched.push(`${actor.name}: ${i.name}`);
    }
    expect(matched.sort()).toEqual(["Giant Ant Army: Grasping Mandibles", "Giant Ant Army: Overwhelm"]);
  });
});

describe("validateArmyGrabTable", () => {
  const grasp = () => structuredClone(raw.entries[0]);
  const over = () => structuredClone(raw.entries[1]);
  it.each([
    ["no entries array", { version: 1 }],
    ["a bad hash", { entries: [{ ...grasp(), descriptionHash: "xyz" }] }],
    ["an unknown role", { entries: [{ ...grasp(), role: "extend" }] }],
    ["a grasp row with no afterAbility", { entries: [(({ afterAbility, ...rest }) => rest)(grasp())] }],
    ["an overwhelm row with no sting", { entries: [(({ sting, ...rest }) => rest)(over())] }],
    ["an overwhelm row with a bad size", { entries: [{ ...over(), minTargetSize: "enormous" }] }],
    ["a sting formula that is not dice", { entries: [{ ...over(), sting: { ...over().sting, formula: "lots" } }] }],
    ["no heldBy", { entries: [{ ...grasp(), heldBy: [] }] }],
  ])("rejects %s", (_label, bad) => {
    const result = validateArmyGrabTable(bad);
    expect(result.entries).toEqual([]);
    expect(result.problems.length).toBeGreaterThan(0);
  });
  it("drops a duplicate name and hash but keeps the rest", () => {
    const result = validateArmyGrabTable({ entries: [grasp(), grasp(), over()] });
    expect(result.entries.map((e) => e.name)).toEqual(["Grasping Mandibles", "Overwhelm"]);
    expect(result.problems).toHaveLength(1);
  });
});

describe("the loader", () => {
  it("loads, caches and exposes the table; a failed fetch yields an empty table that is not cached", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => raw });
    expect(getArmyGrabTable()).toEqual([]);
    const loaded = await loadArmyGrabTable();
    expect(loaded).toHaveLength(2);
    expect(getArmyGrabTable()).toBe(loaded);
    setArmyGrabTable(null);
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    expect(await loadArmyGrabTable()).toEqual([]);
    globalThis.fetch = async () => ({ ok: true, json: async () => raw });
    expect(await loadArmyGrabTable()).toHaveLength(2);
  });
});
