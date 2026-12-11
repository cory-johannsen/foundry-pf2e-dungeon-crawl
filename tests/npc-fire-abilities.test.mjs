import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateFireTable, fireEntryFor, foesInFireRange, attunementMet, damageTypeOverride, breathDamageType,
} from "../scripts/npc-fire-abilities.mjs";

// #1591: the pure half of the NPC fire abilities (the ravener's Manipulate Flames, the Totum Font's
// Brilliance of Flame): the reviewed table, the matcher, the foe filter and the attunement helpers.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
const itemOf = (name) => structuredClone(slice.find((e) => e.name === name).item);
const shipped = load("data/npc-fire-abilities.json");
const { entries: table, problems } = validateFireTable(shipped);

describe("validateFireTable", () => {
  it("accepts the shipped table without problems", () => {
    expect(problems).toEqual([]);
    expect(table.map((e) => e.name).sort()).toEqual(["Brilliance of Flame", "Manipulate Flames"]);
  });
  const base = () => structuredClone(shipped);
  it("rejects an unknown family, a missing hash and a non-positive range, keeping the rest", () => {
    const raw = base();
    raw.entries.push({ ...raw.entries[0], name: "X", family: "mystery" });
    raw.entries.push({ ...raw.entries[0], name: "Y", descriptionHash: "nope" });
    raw.entries.push({ ...raw.entries.find((e) => e.family === "foeAreaDamage"), name: "Z", descriptionHash: "0123456789abcd", rangeFeet: 0 });
    const out = validateFireTable(raw);
    expect(out.entries).toHaveLength(2);
    expect(out.problems.join("\n")).toMatch(/family/);
    expect(out.problems.join("\n")).toMatch(/descriptionHash/);
    expect(out.problems.join("\n")).toMatch(/rangeFeet/);
  });
  it("rejects a duplicate and a non-table input", () => {
    const raw = base();
    raw.entries.push(structuredClone(raw.entries[0]));
    expect(validateFireTable(raw).problems.join()).toMatch(/duplicate/);
    expect(validateFireTable(null).entries).toEqual([]);
    expect(validateFireTable({}).problems).toHaveLength(1);
  });
  it("a moveThenUse entry needs its roll option, a fly distance and a follow-up item", () => {
    const raw = base();
    const move = raw.entries.find((e) => e.family === "moveThenUse");
    delete move.requiresRollOption;
    move.move = { mode: "swim", feet: 30 };
    delete move.then;
    const problems2 = validateFireTable(raw).problems.join("\n");
    expect(problems2).toMatch(/requiresRollOption/);
    expect(problems2).toMatch(/move/);
    expect(problems2).toMatch(/then/);
  });
});

describe("fireEntryFor", () => {
  it("matches the real items by name and description hash", () => {
    expect(fireEntryFor(itemOf("Manipulate Flames"), table)).toMatchObject({ family: "foeAreaDamage", rangeFeet: 60, persistentType: "fire", damage: "5d6", damageType: "fire" });
    expect(fireEntryFor(itemOf("Brilliance of Flame"), table)).toMatchObject({ family: "moveThenUse", requiresRollOption: "elemental-attunement:fire", move: { mode: "fly", feet: 30 }, then: { itemSlug: "elemental-eruption", cost: 0 } });
  });
  it("is null for the same name with changed text, another name, or no table", () => {
    const changed = itemOf("Manipulate Flames");
    changed.system.description.value = changed.system.description.value.replace("60 feet", "70 feet");
    expect(fireEntryFor(changed, table)).toBeNull();
    expect(fireEntryFor(itemOf("Elemental Eruption"), table)).toBeNull();
    expect(fireEntryFor(itemOf("Manipulate Flames"), [])).toBeNull();
    expect(fireEntryFor(null, table)).toBeNull();
  });
  it("the table hashes are the real items' hashes", () => {
    for (const e of table) expect(descriptionHash(itemOf(e.name).system.description.value)).toBe(e.descriptionHash);
  });
});

describe("foesInFireRange", () => {
  const persistent = (type) => ({ itemTypes: { condition: [{ slug: "persistent-damage", system: { persistent: { damageType: type } } }] } });
  const foe = (id, d, actor) => ({ id, actor, d });
  const distanceFeetOf = (f) => f.d;
  const run = (foes) => foesInFireRange({ foes, distanceFeetOf, rangeFeet: 60, persistentType: "fire" }).map((f) => f.id);
  it("keeps a foe at exactly 60 ft with persistent fire and skips 65 ft", () => {
    expect(run([foe("a", 60, persistent("fire")), foe("b", 65, persistent("fire"))])).toEqual(["a"]);
  });
  it("skips a foe with only persistent acid, or none", () => {
    expect(run([foe("a", 10, persistent("acid")), foe("b", 10, { itemTypes: { condition: [] } }), foe("c", 10, null)])).toEqual([]);
  });
  it("skips a foe whose distance is unreadable", () => {
    expect(run([foe("a", NaN, persistent("fire")), foe("b", undefined, persistent("fire"))])).toEqual([]);
  });
});

describe("attunementMet", () => {
  it("is true only when the roll option is present", () => {
    expect(attunementMet(["elemental-attunement:fire"], "elemental-attunement:fire")).toBe(true);
    expect(attunementMet(["elemental-attunement:water"], "elemental-attunement:fire")).toBe(false);
    expect(attunementMet([], "elemental-attunement:fire")).toBe(false);
    expect(attunementMet(null, "elemental-attunement:fire")).toBe(false);
    expect(attunementMet(undefined, "elemental-attunement:fire")).toBe(false);
  });
});

describe("damageTypeOverride and breathDamageType", () => {
  const eruption = () => itemOf("Elemental Eruption");
  it.each([["fire", "fire"], ["metal", "slashing"], ["air", "electricity"], ["wood", "piercing"]])("attuned to %s: %s", (element, type) => {
    expect(damageTypeOverride(eruption(), [`elemental-attunement:${element}`])).toBe(type);
  });
  it("is null with no matching option, water or earth, or unreadable options", () => {
    expect(damageTypeOverride(eruption(), [])).toBeNull();
    expect(damageTypeOverride(eruption(), ["elemental-attunement:water"])).toBeNull();
    expect(damageTypeOverride(eruption(), ["elemental-attunement:earth"])).toBeNull();
    expect(damageTypeOverride(eruption(), null)).toBeNull();
  });
  it("only a damage-type override rule counts, and every predicate entry must hold", () => {
    const item = { system: { rules: [
      { key: "DamageAlteration", mode: "add", predicate: ["a"], property: "damage-type", value: "fire" },
      { key: "DamageAlteration", mode: "override", predicate: ["a", "b"], property: "damage-type", value: "cold" },
      { key: "DamageAlteration", mode: "override", predicate: ["a"], property: "traits", value: "x" },
    ] } };
    expect(damageTypeOverride(item, ["a"])).toBeNull();
    expect(damageTypeOverride(item, ["a", "b"])).toBe("cold");
  });
  it("breathDamageType falls back to the parsed type and never throws", () => {
    const actor = (options) => ({ getRollOptions: () => options });
    expect(breathDamageType(eruption(), actor(["elemental-attunement:fire"]), "bludgeoning")).toBe("fire");
    expect(breathDamageType(eruption(), actor([]), "bludgeoning")).toBe("bludgeoning");
    expect(breathDamageType(eruption(), {}, "bludgeoning")).toBe("bludgeoning");
    expect(breathDamageType(eruption(), { getRollOptions: () => { throw new Error("x"); } }, "bludgeoning")).toBe("bludgeoning");
    expect(breathDamageType({ system: { rules: [] } }, actor(["elemental-attunement:fire"]), "fire")).toBe("fire");
  });
});
