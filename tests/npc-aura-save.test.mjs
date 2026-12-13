import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateAuraSaveTable, loadAuraSaveTable, getAuraSaveTable, setAuraSaveTable, matchAuraSaveEntry,
  creatureAllowed, auraOn, inAura, shouldRun, recordStamp,
} from "../scripts/npc-aura-save.mjs";
import { DEATH_GAZE_FAMILY, PARALYZING_GAZE_FAMILY } from "../scripts/npc-aura-linked-abilities.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2145: the reviewed aura-own-save table and its pure rules.
const raw = JSON.parse(readFileSync(new URL("../data/npc-aura-save-table.json", import.meta.url), "utf8"));
const { entries } = validateAuraSaveTable(raw);
const byKey = (k) => entries.find((e) => e.key === k);
const data = checkPf2eDataDir();
const REAL = [
  ["solar-flare|anguished-flame", "Solar Flare", "anguished-flame", "01d3b9052e1f21"],
  ["death-stealing-gaze|vrolikai", "Death-Stealing Gaze", "vrolikai", "0480112c188577"],
  ["paralyzing-gaze|hatched-shemhazian", "Paralyzing Gaze", "hatched-shemhazian", "0776a3cc9f95ce"],
];
const PACK_OF = {
  "anguished-flame": "pathfinder-monster-core-2", vrolikai: "pathfinder-monster-core", shemhazian: "pathfinder-monster-core", nabasu: "pathfinder-bestiary-2",
  "anguished-hellfire": "hells-destiny-bestiary", "hatched-shemhazian": "pfs-season-6-bestiary/6-19", "the-inkmaster": "agents-of-edgewatch-bestiary/book-5-belly-of-the-black-whale",
};
const realItem = (slug, name) => JSON.parse(readFileSync(`${data.packsDir}/${PACK_OF[slug]}/${slug}.json`, "utf8")).items.find((i) => i.name === name);
const item = (name, html) => ({ name, type: "action", system: { description: { value: html } } });

describe("the shipped table", () => {
  it("validates with no problems and holds the three reviewed rows", () => {
    expect(validateAuraSaveTable(raw).problems).toEqual([]);
    expect(entries.map((e) => e.key)).toEqual(REAL.map((r) => r[0]));
  });
  it("each row's own fixture pins its name and hash", () => {
    for (const e of entries) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it("carries the reviewed numbers", () => {
    expect(byKey("solar-flare|anguished-flame")).toMatchObject({ radiusFeet: 30, save: { stat: "fortitude", dc: 33, basic: true }, damage: { formula: "2d6", type: "fire" }, toggle: { domain: "all", option: "solar-flare" }, creatureFilter: null });
    expect(byKey("death-stealing-gaze|vrolikai")).toMatchObject({ save: { dc: 38, basic: false }, damage: null, toggle: null, creatureFilter: { excludeTrait: "demon" } });
    expect(byKey("paralyzing-gaze|hatched-shemhazian")).toMatchObject({ save: { dc: 31, basic: false }, creatureFilter: { excludeTrait: "demon" } });
    expect(byKey("paralyzing-gaze|hatched-shemhazian").degrees.criticalFailure.map((c) => c.slug)).toEqual(["slowed", "paralyzed"]);
    expect(byKey("paralyzing-gaze|hatched-shemhazian").degrees.failure.map((c) => c.slug)).toEqual(["slowed"]);
  });
  it("every sourceFamily is the one Focused Gaze and the gaze entries read, or the new solarFlare", () => {
    const fam = new Set(entries.flatMap((e) => Object.values(e.degrees).flat().map((c) => c.sourceFamily)));
    expect([...fam].sort()).toEqual([DEATH_GAZE_FAMILY, PARALYZING_GAZE_FAMILY, "solarFlare"].sort());
  });
  it.skipIf(data.missing)("each row matches exactly its own real compendium text, and none of the left-out variants", () => {
    for (const [key, name, slug, hash] of REAL) {
      const real = realItem(slug, name);
      expect(real, slug).toBeTruthy();
      expect(descriptionHash(real.system.description.value), slug).toBe(hash);
      expect(matchAuraSaveEntry(entries, real)?.key, slug).toBe(key);
    }
    for (const [slug, name] of [["anguished-hellfire", "Solar Flare"], ["nabasu", "Death-Stealing Gaze"], ["shemhazian", "Paralyzing Gaze"], ["the-inkmaster", "Paralyzing Gaze"]]) {
      const real = realItem(slug, name);
      if (real) expect(matchAuraSaveEntry(entries, real), slug).toBeNull();
    }
  });
});

describe("validateAuraSaveTable", () => {
  const good = () => structuredClone(entries[0]);
  it("drops a bad row with a problem and keeps the rest", () => {
    const bad = { ...good(), key: "bad", save: { stat: "dexterity", dc: 10, basic: true } };
    const r = validateAuraSaveTable({ entries: [bad, good()] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems[0]).toMatch(/save/);
  });
  it.each([
    ["a radius of zero", (e) => { e.radiusFeet = 0; }],
    ["no reviewer", (e) => { delete e.reviewer; }],
    ["a malformed hash", (e) => { e.descriptionHash = "zz"; }],
    ["a condition without a slug", (e) => { e.degrees.failure = [{ value: 1 }]; }],
    ["an unknown condition", (e) => { e.degrees.failure = [{ slug: "bogus", value: null, sourceFamily: "x" }]; }],
    ["a condition without a sourceFamily", (e) => { e.degrees.failure = [{ slug: "dazzled", value: null, until: "endOfNextTurn" }]; }],
    ["an unknown until", (e) => { e.degrees.failure = [{ slug: "dazzled", value: null, until: "never", sourceFamily: "x" }]; }],
    ["damage without a formula", (e) => { e.damage = { type: "fire" }; }],
    ["a fixture that disagrees with the row", (e) => { e.fixture.descriptionHash = "00000000000000"; }],
    ["a timing other than endTurn", (e) => { e.timing = "enter"; }],
  ])("rejects a row with %s", (_why, mutate) => {
    const e = good();
    mutate(e);
    expect(validateAuraSaveTable({ entries: [e] }).entries).toEqual([]);
  });
  it("rejects a duplicate and a non-table", () => {
    expect(validateAuraSaveTable({ entries: [good(), good()] }).entries).toHaveLength(1);
    expect(validateAuraSaveTable(null).entries).toEqual([]);
    expect(validateAuraSaveTable({}).problems).toHaveLength(1);
  });
});

describe("matchAuraSaveEntry", () => {
  const html = "<p>text</p>";
  const row = { ...structuredClone(entries[0]), descriptionHash: descriptionHash(html) };
  it("matches by name and hash, and by nothing else", () => {
    expect(matchAuraSaveEntry([row], item("Solar Flare", html))).toBe(row);
    expect(matchAuraSaveEntry([row], item("Solar Flare", "<p>changed</p>"))).toBeNull();
    expect(matchAuraSaveEntry([row], item("Other", html))).toBeNull();
    expect(matchAuraSaveEntry([row], null)).toBeNull();
    expect(matchAuraSaveEntry(null, item("Solar Flare", html))).toBeNull();
  });
});

describe("creatureAllowed", () => {
  const gaze = byKey("death-stealing-gaze|vrolikai");
  const flare = byKey("solar-flare|anguished-flame");
  const setTraits = (...t) => ({ traits: new Set(t), system: { traits: { value: t } } });
  const arrayOnly = (...t) => ({ system: { traits: { value: t } } });
  it("a demon is skipped by the gazes, in both live shapes (a Set, and only system.traits.value)", () => {
    expect(creatureAllowed(gaze, setTraits("demon", "fiend"))).toBe(false);
    expect(creatureAllowed(gaze, arrayOnly("demon"))).toBe(false);
    expect(creatureAllowed(gaze, setTraits("humanoid"))).toBe(true);
    expect(creatureAllowed(gaze, arrayOnly("humanoid"))).toBe(true);
  });
  it("Solar Flare has no filter and affects a demon", () => {
    expect(creatureAllowed(flare, setTraits("demon"))).toBe(true);
  });
  it("an actor with no readable traits is allowed by an exclude filter", () => {
    expect(creatureAllowed(gaze, {})).toBe(true);
    expect(creatureAllowed(gaze, null)).toBe(false);
  });
});

describe("auraOn", () => {
  const flare = byKey("solar-flare|anguished-flame");
  it("reads the live roll option: on, off, and a row with no toggle is always on", () => {
    expect(auraOn(flare, { rollOptions: { all: { "solar-flare": true } } })).toBe(true);
    expect(auraOn(flare, { rollOptions: { all: { "solar-flare": false } } })).toBe(false);
    expect(auraOn(byKey("death-stealing-gaze|vrolikai"), { rollOptions: {} })).toBe(true);
  });
  it("falls back to the rule's own value, and an unreadable toggle counts as off", () => {
    expect(auraOn(flare, { rollOptions: {}, rules: [{ key: "RollOption", option: "solar-flare", value: true }] })).toBe(true);
    expect(auraOn(flare, { rollOptions: {}, rules: [{ key: "RollOption", option: "solar-flare", value: false }] })).toBe(false);
    expect(auraOn(flare, {})).toBe(false);
    expect(auraOn(flare, null)).toBe(false);
  });
});

describe("inAura", () => {
  const e = byKey("solar-flare|anguished-flame");
  it("is inclusive at the radius and false one square beyond", () => {
    expect(inAura(30, e)).toBe(true);
    expect(inAura(25, e)).toBe(true);
    expect(inAura(35, e)).toBe(false);
    expect(inAura(NaN, e)).toBe(false);
  });
});

describe("once per bearer, creature and turn end", () => {
  const key = { round: 2, turn: 3, creatureId: "c1", bearerId: "b1" };
  it("the same stamp blocks, a new turn, creature or bearer does not", () => {
    const stamps = recordStamp([], key);
    expect(shouldRun({ stamps, ...key })).toBe(false);
    expect(shouldRun({ stamps, ...key, turn: 4 })).toBe(true);
    expect(shouldRun({ stamps, ...key, creatureId: "c2" })).toBe(true);
    expect(shouldRun({ stamps, ...key, bearerId: "b2" })).toBe(true);
    expect(shouldRun({ stamps: undefined, ...key })).toBe(true);
  });
  it("recording drops the stamps of older rounds and keeps this round's", () => {
    let stamps = recordStamp([], { ...key, round: 1 });
    stamps = recordStamp(stamps, key);
    stamps = recordStamp(stamps, { ...key, bearerId: "b2" });
    expect(stamps).toHaveLength(2);
    expect(stamps.every((s) => s.startsWith("2:"))).toBe(true);
    expect(recordStamp(stamps, key)).toHaveLength(2);
  });
});

describe("loadAuraSaveTable", () => {
  afterEach(() => { vi.unstubAllGlobals(); setAuraSaveTable(null); });
  it("loads and validates the shipped file, and is empty before", async () => {
    expect(getAuraSaveTable()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => raw })));
    expect(await loadAuraSaveTable()).toHaveLength(3);
    expect(getAuraSaveTable()).toHaveLength(3);
  });
  it("never rejects: a failed load leaves the table empty and is logged", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await loadAuraSaveTable()).toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });
});
