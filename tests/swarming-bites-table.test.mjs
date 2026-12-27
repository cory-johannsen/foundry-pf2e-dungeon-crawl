import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Ajv from "ajv";
import {
  validateSwarmingBitesTable, loadSwarmingBitesTable, getSwarmingBitesTable, setSwarmingBitesTable, swarmingBitesEntryFor, describeSwarmingBitesOffer,
} from "../scripts/swarming-bites.mjs";
import { swarmItem, swarmDoc, hashOfItem } from "./helpers/swarm-pack.mjs";
import { BATCHES } from "./fixtures/swarming-bites-shapes.mjs";

// #2799: the reviewed Swarming Bites table, pinned per item by descriptionHash against the REAL pf2e 8.7.2 items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-swarming-bites.json");
const schema = load("data/schema/npc-swarming-bites.schema.json");
const { entries, problems } = validateSwarmingBitesTable(raw);
const MANDRAGORA = "160ab60252af83";
const FLEA = "131c347161efa6";
const SHAPE_ROWS = BATCHES.flatMap((b) => b.rows);
const FIELDS = ["cost", "damage", "save", "audience", "exposure", "degrees", "tempHpFromDamage", "gmNote"];
const entryOf = (hash) => entries.find((e) => e.descriptionHash === hash);
const good = (hash) => structuredClone(raw.entries.find((e) => e.descriptionHash === hash));
afterEach(() => setSwarmingBitesTable(null));

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator and holds Mandragora, Flea and one row per reviewed shape row", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.key).sort()).toEqual(["swarming-bites|flea-swarm", "swarming-bites|mandragora-swarm", ...SHAPE_ROWS.map((r) => `swarming-bites|${r.slug}`)].sort());
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
    }
  });
  it("each row is pinned to its real item: the hash, the damage, the save DC and the carrier are the item's own", () => {
    const m = swarmItem("Mandragora Swarm", "Swarming Bites");
    const f = swarmItem("Flea Swarm", "Swarming Bites");
    expect(hashOfItem(m)).toBe(MANDRAGORA);
    expect(hashOfItem(f)).toBe(FLEA);
    expect(entryOf(MANDRAGORA)).toMatchObject({ cost: 1, heldBy: ["Mandragora Swarm"], damage: { formula: "7d8", type: "piercing" }, save: { type: "reflex", dc: 40 } });
    expect(entryOf(FLEA)).toMatchObject({ cost: 1, heldBy: ["Flea Swarm"], damage: { formula: "2d4+7", type: "piercing" }, save: { type: "reflex", dc: 22 } });
    expect(m.system.actions.value).toBe(1);
    expect(f.system.actions.value).toBe(1);
    expect(m.system.description.value).toMatch(/7d8\[piercing\]/);
    expect(f.system.description.value).toMatch(/\(2d4\+7\)\[piercing\]/);
  });
  it("the exposure follows the text: both expose on a failure or critical failure (a success negates the Mandragora's)", () => {
    expect(entryOf(MANDRAGORA).exposure).toEqual({ affliction: "mandragora-swarm-venom", on: ["failure", "criticalFailure"] });
    expect(entryOf(FLEA).exposure).toEqual({ affliction: "flea-fever", on: ["failure", "criticalFailure"] });
    expect(entryOf(MANDRAGORA).followUp).toEqual({ name: "Blood Drain", descriptionHash: "0bdff90c779d95" });
    expect(entryOf(FLEA).followUp).toBeUndefined();
  });
});

describe("the other swarms' rows (#2993), each pinned to its real pack item", () => {
  const cases = BATCHES.flatMap((b) => b.rows.map((r) => [b.shape, r.slug, r]));
  it.each(cases)("%s: %s", (_shape, slug, shape) => {
    const e = entries.find((x) => x.key === `swarming-bites|${slug}`);
    expect(e, `no row for ${slug}`).toBeDefined();
    expect(e.heldBy).toEqual(shape.heldBy);
    expect(Object.fromEntries(FIELDS.map((f) => [f, e[f]]))).toEqual(Object.fromEntries(FIELDS.map((f) => [f, shape.row[f]])));
    expect(e.fixture).toEqual({ name: "Swarming Bites", descriptionHash: e.descriptionHash });
    for (const who of shape.heldBy) {
      const item = swarmItem(who, "Swarming Bites");
      expect(swarmDoc(who).name, `${who} is the pack's own actor name`).toBe(who);
      expect(hashOfItem(item), `${who}'s item text hash`).toBe(e.descriptionHash);
      expect(item.system.actions.value, `${who} cost`).toBe(e.cost);
      expect(swarmingBitesEntryFor({ name: who, items: [item] }, item, entries)?.key, `${who} matches its row (the item's own @Damage and @Check numbers)`).toBe(e.key);
      expect(swarmingBitesEntryFor({ name: `${who} (not reviewed)`, items: [item] }, item, entries)).toBeNull();
    }
  });
  it("#2993: 37 rows (Mandragora, Flea and 35 more) cover the 39 area-bite swarms of the pack; two pack texts are shared (Cockroach/Hoarding Bat, Monkey/Tern Flock), so one row names two carriers", () => {
    expect(entries).toHaveLength(37);
    expect(SHAPE_ROWS).toHaveLength(35);
    expect(entries.flatMap((e) => e.heldBy)).toHaveLength(39);
    expect(entries.filter((e) => e.heldBy.length > 1).map((e) => e.heldBy)).toEqual([["Cockroach Swarm", "Hoarding Bat Swarm"], ["Monkey Swarm", "Tern Flock"]]);
  });
  it("every reviewed carrier is listed once, and a row's carriers share one text", () => {
    const names = SHAPE_ROWS.flatMap((r) => r.heldBy);
    expect(new Set(names).size).toBe(names.length);
    for (const name of ["Mandragora Swarm", "Flea Swarm"]) expect(names).not.toContain(name);
  });
});

describe("matching a real item", () => {
  const actor = (name, item) => ({ name, items: [item] });
  it("the real items match their row on their own carrier only", () => {
    const m = swarmItem("Mandragora Swarm", "Swarming Bites");
    const f = swarmItem("Flea Swarm", "Swarming Bites");
    expect(swarmingBitesEntryFor(actor("Mandragora Swarm", m), m, entries)?.descriptionHash).toBe(MANDRAGORA);
    expect(swarmingBitesEntryFor(actor("Flea Swarm", f), f, entries)?.descriptionHash).toBe(FLEA);
    expect(swarmingBitesEntryFor(actor("Flea Swarm", m), m, entries)).toBeNull(); // another carrier of the same text is not reviewed
    expect(swarmingBitesEntryFor(actor("Bloodseeker Swarm", f), f, entries)).toBeNull();
  });
  it("a one-word change, a changed DC, a changed die or a renamed item drops the row", () => {
    const m = swarmItem("Mandragora Swarm", "Swarming Bites");
    const text = m.system.description.value;
    const withText = (t) => ({ ...m, system: { ...m.system, description: { value: t } } });
    const a = actor("Mandragora Swarm", m);
    expect(swarmingBitesEntryFor(a, withText(text.replace("Each enemy", "Every enemy")), entries)).toBeNull();
    expect(swarmingBitesEntryFor(a, withText(text.replace("dc:40", "dc:41")), entries)).toBeNull();
    expect(swarmingBitesEntryFor(a, withText(text.replace("7d8", "8d8")), entries)).toBeNull();
    expect(swarmingBitesEntryFor(a, { ...m, name: "Swarming Bite" }, entries)).toBeNull();
  });
  it("with the hash re-pinned the matcher still drops a changed number (the table's own numbers are checked against the item)", () => {
    const m = swarmItem("Mandragora Swarm", "Swarming Bites");
    const changed = { ...m, system: { ...m.system, description: { value: m.system.description.value.replace("dc:40", "dc:41") } } };
    const row = { ...entryOf(MANDRAGORA), descriptionHash: hashOfItem(changed) };
    expect(swarmingBitesEntryFor({ name: "Mandragora Swarm", items: [changed] }, changed, [row])).toBeNull();
  });
  it("with the hash re-pinned the matcher also drops a changed damage formula or type", () => {
    const m = swarmItem("Mandragora Swarm", "Swarming Bites");
    const changed = { ...m, system: { ...m.system, description: { value: m.system.description.value.replace("7d8[piercing]", "8d8[piercing]") } } };
    const row = { ...entryOf(MANDRAGORA), descriptionHash: hashOfItem(changed) };
    expect(swarmingBitesEntryFor({ name: "Mandragora Swarm", items: [changed] }, changed, [row])).toBeNull();
    const typed = { ...m, system: { ...m.system, description: { value: m.system.description.value.replace("7d8[piercing]", "7d8[slashing]") } } };
    expect(swarmingBitesEntryFor({ name: "Mandragora Swarm", items: [typed] }, typed, [{ ...entryOf(MANDRAGORA), descriptionHash: hashOfItem(typed) }])).toBeNull();
  });
  it("a Foundry Collection of items, a null actor and an empty table are all safe", () => {
    const m = swarmItem("Mandragora Swarm", "Swarming Bites");
    expect(swarmingBitesEntryFor(null, m, entries)).toBeNull();
    expect(swarmingBitesEntryFor({ name: "Mandragora Swarm" }, m, [])).toBeNull();
    expect(swarmingBitesEntryFor({ name: "Mandragora Swarm" }, null, entries)).toBeNull();
  });
});

describe("validation", () => {
  it.each([
    ["a wrong hash length", (e) => { e.descriptionHash = "abc"; }],
    ["no carrier", (e) => { e.heldBy = []; }],
    ["a cost of 4", (e) => { e.cost = 4; }],
    ["a bad damage formula", (e) => { e.damage.formula = "seven"; }],
    ["a save that is not reflex/fortitude/will", (e) => { e.save.type = "luck"; }],
    ["an exposure on something that is not a save degree", (e) => { e.exposure.on = ["banana"]; }],
    ["an exposure with no degrees", (e) => { e.exposure.on = []; }],
    ["a follow-up without its hash", (e) => { e.followUp = { name: "Blood Drain" }; }],
    ["an unknown field", (e) => { e.extra = 1; }],
    ["no reviewer", (e) => { delete e.reviewer; }],
    ["a fixture that is not the entry's own", (e) => { e.fixture.descriptionHash = "00000000000000"; }],
  ])("drops a row with %s, with a problem, and the sibling still loads", (_label, mutate) => {
    const bad = good(MANDRAGORA);
    mutate(bad);
    const r = validateSwarmingBitesTable({ version: 1, entries: [bad, good(FLEA)] });
    expect(r.entries.map((e) => e.descriptionHash)).toEqual([FLEA]);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("drops a duplicate row and tolerates garbage", () => {
    expect(validateSwarmingBitesTable({ version: 1, entries: [good(FLEA), good(FLEA)] }).entries).toHaveLength(1);
    expect(validateSwarmingBitesTable(null).entries).toEqual([]);
    expect(validateSwarmingBitesTable({ entries: [5, null] }).entries).toEqual([]);
  });
});

describe("loading", () => {
  const original = globalThis.fetch;
  afterEach(() => { globalThis.fetch = original; });
  it("loads once from the module's data path and caches; a failure yields no entries and is not cached", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => raw }));
    globalThis.fetch = fetchMock;
    expect((await loadSwarmingBitesTable()).map((e) => e.descriptionHash).sort()).toEqual(entries.map((e) => e.descriptionHash).sort());
    await loadSwarmingBitesTable();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("modules/pf2e-dungeon-crawl/data/npc-swarming-bites.json");
    expect(getSwarmingBitesTable()).toHaveLength(entries.length);
    setSwarmingBitesTable(null);
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadSwarmingBitesTable()).toEqual([]);
    expect(getSwarmingBitesTable()).toEqual([]);
  });
});

describe("the offer line", () => {
  it("names the creatures in the space, the save, the damage and the exposure", () => {
    const line = describeSwarmingBitesOffer(entryOf(MANDRAGORA), ["Aria", "Bo"]);
    expect(line).toMatch(/Aria, Bo/);
    expect(line).toMatch(/basic Reflex/);
    expect(line).toMatch(/DC 40/);
    expect(line).toMatch(/7d8 piercing/);
    expect(line).toMatch(/Mandragora Swarm Venom|mandragora-swarm-venom/i);
    expect(line).toMatch(/Blood Drain/);
    expect(describeSwarmingBitesOffer(entryOf(FLEA), ["Aria"])).toMatch(/flea fever/i);
  });
});
