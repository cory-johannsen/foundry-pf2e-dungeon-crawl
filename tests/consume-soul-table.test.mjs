import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateSoulTable, soulEntryFor, setSoulTable, getSoulTable, loadSoulTable } from "../scripts/consume-soul.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { soulItem, packSoulItem, SOUL_HASH } from "./helpers/consume-soul-fixture.mjs";

// #2832: the reviewed Consume Soul table, pinned by descriptionHash, against the real pf2e 8.7.2 Obcisidaemon item. The other creatures that
// carry an ability named Consume Soul (Ravener, Urbulinex, the Python) have different texts and must never match.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = () => load("data/npc-consume-soul.json");
const schema = load("data/schema/npc-consume-soul.schema.json");
const { entries, problems } = validateSoulTable(raw());
const pack = checkPf2eDataDir();
const otherSoul = (rel) => JSON.parse(readFileSync(`${pack.packsDir}/${rel}`, "utf8")).items.find((i) => i.name === "Consume Soul");

describe("the real Obcisidaemon item", () => {
  it("hashes to the pinned value and has the 2-action divine shape with the three modes' text", () => {
    const item = packSoulItem();
    expect(descriptionHash(item.system.description.value)).toBe(SOUL_HASH);
    expect(item.system.actions.value).toBe(2);
    expect(item.system.traits.value).toEqual(["divine"]);
    expect(item.system.frequency ?? null).toBeNull();
    const text = item.system.description.value;
    expect(text).toContain("+2 status bonus to their spell DCs and spell attack modifiers until the end of their next turn");
    expect(text).toContain("greater flaming, greater frost, greater shock, or wounding rune until the end of their next turn");
    expect(text).toContain("@Damage[8d8+64[healing]]");
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, with the one entry", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw()), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      key: "consume-soul|obcisidaemon", name: "Consume Soul", descriptionHash: SOUL_HASH, cost: 2, healFormula: "8d8+64", statusBonus: 2,
      runes: ["greater-flaming", "greater-frost", "greater-shock", "wounding"],
      fixture: { name: "Consume Soul", cost: 2, descriptionHash: SOUL_HASH },
    });
  });
  it.each([
    ["an unknown field", (e) => { e.extra = 1; }],
    ["a bad hash", (e) => { e.descriptionHash = "xyz"; }],
    ["a wrong heal formula", (e) => { e.healFormula = "8d8+60"; }],
    ["a wrong status bonus", (e) => { e.statusBonus = 1; }],
    ["a reordered rune list", (e) => { e.runes = ["wounding", "greater-frost"]; }],
    ["a fixture that disagrees", (e) => { e.fixture.cost = 1; }],
    ["a wrong cost", (e) => { e.cost = 1; }],
    ["no reviewer", (e) => { delete e.reviewer; }],
  ])("drops an entry with %s", (_label, mutate) => {
    const t = raw();
    mutate(t.entries[0]);
    const r = validateSoulTable(t);
    expect(r.entries).toEqual([]);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("drops a duplicate key and rejects a non-table", () => {
    const t = raw();
    t.entries.push(structuredClone(t.entries[0]));
    expect(validateSoulTable(t).entries).toHaveLength(1);
    expect(validateSoulTable(null).problems).toHaveLength(1);
    expect(validateSoulTable({ entries: "x" }).entries).toEqual([]);
  });
});

describe("the matcher", () => {
  it.each([[false], [true]])("matches the real item (live shape %s) and nothing else", (live) => {
    expect(soulEntryFor(soulItem({ live }), entries)?.key).toBe("consume-soul|obcisidaemon");
    const changed = soulItem({ live });
    changed.system.description.value += "<p>Extra.</p>";
    expect(soulEntryFor(changed, entries)).toBeNull();
    const renamed = soulItem({ live });
    renamed.name = "Consume Souls";
    expect(soulEntryFor(renamed, entries)).toBeNull();
    expect(soulEntryFor(null, entries)).toBeNull();
    expect(soulEntryFor(soulItem({ live }), [])).toBeNull();
  });
  it.each([
    "pathfinder-monster-core-2/ravener.json",
    "blood-lords-bestiary/book-5-a-taste-of-ashes/urbulinex.json",
    "spore-war-bestiary/book-3-a-voice-in-the-blight/the-python.json",
  ])("the Consume Soul of %s is a different text and does not match", (rel) => {
    const other = otherSoul(rel);
    expect(other).toBeTruthy();
    expect(soulEntryFor(other, entries)).toBeNull();
  });
});

describe("the loader", () => {
  beforeEach(() => setSoulTable(null));
  afterEach(() => { setSoulTable(null); vi.restoreAllMocks(); });
  it("loads the shipped table through fetch, and getSoulTable is empty before", async () => {
    expect(getSoulTable()).toEqual([]);
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw() }));
    const loaded = await loadSoulTable();
    expect(loaded).toHaveLength(1);
    expect(getSoulTable()).toHaveLength(1);
    expect(globalThis.fetch.mock.calls[0][0]).toContain("data/npc-consume-soul.json");
  });
  it("never rejects: a failed fetch yields no entries and is not cached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500 }));
    expect(await loadSoulTable()).toEqual([]);
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw() }));
    expect(await loadSoulTable()).toHaveLength(1);
  });
});
