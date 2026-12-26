import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateCostScaledTable, loadCostScaledTable, getCostScaledTable, setCostScaledTable, costScaledEntryFor, costScaledOffers, describeCostScaledOffer,
  usedThisRound, stampRound,
} from "../scripts/npc-cost-scaled-area-save.mjs";

// #2230: the reviewed cost-scaled area save table (Mandible Frenzy), pinned by descriptionHash against the real pf2e 8.7.2 items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-cost-scaled-area-save-slice.json").entries;
const raw = load("data/npc-cost-scaled-area-saves.json");
const schema = load("data/schema/npc-cost-scaled-area-saves.schema.json");
const { entries, problems } = validateCostScaledTable(raw);

const ANT = slice.find((f) => f.actor === "Giant Ant Army");
const ZECUI = slice.find((f) => f.actor === "Zecui Horde");
const ARMY_ENTRY = { name: "Mandible Frenzy", descriptionHash: "112dcb2de30053", emanationFeet: 5, save: "reflex", dc: 22, costs: [
  { actions: 1, formula: "1d8", type: "slashing", recordsFailures: true },
  { actions: 2, formula: "2d8+6", type: "slashing", recordsFailures: true },
  { actions: 3, formula: "2d8+11", type: "slashing", recordsFailures: false },
], heldBy: ["Giant Ant Army"] };
// #3270: the Orc Skullcrushers' Crush Skulls, the second reviewed row: once per round (the text's Frequency), no Grasping Mandibles record.
const SKULL = load("tests/fixtures/orc-skullcrushers-crush-skulls.json");
const SKULL_ENTRY = { name: "Crush Skulls", descriptionHash: "026adef0d93ecf", emanationFeet: 5, save: "reflex", dc: 22, oncePerRound: true, costs: [
  { actions: 1, formula: "1d12", type: "bludgeoning", recordsFailures: false },
  { actions: 2, formula: "1d12+8", type: "bludgeoning", recordsFailures: false },
  { actions: 3, formula: "2d12+8", type: "bludgeoning", recordsFailures: false },
], heldBy: ["Orc Skullcrushers"] };
// #3840: the Dancing Night Parade's Wasshoi! Wasshoi!, the third row: once per round, pushes what fails its save 10 feet.
const WASSHOI_ENTRY = { name: "Wasshoi! Wasshoi!", descriptionHash: "029c072771eb6c", emanationFeet: 5, save: "reflex", dc: 41, oncePerRound: true, pushOnFailure: { feet: 10 }, costs: [
  { actions: 1, formula: "1d10+7", type: "bludgeoning", recordsFailures: false },
  { actions: 2, formula: "4d10+14", type: "bludgeoning", recordsFailures: false },
  { actions: 3, formula: "6d10+14", type: "bludgeoning", recordsFailures: false },
], heldBy: ["Dancing Night Parade"] };
const actorWith = (f, name = f.actor) => ({ name, items: [{ name: f.name, system: { description: { value: f.item.system.description.value } } }] });
afterEach(() => setCostScaledTable(null));

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds the Giant Ant Army and the Zecui Horde items, each fixture hash the hash of its text", () => {
    expect(slice.map((f) => f.actor)).toEqual(["Giant Ant Army", "Zecui Horde"]);
    for (const f of slice) expect(descriptionHash(f.item.system.description.value), f.actor).toBe(f.descriptionHash);
    expect(ANT.descriptionHash).not.toBe(ZECUI.descriptionHash);
  });
});

describe("the live pack", () => {
  it("every battlecry-bestiary item named Mandible Frenzy is in the slice with the same text, and only the Giant Ant Army's is reviewed", () => {
    const dir = `${process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`}/battlecry-bestiary`;
    const found = readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => {
      const actor = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
      return (actor.items ?? []).filter((i) => i.name === "Mandible Frenzy").map((i) => ({ actor: actor.name, hash: descriptionHash(i.system.description.value) }));
    });
    expect(found.sort((a, b) => a.actor.localeCompare(b.actor))).toEqual(slice.map((f) => ({ actor: f.actor, hash: f.descriptionHash })).sort((a, b) => a.actor.localeCompare(b.actor)));
    expect(found.filter((f) => entries.some((e) => e.descriptionHash === f.hash)).map((f) => f.actor)).toEqual(["Giant Ant Army"]);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator and holds the Mandible Frenzy and Crush Skulls entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toEqual([ARMY_ENTRY, SKULL_ENTRY, WASSHOI_ENTRY]);
  });
  it("its numbers are the item's own text: the 5-foot emanation, the Reflex DC 22 and the three damage formulas", () => {
    const text = ANT.item.system.description.value;
    expect(text).toContain("@Template[type:emanation|distance:5]");
    expect(text).toContain("@Check[reflex|dc:22|basic|options:area-effect]");
    for (const row of ARMY_ENTRY.costs) expect(text, `${row.actions}`).toContain(`@Damage[${row.formula.includes("+") ? `(${row.formula})` : row.formula}[${row.type}]`);
    expect(text.match(/plus Grasping Mandibles/g)).toHaveLength(2);
    expect(ARMY_ENTRY.costs.map((r) => r.recordsFailures)).toEqual([true, true, false]);
  });
});

describe("the Crush Skulls row (#3270)", () => {
  it("is the real pf2e 8.7.2 item: the hash of its text, its numbers and its once-per-round Frequency", () => {
    const text = SKULL.item.system.description.value;
    expect(descriptionHash(text)).toBe(SKULL_ENTRY.descriptionHash);
    expect(SKULL.descriptionHash).toBe(SKULL_ENTRY.descriptionHash);
    expect(text).toContain("@Template[type:emanation|distance:5]");
    expect(text).toContain("@Check[reflex|dc:22|basic|options:area-effect]");
    for (const row of SKULL_ENTRY.costs) expect(text, `${row.actions}`).toContain(`@Damage[${row.formula.includes("+") ? `(${row.formula})` : row.formula}[${row.type}]`);
    expect(text).not.toMatch(/Grasping Mandibles/);
    expect(SKULL.item.system.frequency).toEqual({ max: 1, per: "round" });
    expect(SKULL.strikeItems).toBe(0);
  });
  it("matches the real item by name, hash and heldBy, and no other holder", () => {
    const actor = (name) => ({ name, items: [{ name: SKULL.name, system: { description: { value: SKULL.item.system.description.value } } }] });
    expect(costScaledEntryFor(actor("Orc Skullcrushers"), entries)?.entry).toEqual(SKULL_ENTRY);
    expect(costScaledEntryFor(actor("Orc Skullcrusher"), entries)).toBeNull();
    expect(costScaledEntryFor(actor("Giant Ant Army"), entries)).toBeNull();
  });
});

describe("oncePerRound (#3270)", () => {
  const withFlag = (v) => validateCostScaledTable({ version: 1, entries: [{ ...ARMY_ENTRY, oncePerRound: v }] });
  it("is a boolean, absent meaning false; anything else drops the entry", () => {
    expect(withFlag(true).problems).toEqual([]);
    expect(withFlag(false).problems).toEqual([]);
    expect(validateCostScaledTable({ version: 1, entries: [ARMY_ENTRY] }).problems).toEqual([]);
    for (const v of ["yes", 1, null, []]) {
      const r = withFlag(v);
      expect(r.entries, String(v)).toEqual([]);
      expect(r.problems.join(), String(v)).toMatch(/oncePerRound/);
    }
  });
  it("the JSON schema accepts it as a boolean and refuses anything else", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate({ version: 1, entries: [SKULL_ENTRY] })).toBe(true);
    expect(validate({ version: 1, entries: [{ ...SKULL_ENTRY, oncePerRound: "yes" }] })).toBe(false);
  });
  it("costScaledOffers offers every affordable row until the stamp equals this round, then none; the next round offers again", () => {
    expect(costScaledOffers(SKULL_ENTRY, 3, { round: 2, usedRound: null }).map((r) => r.actions)).toEqual([1, 2, 3]);
    expect(costScaledOffers(SKULL_ENTRY, 3, { round: 2, usedRound: 1 }).map((r) => r.actions)).toEqual([1, 2, 3]);
    expect(costScaledOffers(SKULL_ENTRY, 3, { round: 2, usedRound: 2 })).toEqual([]);
    expect(costScaledOffers(SKULL_ENTRY, 1, { round: 2, usedRound: 2 })).toEqual([]);
    expect(costScaledOffers(SKULL_ENTRY, 3, { round: 3, usedRound: 2 }).map((r) => r.actions)).toEqual([1, 2, 3]);
  });
  it("an entry without the flag ignores the stamp (Mandible Frenzy is unchanged)", () => {
    expect(costScaledOffers(ARMY_ENTRY, 3, { round: 2, usedRound: 2 }).map((r) => r.actions)).toEqual([1, 2, 3]);
    expect(costScaledOffers(ARMY_ENTRY, 3).map((r) => r.actions)).toEqual([1, 2, 3]);
  });
  it("usedThisRound reads the stamp from either flag shape and stampRound writes it, neither ever throwing", async () => {
    const stored = {};
    const live = { getFlag: (m, k) => (m === "pf2e-dungeon-crawl" ? stored[k] : undefined), setFlag: vi.fn(async (m, k, v) => { stored[k] = v; }) };
    expect(usedThisRound(live, 2)).toBe(false);
    await stampRound(live, 2);
    expect(live.setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "areaUsedRound", 2);
    expect(usedThisRound(live, 2)).toBe(true);
    expect(usedThisRound(live, 3)).toBe(false);
    expect(usedThisRound({ flags: { "pf2e-dungeon-crawl": { areaUsedRound: 4 } } }, 4)).toBe(true);
    const broken = { getFlag: () => { throw new Error("x"); }, setFlag: async () => { throw new Error("y"); } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(usedThisRound(broken, 2)).toBe(false);
    await expect(stampRound(broken, 2)).resolves.toBeUndefined();
    await expect(stampRound(null, 2)).resolves.toBeUndefined();
    expect(usedThisRound(null, 2)).toBe(false);
    expect(usedThisRound(live, undefined)).toBe(false);
    vi.restoreAllMocks();
  });
});

describe("costScaledEntryFor", () => {
  it("matches the real Giant Ant Army item by name, hash and the holder's name", () => {
    const found = costScaledEntryFor(actorWith(ANT), entries);
    expect(found?.entry).toBe(entries[0]);
    expect(found?.item.name).toBe("Mandible Frenzy");
  });
  it("is null for a drifted description, another holder, the Zecui Horde's different text, an empty table or no actor", () => {
    expect(costScaledEntryFor(actorWith({ ...ANT, item: { ...ANT.item, system: { ...ANT.item.system, description: { value: ANT.item.system.description.value.replace("dc:22", "dc:23") } } } }), entries)).toBeNull();
    expect(costScaledEntryFor(actorWith(ANT, "Giant Ant"), entries)).toBeNull();
    expect(costScaledEntryFor(actorWith(ZECUI, "Giant Ant Army"), entries)).toBeNull();
    expect(costScaledEntryFor(actorWith(ANT), [])).toBeNull();
    expect(costScaledEntryFor(null, entries)).toBeNull();
  });
  it("reads a Foundry Collection of items as well as an array (the live shape)", () => {
    const live = { name: "Giant Ant Army", items: new Map([["i1", { name: ANT.name, system: { description: { value: ANT.item.system.description.value } } }]]).values() };
    expect(costScaledEntryFor(live, entries)?.entry).toBe(entries[0]);
  });
});

describe("validateCostScaledTable", () => {
  const bad = (patch) => validateCostScaledTable({ version: 1, entries: [{ ...ARMY_ENTRY, ...patch }] });
  it("accepts the army entry", () => {
    expect(validateCostScaledTable({ version: 1, entries: [ARMY_ENTRY] })).toEqual({ entries: [ARMY_ENTRY], problems: [] });
  });
  it("rejects a cost list that lacks 1, 2 or 3 actions or repeats one", () => {
    for (const costs of [ARMY_ENTRY.costs.slice(0, 2), ARMY_ENTRY.costs.slice(1), [ARMY_ENTRY.costs[0], ARMY_ENTRY.costs[0], ARMY_ENTRY.costs[1], ARMY_ENTRY.costs[2]], []]) {
      const r = bad({ costs });
      expect(r.entries, JSON.stringify(costs.map((c) => c.actions))).toEqual([]);
      expect(r.problems.join()).toMatch(/costs/);
    }
  });
  it("rejects a malformed formula, a missing type or flag, a non-positive DC or emanation and an unknown save", () => {
    const row = (patch) => ARMY_ENTRY.costs.map((c, i) => (i === 0 ? { ...c, ...patch } : c));
    for (const f of ["1d", "d8", "2d8+", "2d8-1", "1d8+1d6", "abc", ""]) expect(bad({ costs: row({ formula: f }) }).entries, f).toEqual([]);
    expect(bad({ costs: row({ type: "" }) }).entries).toEqual([]);
    expect(bad({ costs: row({ recordsFailures: "yes" }) }).entries).toEqual([]);
    for (const dc of [0, -1, 22.5, "22"]) expect(bad({ dc }).entries, String(dc)).toEqual([]);
    for (const emanationFeet of [0, -5, 2.5, "5"]) expect(bad({ emanationFeet }).entries, String(emanationFeet)).toEqual([]);
    expect(bad({ save: "luck" }).entries).toEqual([]);
    expect(bad({ descriptionHash: "xyz" }).entries).toEqual([]);
    expect(bad({ name: "" }).entries).toEqual([]);
    expect(bad({ heldBy: [] }).entries).toEqual([]);
    expect(bad({ heldBy: "Giant Ant Army" }).entries).toEqual([]);
  });
  it("drops a duplicate name and hash and a non-object entry but keeps the good ones", () => {
    const r = validateCostScaledTable({ version: 1, entries: [ARMY_ENTRY, ARMY_ENTRY, 5, { ...ARMY_ENTRY, name: "Other" }] });
    expect(r.entries.map((e) => e.name)).toEqual(["Mandible Frenzy", "Other"]);
    expect(r.problems).toHaveLength(2);
    expect(validateCostScaledTable(null).entries).toEqual([]);
    expect(validateCostScaledTable({ entries: "x" }).problems).toHaveLength(1);
  });
});

describe("the table cache", () => {
  it("is empty until loaded; setCostScaledTable replaces it", () => {
    expect(getCostScaledTable()).toEqual([]);
    setCostScaledTable(entries);
    expect(getCostScaledTable()).toBe(entries);
    setCostScaledTable(null);
    expect(getCostScaledTable()).toEqual([]);
  });
  it("loads the shipped file once, validates it and never rejects", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => raw }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await loadCostScaledTable()).toEqual([ARMY_ENTRY, SKULL_ENTRY, WASSHOI_ENTRY]);
    expect(await loadCostScaledTable()).toEqual([ARMY_ENTRY, SKULL_ENTRY, WASSHOI_ENTRY]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("modules/pf2e-dungeon-crawl/data/npc-cost-scaled-area-saves.json");
    expect(getCostScaledTable()).toEqual([ARMY_ENTRY, SKULL_ENTRY, WASSHOI_ENTRY]);
    setCostScaledTable(null);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadCostScaledTable()).toEqual([]);
    expect(getCostScaledTable()).toEqual([]);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe("costScaledOffers and describeCostScaledOffer", () => {
  const entry = entries[0];
  it("offers one row per cost the creature can afford", () => {
    expect(costScaledOffers(entry, 3).map((r) => r.actions)).toEqual([1, 2, 3]);
    expect(costScaledOffers(entry, 2).map((r) => r.actions)).toEqual([1, 2]);
    expect(costScaledOffers(entry, 1).map((r) => r.actions)).toEqual([1]);
    expect(costScaledOffers(entry, 0)).toEqual([]);
    expect(costScaledOffers(entry, undefined)).toEqual([]);
    expect(costScaledOffers(null, 3)).toEqual([]);
  });
  it("describes the action count, damage, save and the Grasping Mandibles record", () => {
    expect(describeCostScaledOffer(entry, entry.costs[0], { targetCount: 2 })).toBe("Mandible Frenzy (1 action): each of 2 enemies in a 5-foot emanation makes a basic Reflex save (DC 22) against 1d8 slashing damage; creatures that fail are recorded for Grasping Mandibles");
    expect(describeCostScaledOffer(entry, entry.costs[2], { targetCount: 1 })).toBe("Mandible Frenzy (3 actions): each of 1 enemy in a 5-foot emanation makes a basic Reflex save (DC 22) against 2d8+11 slashing damage");
  });
});
