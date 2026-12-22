import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach, vi } from "vitest";
import Ajv from "ajv";
import { validatePleromaTable, loadPleromaTable, getPleromaTable, setPleromaTable, pleromaEntryFor } from "../scripts/pleroma-spheres.mjs";
import { pleromaItem, hashOfItem } from "./helpers/pleroma-pack.mjs";

// #2981: the reviewed Pleroma table (Generate Sphere, Propel Sphere), pinned per item by descriptionHash against the REAL pf2e 8.7.2 items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-pleroma-spheres.json");
const schema = load("data/schema/npc-pleroma-spheres.schema.json");
const { entries, problems } = validatePleromaTable(raw);
const GENERATE = "095ac9a37ed074";
const PROPEL = "079dc1ce9067ea";
const entryOf = (hash) => entries.find((e) => e.descriptionHash === hash);
afterEach(() => setPleromaTable(null));

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator and holds exactly the two reviewed rows", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.descriptionHash).sort()).toEqual([GENERATE, PROPEL].sort());
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
    }
  });
  it("each row is pinned to its real item: hash, cost, save DC, numbers and carrier are the item's own", () => {
    const g = pleromaItem("Generate Sphere");
    const p = pleromaItem("Propel Sphere");
    expect(hashOfItem(g)).toBe(GENERATE);
    expect(hashOfItem(p)).toBe(PROPEL);
    expect(g.system.actions.value).toBe(2);
    expect(p.system.actions.value).toBe(1);
    expect(entryOf(GENERATE)).toMatchObject({ ability: "generateSphere", cost: 2, heldBy: ["Pleroma"], save: { type: "fortitude", dc: 43 }, sphere: { lifetimeSeconds: 60, maxFeetFromOwner: 300, emanationFeet: 30 } });
    expect(entryOf(PROPEL)).toMatchObject({ ability: "propelSphere", cost: 1, heldBy: ["Pleroma"], save: { type: "fortitude", dc: 43 }, propel: { moveFeet: 10, damage: { formula: "20d6", creation: "vitality", oblivion: "void" } } });
    expect(g.system.description.value).toContain("@Check[fortitude|dc:43]");
    expect(g.system.description.value).toContain("@Template[emanation|distance:30]");
    expect(p.system.description.value).toContain("@Damage[20d6[vitality]]");
    expect(p.system.description.value).toContain("@Damage[20d6[void]]");
  });
  it("names what is not modelled", () => {
    const text = JSON.stringify(entries.map((e) => e.limitations));
    expect(text).toMatch(/matter/i);
    expect(text).toMatch(/unattended objects/i);
    expect(text).toMatch(/ignores the creature's immunities as the text says[^"]*; its resistances and weaknesses apply/i); // #3329: immunity-only bypass
    expect(text).not.toMatch(/skipIWR/);
  });
});

describe("matching a real item", () => {
  const actor = (name, item) => ({ name, items: [item] });
  const withText = (item, t) => ({ ...item, system: { ...item.system, description: { value: t } } });
  it("the real items match their row on the Pleroma only", () => {
    const g = pleromaItem("Generate Sphere");
    const p = pleromaItem("Propel Sphere");
    expect(pleromaEntryFor(actor("Pleroma", g), g, entries)?.descriptionHash).toBe(GENERATE);
    expect(pleromaEntryFor(actor("Pleroma", p), p, entries)?.descriptionHash).toBe(PROPEL);
    expect(pleromaEntryFor(actor("Aeon", g), g, entries)).toBeNull();
    expect(pleromaEntryFor(null, g, entries)).toBeNull();
    expect(pleromaEntryFor(actor("Pleroma", g), g, [])).toBeNull();
  });
  it("a one-word change, a changed DC, template, die or a renamed item drops the row (the hash alone, or the item's own numbers)", () => {
    const g = pleromaItem("Generate Sphere");
    const p = pleromaItem("Propel Sphere");
    const a = actor("Pleroma", g);
    expect(pleromaEntryFor(a, withText(g, g.system.description.value.replace("2-foot", "3-foot")), entries)).toBeNull();
    expect(pleromaEntryFor(a, { ...g, name: "Generate Spheres" }, entries)).toBeNull();
    // with the hash re-pinned to the changed text the matcher still reads the item's own numbers
    const repin = (item, t) => { const c = withText(item, t); return [c, entries.map((e) => (e.name === item.name ? { ...e, descriptionHash: hashOfItem(c) } : e))]; };
    let [c, table] = repin(g, g.system.description.value.replace("dc:43", "dc:44"));
    expect(pleromaEntryFor(actor("Pleroma", c), c, table)).toBeNull();
    [c, table] = repin(g, g.system.description.value.replace("distance:30", "distance:40"));
    expect(pleromaEntryFor(actor("Pleroma", c), c, table)).toBeNull();
    [c, table] = repin(p, p.system.description.value.replace("20d6[vitality]", "10d6[vitality]"));
    expect(pleromaEntryFor(actor("Pleroma", c), c, table)).toBeNull();
    [c, table] = repin(p, p.system.description.value.replace("20d6[void]", "20d6[fire]"));
    expect(pleromaEntryFor(actor("Pleroma", c), c, table)).toBeNull();
  });
  it("an item whose description is missing or not a string drops the row", () => {
    const g = pleromaItem("Generate Sphere");
    expect(pleromaEntryFor(actor("Pleroma", g), { ...g, system: {} }, entries)).toBeNull();
    expect(pleromaEntryFor(actor("Pleroma", g), { ...g, system: { description: { value: null } } }, entries)).toBeNull();
  });
});

describe("the validator and the loader", () => {
  const good = () => structuredClone(raw.entries[0]);
  it("drops a bad or duplicate entry with a problem and keeps the rest", () => {
    const dup = good();
    const bad = { ...good(), key: "pleroma|bad", cost: 9, descriptionHash: "zz" };
    const res = validatePleromaTable({ entries: [good(), dup, bad, structuredClone(raw.entries[1])] });
    expect(res.entries).toHaveLength(2);
    expect(res.problems.join("\n")).toMatch(/duplicate key/);
    expect(res.problems.join("\n")).toMatch(/cost must be/);
    expect(validatePleromaTable({ nope: 1 }).problems).toEqual(["table must be an object with an entries array"]);
    expect(validatePleromaTable({ entries: [{ ...good(), extra: 1 }] }).problems.join()).toMatch(/unknown field "extra"/);
    expect(validatePleromaTable({ entries: [{ ...good(), fixture: { name: "x", descriptionHash: GENERATE } }] }).problems.join()).toMatch(/fixture/);
    expect(validatePleromaTable({ entries: [{ ...good(), heldBy: [] }] }).problems.join()).toMatch(/heldBy/);
    expect(validatePleromaTable({ entries: [{ ...good(), ability: "other" }] }).problems.join()).toMatch(/ability/);
  });
  it("a generate row without its sphere numbers, a propel row without its damage, or one carrying the other's block is dropped", () => {
    const g = good();
    const p = structuredClone(raw.entries[1]);
    delete g.sphere;
    expect(validatePleromaTable({ entries: [g] }).problems.join()).toMatch(/sphere/);
    delete p.propel;
    expect(validatePleromaTable({ entries: [p] }).problems.join()).toMatch(/propel/);
    expect(validatePleromaTable({ entries: [{ ...good(), propel: raw.entries[1].propel }] }).problems.join()).toMatch(/propel/);
  });
  it("loads through fetch, caches, and never rejects; a failure yields no entries and is not cached", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw }));
    expect((await loadPleromaTable()).map((e) => e.key).sort()).toEqual(["pleroma|generate-sphere", "pleroma|propel-sphere"]);
    expect(getPleromaTable()).toHaveLength(2);
    await loadPleromaTable();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    setPleromaTable(null);
    expect(getPleromaTable()).toEqual([]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    expect(await loadPleromaTable()).toEqual([]);
    expect(getPleromaTable()).toEqual([]);
    err.mockRestore();
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw }));
    expect(await loadPleromaTable()).toHaveLength(2);
  });
});
