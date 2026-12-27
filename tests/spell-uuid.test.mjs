import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { spellUuidFor, buildSpellUuidMap, resetSpellUuidMap, loadSpellUuidMap, SPELL_UUID_RE } from "../scripts/spell-uuid.mjs";
import { parseSpellEffectEntry } from "../scripts/npc-random-table.mjs";
import { INITIATIVE_SPELL_UUIDS } from "../scripts/npc-initiative-spells.mjs";
import { loadSpellEquivalents, validateSpellEquivalentEntry, loadSpellOutcomeSupport, configureSpellOutcome } from "../scripts/npc-spell-outcome.mjs";

// #2268: every spell uuid the module builds or hardcodes is `Compendium.pf2e.spells-srd.Item.<16-char id>` (Foundry resolves a compendium uuid by document id only, #2088),
// so none of them relies on the slug-index fallback. Shapes: the compendium shape is the pack JSON (`_id`, `name`, `system.slug`); the live shape is what
// `pack.getIndex({ fields: ["system.slug"] })` returns (an index Collection: iterable of `{ _id, name, system: { slug }, uuid }`, not an Array).
const PREFIX = "Compendium.pf2e.spells-srd.Item.";
const have = checkPf2eDataDir().ok;
const SPELLS_DIR = path.join(resolvePf2eDataDir().packsDir, "spells");

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".json") && e.name !== "_folders.json") yield p;
  }
}
const packSpell = (name) => {
  for (const f of walk(SPELLS_DIR)) {
    const j = JSON.parse(readFileSync(f, "utf8"));
    if (j.name === name) return j;
  }
  return null;
};

class IndexCollection {
  constructor(rows) { this.rows = rows; }
  [Symbol.iterator]() { return this.rows[Symbol.iterator](); }
  get size() { return this.rows.length; }
}
const indexRow = (j) => ({ _id: j._id, name: j.name, uuid: `${PREFIX}${j._id}`, system: { slug: j.system?.slug ?? null } });

const CHARM = { _id: "vLA0q0WOK2YPuJs6", name: "Charm", system: { slug: "charm" } };
const MOUNT = { _id: "Aaaaaaaaaaaaaaa1", name: "Marvelous Mount", system: { slug: "marvelous-mount" } };

beforeEach(() => resetSpellUuidMap());
afterEach(() => { delete globalThis.game; delete globalThis.fetch; delete globalThis.fromUuid; });

describe("spellUuidFor (#2268)", () => {
  it("is null before the map is built", () => {
    expect(spellUuidFor("Charm")).toBeNull();
  });
  it("maps a known name, a slug and a differently-cased or hyphenated name to the id-based uuid, from a live-shaped index Collection", () => {
    buildSpellUuidMap(new IndexCollection([CHARM, MOUNT]));
    expect(spellUuidFor("Charm")).toBe(`${PREFIX}vLA0q0WOK2YPuJs6`);
    expect(spellUuidFor("charm")).toBe(`${PREFIX}vLA0q0WOK2YPuJs6`);
    expect(spellUuidFor("CHARM")).toBe(`${PREFIX}vLA0q0WOK2YPuJs6`);
    expect(spellUuidFor("marvelous-mount")).toBe(`${PREFIX}Aaaaaaaaaaaaaaa1`);
    expect(spellUuidFor("Marvelous  Mount")).toBe(`${PREFIX}Aaaaaaaaaaaaaaa1`);
  });
  it("the pack-shaped array builds the same map; an unknown name, an empty value and a row with no valid id give null", () => {
    buildSpellUuidMap([CHARM, { _id: "short", name: "Bad" }, { name: "NoId" }]);
    expect(spellUuidFor("Charm")).toBe(`${PREFIX}vLA0q0WOK2YPuJs6`);
    expect(spellUuidFor("Not A Spell")).toBeNull();
    expect(spellUuidFor("")).toBeNull();
    expect(spellUuidFor(undefined)).toBeNull();
    expect(spellUuidFor("Bad")).toBeNull();
  });
  it("a name two different ids share is never guessed at", () => {
    buildSpellUuidMap([CHARM, { _id: "Bbbbbbbbbbbbbbb2", name: "Charm", system: { slug: "charm" } }]);
    expect(spellUuidFor("Charm")).toBeNull();
  });
  it("loadSpellUuidMap reads the pack index once and never throws", async () => {
    const getIndex = vi.fn(async () => new IndexCollection([CHARM]));
    await loadSpellUuidMap({ getIndex });
    expect(getIndex).toHaveBeenCalledWith({ fields: ["system.slug"] });
    expect(spellUuidFor("Charm")).toBe(`${PREFIX}vLA0q0WOK2YPuJs6`);
    resetSpellUuidMap();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(loadSpellUuidMap({ getIndex: async () => { throw new Error("offline"); } })).resolves.toBeUndefined();
    expect(spellUuidFor("Charm")).toBeNull();
  });
});

describe("parseSpellEffectEntry gives an id-based spellUuid (#2268)", () => {
  const nameLink = '<li>takes the effects of the @UUID[Compendium.pf2e.spells-srd.Item.Charm]{Charm} spell</li>';
  const idLink = '<li>takes the effects of the @UUID[Compendium.pf2e.spells-srd.Item.vLA0q0WOK2YPuJs6]{Charm} spell</li>';
  it("a name-style link becomes the id-based uuid once the map is built", () => {
    buildSpellUuidMap([CHARM]);
    expect(parseSpellEffectEntry(nameLink)).toMatchObject({ spellName: "Charm", slug: "charm", spellUuid: `${PREFIX}vLA0q0WOK2YPuJs6` });
  });
  it("an id-style link passes through unchanged (the link is already right)", () => {
    buildSpellUuidMap([CHARM]);
    expect(parseSpellEffectEntry(idLink)).toMatchObject({ spellName: "Charm", slug: "charm", spellUuid: `${PREFIX}vLA0q0WOK2YPuJs6` });
    resetSpellUuidMap();
    expect(parseSpellEffectEntry(idLink).spellUuid).toBe(`${PREFIX}vLA0q0WOK2YPuJs6`);
  });
  it("an id link is never re-mapped through its label's name (the link's own id wins even when the map names another id)", () => {
    buildSpellUuidMap([CHARM]);
    expect(parseSpellEffectEntry('<li>takes the effects of the @UUID[Compendium.pf2e.spells-srd.Item.Bbbbbbbbbbbbbbb2]{Charm} spell</li>').spellUuid).toBe(`${PREFIX}Bbbbbbbbbbbbbbb2`);
  });
  it("an unknown name keeps today's name-style uuid and stays unresolvable (the slug-index fallback is the safety net); before the map is built the name is kept", () => {
    buildSpellUuidMap([CHARM]);
    const unknown = parseSpellEffectEntry('<li>takes the effects of the @UUID[Compendium.pf2e.spells-srd.Item.Nonesuch Spell]{Nonesuch Spell} spell</li>');
    expect(unknown.spellUuid).toBe(`${PREFIX}Nonesuch Spell`);
    expect(unknown.resolvable).toBe(false);
    resetSpellUuidMap();
    expect(parseSpellEffectEntry(nameLink).spellUuid).toBe(`${PREFIX}Charm`);
  });
});

describe("the equivalents rows carry a whole-string spellUuid (#2268)", () => {
  const table = JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8"));
  it("every shipped row has an id-based spellUuid", () => {
    expect(table.entries.length).toBeGreaterThan(0);
    for (const e of table.entries) expect(e.spellUuid, e.slug).toMatch(SPELL_UUID_RE);
    expect(loadSpellEquivalents(table)).toHaveLength(table.entries.length);
  });
  it.skipIf(!have)("each spellUuid is the real id of the spell of its name in the pinned pack", () => {
    for (const e of table.entries) expect(e.spellUuid, e.slug).toBe(`${PREFIX}${packSpell(e.name)._id}`);
  });
  it("the loader rejects a row whose spellUuid is missing or not an id-based spells-srd uuid", () => {
    const good = table.entries[0];
    expect(validateSpellEquivalentEntry(good)).toEqual([]);
    for (const bad of [undefined, "", "Compendium.pf2e.spells-srd.Item.Charm", "Compendium.pf2e.conditionitems.Item.vLA0q0WOK2YPuJs6", "vLA0q0WOK2YPuJs6"]) {
      const row = { ...good, spellUuid: bad };
      if (bad === undefined) delete row.spellUuid;
      expect(validateSpellEquivalentEntry(row).join("|"), String(bad)).toMatch(/spellUuid/);
    }
  });
  it("loadSpellOutcomeSupport warms with each row's spellUuid (what fromUuid receives is the id, never the name)", async () => {
    const seen = [];
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => table }));
    globalThis.fromUuid = vi.fn(async (uuid) => { seen.push(uuid); return null; });
    globalThis.game = { packs: new Map() };
    await loadSpellOutcomeSupport({ parse: () => null });
    configureSpellOutcome({ equivalents: [] });
    expect(seen.sort()).toEqual(table.entries.map((e) => e.spellUuid).sort());
  });
  it("loadSpellOutcomeSupport builds the name-to-id map from the spells-srd index at ready", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => table }));
    globalThis.fromUuid = vi.fn(async () => null);
    const getIndex = vi.fn(async () => new IndexCollection([CHARM]));
    globalThis.game = { packs: new Map([["pf2e.spells-srd", { getIndex }]]) };
    await loadSpellOutcomeSupport({ parse: () => null });
    configureSpellOutcome({ equivalents: [] });
    expect(spellUuidFor("Charm")).toBe(`${PREFIX}vLA0q0WOK2YPuJs6`);
  });
});

describe("the Calm initiative constant is an id (#2268)", () => {
  it("INITIATIVE_SPELL_UUIDS.calm is a whole-string id-based uuid", () => {
    expect(INITIATIVE_SPELL_UUIDS.calm).toMatch(SPELL_UUID_RE);
  });
  it.skipIf(!have)("and it is the real id of Calm in the pinned pack", () => {
    expect(INITIATIVE_SPELL_UUIDS.calm).toBe(`${PREFIX}${packSpell("Calm")._id}`);
  });
});

describe.skipIf(!have)("against the whole real spell pack", () => {
  it("every spell of the pack maps by name to its own id-based uuid (the compendium shape and the live-shaped index agree)", () => {
    const rows = [...walk(SPELLS_DIR)].map((f) => JSON.parse(readFileSync(f, "utf8"))).filter((j) => j._id && j.name);
    expect(rows.length).toBeGreaterThan(500);
    buildSpellUuidMap(new IndexCollection(rows.map(indexRow)));
    const byName = new Map();
    for (const j of rows) byName.set(j.name, [...(byName.get(j.name) ?? []), j._id]);
    for (const [name, ids] of byName) if (ids.length === 1) expect(spellUuidFor(name), name).toBe(`${PREFIX}${ids[0]}`);
  });
});
