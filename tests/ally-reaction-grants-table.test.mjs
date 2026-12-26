import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateGrantTable, grantEntryFor, setGrantTable, getGrantTable, loadGrantTable, ALLY_REACTION_GRANT_FAMILY } from "../scripts/ally-reaction-grants.mjs";
import { SLICE, TEXTS, grantItem } from "./helpers/ally-reaction-grants-fixture.mjs";

// #1949: the reviewed ally reaction-grant table (I Am the Law!, Bark Orders), pinned per item by descriptionHash, against the real pf2e 8.7.2 items
// (tests/fixtures/npc-ally-reaction-grants-slice.json: the Grand Inquisitor, Laslunn and the Kholo Sergeant; the Hold Sergeant's and Chief Sootscale's
// Bark Orders are different, status-bonus texts and match nothing here).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = () => load("data/npc-ally-reaction-grants.json");
const schema = load("data/schema/npc-ally-reaction-grants.schema.json");
const { entries, problems } = validateGrantTable(raw());
afterEach(() => { setGrantTable(null); vi.restoreAllMocks(); });

describe("the real items", () => {
  it.each(Object.entries(TEXTS))("%s: %s hashes to the pinned value and has the pinned action count and the auditory linguistic traits", (which, t) => {
    const item = grantItem(which);
    expect(item.name).toBe(t.name);
    expect(descriptionHash(item.system.description.value)).toBe(t.hash);
    expect(item.system.actions.value).toBe(t.actions);
    expect(item.system.traits.value).toEqual(["auditory", "linguistic"]);
  });
  it("the slice keeps the two other Bark Orders texts apart: status-bonus buffs with their own hashes", () => {
    expect(SLICE.notReactionGrants.map((f) => [f.actors[0], f.descriptionHash])).toEqual([["Chief Sootscale", "1e2f748626ee49"], ["Hold Sergeant", "09a4633fae5bf2"]]);
    for (const f of SLICE.notReactionGrants) expect(grantEntryFor(f.item, entries), f.actors[0]).toBeNull();
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, with the four distinct texts (#3735: Dance, Puppets, Dance! is the fourth)", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw()), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(4);
    expect(new Set(entries.map((e) => e.key)).size).toBe(4);
    expect(ALLY_REACTION_GRANT_FAMILY).toBe("allyReactionGrant");
  });
  it("I Am the Law! is a 2-action Strike for up to three allies within 60 feet with a +2 status bonus; each Bark Orders is a 1-action Step", () => {
    const byHash = (h) => entries.find((e) => e.descriptionHash === h);
    expect(byHash(TEXTS.law.hash)).toMatchObject({ name: "I Am the Law!", cost: 2, kind: "strike", maxAllies: 3, rangeFeet: 60, hears: true, statusBonus: 2 });
    for (const which of ["laslunn", "kholo"]) {
      const e = byHash(TEXTS[which].hash);
      expect(e, which).toMatchObject({ name: "Bark Orders", cost: 1, kind: "step", rangeFeet: null, hears: true, statusBonus: null });
      expect(e).not.toHaveProperty("maxAllies");
    }
  });
  it("each entry has an ally-reaction|<slug> key, a reviewer that names what was read and a fixture equal to { name, cost, descriptionHash }", () => {
    expect(entries).toHaveLength(4);
    for (const e of entries) {
      expect(e.key).toMatch(/^ally-reaction\|[a-z0-9-]+$/);
      expect(e.reviewer.length).toBeGreaterThan(40);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
    expect(entries.find((e) => e.name === "I Am the Law!").reviewer).toMatch(/Grapple and Trip/); // the completeness rule: the missing part is listed
  });
});

describe("grantEntryFor", () => {
  it.each(Object.keys(TEXTS).flatMap((w) => [[w, false], [w, true]]))("%s matches its own entry (live shape %s)", (which, live) => {
    expect(grantEntryFor(grantItem(which, { live }), entries)?.descriptionHash).toBe(TEXTS[which].hash);
  });
  it("matches the live compiled shape, where the effect link is written by id", () => {
    const item = grantItem("law", { live: true });
    item.system.description.value = item.system.description.value.replace("@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: I Am the Law!]", "@UUID[Compendium.pf2e.bestiary-effects.Item.y3D02GsvQHveTnuz]{Effect: I Am the Law!}");
    expect(grantEntryFor(item, entries)?.kind).toBe("strike");
  });
  it("a changed text, a swapped hash (the other Bark Orders) or a corrected name matches nothing", () => {
    const changed = grantItem("law");
    changed.system.description.value = changed.system.description.value.replace("Up to three", "Up to four");
    expect(grantEntryFor(changed, entries)).toBeNull();
    const renamed = grantItem("laslunn");
    renamed.name = "Bark Order";
    expect(grantEntryFor(renamed, entries)).toBeNull();
    const kholoText = grantItem("kholo");
    expect(grantEntryFor(kholoText, entries)?.key).not.toBe(grantEntryFor(grantItem("laslunn"), entries)?.key);
  });
  it("is null for no item, an empty table and a table the module has not loaded", () => {
    expect(grantEntryFor(null, entries)).toBeNull();
    expect(grantEntryFor(grantItem("law"), [])).toBeNull();
    setGrantTable(null);
    expect(grantEntryFor(grantItem("law"))).toBeNull();
    setGrantTable(entries);
    expect(getGrantTable()).toBe(entries);
    expect(grantEntryFor(grantItem("law"))?.kind).toBe("strike");
  });
});

describe("validateGrantTable", () => {
  const good = () => structuredClone(raw());
  const problemsOf = (mutate, which = 0) => { const t = good(); mutate(t.entries[which]); return validateGrantTable(t).problems.join("\n"); };
  it("accepts the shipped table", () => expect(validateGrantTable(good()).problems).toEqual([]));
  it("rejects an unknown field, a bad key, a bad hash and a fixture that disagrees", () => {
    expect(problemsOf((e) => { e.surprise = 1; })).toMatch(/unknown field surprise/);
    expect(problemsOf((e) => { e.key = "ally-reaction|Bad Key"; })).toMatch(/key must be ally-reaction\|<slug>/);
    expect(problemsOf((e) => { e.descriptionHash = "xyz"; })).toMatch(/14 hex/);
    expect(problemsOf((e) => { e.fixture.cost = 3; })).toMatch(/fixture must be/);
    expect(problemsOf((e) => { e.reviewer = ""; })).toMatch(/reviewer required/);
  });
  it("rejects a strike entry without a 1-3 cap, a 60-foot range or a status bonus, and a step entry with any of them", () => {
    expect(problemsOf((e) => { delete e.maxAllies; })).toMatch(/maxAllies/);
    expect(problemsOf((e) => { e.maxAllies = 4; })).toMatch(/maxAllies/);
    expect(problemsOf((e) => { e.rangeFeet = null; })).toMatch(/rangeFeet/);
    expect(problemsOf((e) => { e.statusBonus = null; })).toMatch(/statusBonus/);
    expect(problemsOf((e) => { e.kind = "dance"; })).toMatch(/kind must be/);
    expect(problemsOf((e) => { e.maxAllies = 3; }, 1)).toMatch(/maxAllies/);
    expect(problemsOf((e) => { e.rangeFeet = 60; }, 1)).toMatch(/rangeFeet/);
    expect(problemsOf((e) => { e.statusBonus = 2; }, 1)).toMatch(/statusBonus/);
    expect(problemsOf((e) => { e.hears = "yes"; })).toMatch(/hears must be a boolean/);
    expect(problemsOf((e) => { e.cost = 0; })).toMatch(/cost/);
  });
  it("drops a duplicate key or a duplicate name and hash, and keeps the rest", () => {
    const t = good();
    t.entries.push(structuredClone(t.entries[0]));
    const v = validateGrantTable(t);
    expect(v.problems.join()).toMatch(/duplicate key/);
    expect(v.entries).toHaveLength(4);
    expect(validateGrantTable({}).problems).toHaveLength(1);
  });
  it("the JSON schema rejects the same shapes", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const mutated = (mutate, which = 0) => { const t = good(); mutate(t.entries[which]); return validate(t); };
    expect(mutated(() => {})).toBe(true);
    expect(mutated((e) => { delete e.maxAllies; })).toBe(false);
    expect(mutated((e) => { e.maxAllies = 4; })).toBe(false);
    expect(mutated((e) => { e.maxAllies = 3; }, 1)).toBe(false);
    expect(mutated((e) => { e.rangeFeet = 60; }, 1)).toBe(false);
    expect(mutated((e) => { e.statusBonus = 2; }, 1)).toBe(false);
    expect(mutated((e) => { e.surprise = 1; })).toBe(false);
    expect(mutated((e) => { e.noLanguageCheck = true; })).toBe(false); // #3735: a strike entry stays strict
    expect(mutated((e) => { e.noLanguageCheck = true; }, 1)).toBe(false); // and so does a step entry
  });
});

describe("loadGrantTable", () => {
  beforeEach(() => setGrantTable(null));
  it("loads and validates the shipped file once, and a bad entry is logged and dropped", async () => {
    const t = good2();
    t.entries[0].descriptionHash = "nope";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => t }));
    const loaded = await loadGrantTable();
    expect(loaded).toHaveLength(3);
    expect(err).toHaveBeenCalled();
    await loadGrantTable();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch.mock.calls[0][0]).toBe("modules/pf2e-dungeon-crawl/data/npc-ally-reaction-grants.json");
  });
  it("a failed fetch yields no entries and is not cached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    expect(await loadGrantTable()).toEqual([]);
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw() }));
    expect(await loadGrantTable()).toHaveLength(4);
  });
});
function good2() { return structuredClone(raw()); }
