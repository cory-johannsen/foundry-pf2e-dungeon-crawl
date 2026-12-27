import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { isDebuffSpellInScope } from "../scripts/combat-primitives.mjs";
import { loadSpellNeverOffered, getSpellNeverOffered, setSpellNeverOffered, isNeverOffered, validateNeverOfferedTable } from "../scripts/spell-never-offered.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { packSpellsByName } from "./helpers/debuff-spell-row-expectations.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #3924: the reviewed never-offered record (data/spell-never-offered.json): single-target save spells the scope check accepts whose main effect is not a
// condition the module can apply. The scope check (isDebuffSpellInScope, sync) reads it by name AND descriptionHash, so a changed pack text reopens the spell.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = () => load("data/spell-never-offered.json");
const PACK = checkPf2eDataDir().ok;
const NAMES = ["Wilding Word", "Root in Place", "Cursed Metamorphosis", "Amalgamizing Leap", "Albatross Curse", "Charitable Urge", "Tanglecurse", "Divinity Leech", "Achaekek's Clutch", "Temporal Distortion", "Mask of Terror"];
// A live-shaped spell item: an NPC's spellcasting entry holds the pack item's source system (text, area, target, save, damage, time).
const live = (name) => { const s = packSpellsByName().get(name); return { id: s._id, name: s.name, slug: s.system.slug ?? name.toLowerCase(), system: structuredClone(s.system) }; };

let saved;
beforeEach(() => { saved = getSpellNeverOffered(); setSpellNeverOffered(null); });
afterEach(() => { setSpellNeverOffered(saved.length ? saved : null); vi.restoreAllMocks(); });

describe("the shipped never-offered table (#3924)", () => {
  it("validates in the module's validator and the JSON schema, with the 11 reviewed spells", () => {
    const raw = RAW();
    expect(validateNeverOfferedTable(raw)).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/spell-never-offered.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(raw.entries.map((e) => e.name)).toEqual(NAMES);
    for (const e of raw.entries) expect(e.reason.length, e.name).toBeGreaterThan(20);
  });
  it.skipIf(!PACK)("every row is pinned to the pack: the hash of the text, the pack id in the uuid, and the spell is in scope today", () => {
    for (const e of RAW().entries) {
      const s = packSpellsByName().get(e.name);
      expect(e.descriptionHash, e.name).toBe(descriptionHash(s.system.description.value));
      expect(e.spellUuid, e.name).toBe(`Compendium.pf2e.spells-srd.Item.${s._id}`);
      expect(isDebuffSpellInScope(s), `${e.name} passes the scope check`).toBe(true);
    }
  });
});

describe("validateNeverOfferedTable and loadSpellNeverOffered (#3924)", () => {
  const good = () => structuredClone(RAW().entries[0]);
  const bad = (mutate) => { const e = good(); mutate(e); return validateNeverOfferedTable({ version: 1, entries: [e] }).join("|"); };
  it("rejects a bad hash, uuid, name, reason, reviewer or an unknown field, and a table with no entries", () => {
    expect(bad((e) => { e.descriptionHash = "xyz"; })).toMatch(/descriptionHash/);
    expect(bad((e) => { e.spellUuid = "Compendium.pf2e.spells-srd.Item.x"; })).toMatch(/spellUuid/);
    expect(bad((e) => { e.name = ""; })).toMatch(/name/);
    expect(bad((e) => { e.reason = ""; })).toMatch(/reason/);
    expect(bad((e) => { e.reviewer = ""; })).toMatch(/reviewer/);
    expect(bad((e) => { e.extra = 1; })).toMatch(/extra/);
    expect(validateNeverOfferedTable({ version: 1 }).join("|")).toMatch(/entries/);
    expect(validateNeverOfferedTable(null).join("|")).toMatch(/object/);
    expect(validateNeverOfferedTable({ version: 1, entries: [good(), good()] }).join("|")).toMatch(/duplicate/);
  });
  it("keeps the valid rows, drops a bad one with a logged problem, and caches the table", async () => {
    const log = [];
    const rows = await loadSpellNeverOffered(async () => ({ version: 1, entries: [good(), { ...RAW().entries[1], descriptionHash: "nope" }] }), { log: (m) => log.push(m), fresh: true });
    expect(rows.map((r) => r.name)).toEqual(["Wilding Word"]);
    expect(log.join("|")).toMatch(/Root in Place/);
    expect(getSpellNeverOffered()).toBe(rows);
    expect(await loadSpellNeverOffered(async () => { throw new Error("not called"); })).toBe(rows);
  });
  it("never rejects: a failed fetch, a bad body or a non-ok response yields [] and is not cached", async () => {
    expect(await loadSpellNeverOffered(async () => { throw new Error("offline"); }, { log: () => {}, fresh: true })).toEqual([]);
    expect(await loadSpellNeverOffered(async () => ({ nope: 1 }), { log: () => {}, fresh: true })).toEqual([]);
    expect(getSpellNeverOffered()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(loadSpellNeverOffered(undefined, { fresh: true })).resolves.toEqual([]);
    vi.unstubAllGlobals();
  });
  it("with no argument it reads the shipped file by the module's own path", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => RAW() }));
    vi.stubGlobal("fetch", fetchMock);
    const rows = await loadSpellNeverOffered(undefined, { fresh: true });
    vi.unstubAllGlobals();
    expect(fetchMock).toHaveBeenCalledWith("modules/pf2e-dungeon-crawl/data/spell-never-offered.json");
    expect(rows).toHaveLength(11);
  });
});

describe.skipIf(!PACK)("isNeverOffered and the scope check (#3924)", () => {
  const withTable = () => setSpellNeverOffered(RAW().entries);
  it("an unloaded table changes nothing: every never-offered spell is still in scope", () => {
    expect(getSpellNeverOffered()).toEqual([]);
    for (const n of NAMES) { expect(isNeverOffered(live(n)), n).toBe(false); expect(isDebuffSpellInScope(live(n)), n).toBe(true); }
  });
  it("a loaded table takes each of the 11 out of scope, for a live-shaped spell item as for the pack item", () => {
    withTable();
    for (const n of NAMES) {
      expect(isNeverOffered(live(n)), n).toBe(true);
      expect(isDebuffSpellInScope(live(n)), n).toBe(false);
      expect(isDebuffSpellInScope(packSpellsByName().get(n)), n).toBe(false);
    }
  });
  it("a changed pack text reopens the spell (name matches, hash does not)", () => {
    withTable();
    const s = live("Wilding Word");
    s.system.description.value = `${s.system.description.value}<p>edited</p>`;
    expect(isNeverOffered(s)).toBe(false);
    expect(isDebuffSpellInScope(s)).toBe(true);
  });
  it("a renamed spell, a spell with no text and a missing spell are not never-offered", () => {
    withTable();
    expect(isNeverOffered({ ...live("Wilding Word"), name: "Wilding Word II" })).toBe(false);
    expect(isNeverOffered({ name: "Wilding Word", system: {} })).toBe(false);
    expect(isNeverOffered(null)).toBe(false);
    expect(isNeverOffered(undefined)).toBe(false);
  });
  it("the hash function is a seam: isNeverOffered(spell, hashOf) compares hashOf's result", () => {
    withTable();
    const s = live("Wilding Word");
    expect(isNeverOffered(s, () => "000000000000aa")).toBe(false);
    expect(isNeverOffered(s, () => RAW().entries[0].descriptionHash)).toBe(true);
  });
  it("the spells that are not in the record stay in scope (Befuddle, Fear, Paralyze, Enfeeble, a reviewed row spell such as Mind Games)", () => {
    withTable();
    for (const n of ["Befuddle", "Fear", "Paralyze", "Enfeeble", "Mind Games", "Hollow Heart", "Magical Fetters"]) expect(isDebuffSpellInScope(live(n)), n).toBe(true);
  });
  it("isDebuffSpellInScope keeps ONE parameter, so Array.filter's index and array arguments reach nothing", () => {
    expect(isDebuffSpellInScope.length).toBe(1);
    withTable();
    expect([live("Befuddle"), live("Wilding Word"), live("Mind Games")].filter(isDebuffSpellInScope).map((s) => s.name)).toEqual(["Befuddle", "Mind Games"]);
  });
});

describe("the wiring (#3924)", () => {
  const src = (rel) => readScriptText(new URL(`../${rel}`, import.meta.url), "utf8");
  it("the scope check's first line is the never-offered check, behind one import", () => {
    const prim = src("scripts/combat-primitives.mjs");
    expect(prim.split("\n").filter((l) => /isNeverOffered/.test(l))).toEqual([
      'import { isNeverOffered } from "./spell-never-offered.mjs"; // #3924',
      "  if (isNeverOffered(spell)) return false; // #3924: a reviewed never-offered spell (data/spell-never-offered.json); a changed text reopens it",
    ]);
    const start = prim.indexOf("export function isDebuffSpellInScope(spell) {");
    expect(start).toBeGreaterThan(-1);
    expect(prim.slice(start).split("\n")[1]).toBe("  if (isNeverOffered(spell)) return false; // #3924: a reviewed never-offered spell (data/spell-never-offered.json); a changed text reopens it");
  });
  it("module.mjs loads the table on ready with one line, next to the fire table's, and registers nothing at load that reads game", () => {
    const mod = src("scripts/module.mjs").split("\n");
    expect(mod.filter((l) => /loadSpellNeverOffered/.test(l))).toEqual([
      'import { loadSpellNeverOffered } from "./spell-never-offered.mjs"; // #3924',
      'Hooks.once("ready", () => loadSpellNeverOffered()); // #3924: the reviewed spells an NPC caster is never offered',
    ]);
  });
  it("dungeon-combat.mjs hands the scope check the spell and nothing else", () => {
    expect(src("scripts/dungeon-combat.mjs").split("\n").filter((l) => l === "        .filter(isDebuffSpellInScope)")).toHaveLength(1);
  });
  it("the leaf imports only npc-prose-table.mjs (no import cycle)", () => {
    const leaf = src("scripts/spell-never-offered.mjs");
    expect([...leaf.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1])).toEqual(["./npc-prose-table.mjs"]);
  });
});
