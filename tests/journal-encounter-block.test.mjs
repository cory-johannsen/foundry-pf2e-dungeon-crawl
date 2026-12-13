import { describe, it, expect, vi } from "vitest";
import {
  htmlToLines, findEncounterBlock, parseEncounterBlock, parseCountedName, parseCreatures, parseLoot,
  blockToSuggestion, blockSetsAllParameters, mergePrefill, resolveCreatures, resolveLoot,
} from "../scripts/journal-encounter-block.mjs";
import { ENVIRONMENTS } from "../scripts/environments.mjs";

// #1733. The live shape (read from a live journal page): page.text.content is an HTML string (format 1: <p>, <strong>, <h3>,
// <table>); a markdown page (format 2) is plain text with newlines. Fixtures hold both.
const EXPECT_LINES = ["Encounter:", "Traits: undead", "Creatures: Ghoul & Troll x2"];

describe("htmlToLines (live HTML shapes)", () => {
  it("one paragraph per line", () => {
    expect(htmlToLines("<p>Encounter:</p><p>Traits: undead</p><p>Creatures: Ghoul &amp; Troll x2</p>")).toEqual(EXPECT_LINES);
  });
  it("one paragraph with <br /> between lines", () => {
    expect(htmlToLines("<p>Encounter:<br />Traits: undead<br>Creatures: Ghoul &amp; Troll x2</p>")).toEqual(EXPECT_LINES);
  });
  it("a bold key and non-breaking spaces", () => {
    expect(htmlToLines("<p><strong>Encounter:</strong></p><p><strong>Traits:</strong>&nbsp;undead</p><p>Creatures:&nbsp;Ghoul &amp; Troll&nbsp;x2</p>")).toEqual(EXPECT_LINES);
  });
  it("markdown and plain text with newlines read the same; empty lines are dropped", () => {
    expect(htmlToLines("Encounter:\n\nTraits: undead\r\nCreatures: Ghoul & Troll x2\n")).toEqual(EXPECT_LINES);
  });
  it("headings, list items and table rows end a line", () => {
    expect(htmlToLines("<h3>Round 1</h3><ul><li>a</li><li>b</li></ul><table><tr><td>x</td></tr></table>")).toEqual(["Round 1", "a", "b", "x"]);
  });
  it("junk in, empty out", () => {
    expect(htmlToLines(null)).toEqual([]);
    expect(htmlToLines(undefined)).toEqual([]);
  });
});

describe("findEncounterBlock", () => {
  it("returns the Key: value lines after the marker and stops at prose", () => {
    const lines = ["Intro text", "ENCOUNTER:", "Traits: undead", "Difficulty: severe", "The party enters the crypt and finds a door.", "Boss: yes"];
    expect(findEncounterBlock(lines)).toEqual(["Traits: undead", "Difficulty: severe"]);
  });
  it("is case-insensitive on the marker and null with none", () => {
    expect(findEncounterBlock(["encounter:", "Boss: no"])).toEqual(["Boss: no"]);
    expect(findEncounterBlock(["Encounters", "Traits: undead"])).toBeNull();
    expect(findEncounterBlock([])).toBeNull();
  });
  it("skips empty lines inside the block (they were dropped by the reader) and takes the first of two blocks", () => {
    const lines = htmlToLines("<p>Encounter:</p><p></p><p>Traits: undead</p><p>&nbsp;</p><p>Boss: yes</p><p>Prose here.</p><p>Encounter:</p><p>Traits: fire</p>");
    expect(findEncounterBlock(lines)).toEqual(["Traits: undead", "Boss: yes"]);
  });
  it("a marker with nothing readable after it is an empty block, not null", () => {
    expect(findEncounterBlock(["Encounter:", "Just prose follows here and goes on."])).toEqual([]);
  });
});

describe("parseEncounterBlock", () => {
  it("matches keys case-insensitively and lists unknown keys", () => {
    const { fields, unknownKeys } = parseEncounterBlock(["TRAITS: undead", "exclude: fire", "Environment: Dungeon", "Boss: Yes", "Difficulty: severe", "Creatures: Ghoul", "Loot: 50 gp", "Pay NPC gear: yes", "Foo: bar"]);
    expect(fields).toEqual({ traits: "undead", exclude: "fire", environment: "Dungeon", boss: "Yes", difficulty: "severe", creatures: "Ghoul", loot: "50 gp", payNpcGear: "yes" });
    expect(unknownKeys).toEqual(["Foo"]);
  });
  it("joins a repeated list key and ignores an empty value", () => {
    const { fields } = parseEncounterBlock(["Traits: undead", "Traits: fiend", "Creatures: Ghoul", "Creatures: Troll", "Boss:"]);
    expect(fields).toEqual({ traits: "undead, fiend", creatures: "Ghoul, Troll" });
  });
});

describe("parseCountedName / parseCreatures", () => {
  it.each([
    ["Troll x2", "Troll", 2], ["Troll 2x", "Troll", 2], ["2x Troll", "Troll", 2], ["x2 Troll", "Troll", 2], ["Troll", "Troll", 1],
    ["Xulgath Thoul", "Xulgath Thoul", 1], ["Ogre Boss", "Ogre Boss", 1], ["Giant Wasp X3", "Giant Wasp", 3], ["Troll x", "Troll x", 1],
  ])("%s", (text, name, count) => {
    expect(parseCountedName(text)).toEqual({ name, count });
  });
  it("splits creatures on commas and drops empties", () => {
    expect(parseCreatures("Ghoul x2, Troll, , 3x Wight")).toEqual([{ name: "Ghoul", count: 2 }, { name: "Troll", count: 1 }, { name: "Wight", count: 3 }]);
  });
});

describe("parseLoot", () => {
  it("items with quantities and coins", () => {
    expect(parseLoot("Healing Potion x2; 50 gp; 3 sp")).toEqual({ items: [{ name: "Healing Potion", quantity: 2 }], coins: { pp: 0, gp: 50, sp: 3, cp: 0 } });
  });
  it("sums a coin repeated and reads every coin word", () => {
    expect(parseLoot("10 gp; 5 GP; 2pp; 7 cp").coins).toEqual({ pp: 2, gp: 15, sp: 0, cp: 7 });
  });
  it("a number with an unknown coin word is an item name", () => {
    expect(parseLoot("50 gold").items).toEqual([{ name: "50 gold", quantity: 1 }]);
  });
});

describe("blockToSuggestion", () => {
  const known = ["undead", "fire", "fiend"];
  const run = (fields) => blockToSuggestion(fields, { knownTraits: known, environments: ENVIRONMENTS });
  it("keeps valid values with the reason 'from the entry', drops and lists unknown ones", () => {
    const r = run({ traits: "undead, fluffy", exclude: "fire", environment: ENVIRONMENTS[0], difficulty: "Severe", boss: "Yes" });
    expect(r.prefill).toMatchObject({ traits: ["undead"], excludeTraits: ["fire"], environments: [ENVIRONMENTS[0]], difficulty: "severe", boss: true });
    expect(r.dropped).toEqual(["fluffy"]);
    expect(r.reasons.length).toBeGreaterThan(0);
    expect(r.reasons.every((x) => x.reason === "from the entry")).toBe(true);
  });
  it("drops a trait in both lists from both, rejects Difficulty: epic, reads Boss: no", () => {
    const r = run({ traits: "undead", exclude: "undead", difficulty: "epic", boss: "no" });
    expect(r.prefill.traits).toEqual([]);
    expect(r.prefill.excludeTraits).toEqual([]);
    expect(r.prefill.difficulty).toBeNull();
    expect(r.prefill.boss).toBe(false);
    expect(r.dropped).toEqual(expect.arrayContaining(["undead", "epic"]));
  });
  it("an unreadable Boss value is dropped and listed", () => {
    const r = run({ boss: "maybe" });
    expect(r.prefill.boss).toBeNull();
    expect(r.dropped).toEqual(["maybe"]);
  });
  it("blockSetsAllParameters is true only when traits, an environment, boss and difficulty all validate", () => {
    const full = run({ traits: "undead", environment: ENVIRONMENTS[0], difficulty: "low", boss: "no" });
    expect(blockSetsAllParameters(full)).toBe(true);
    expect(blockSetsAllParameters(run({ traits: "undead", environment: ENVIRONMENTS[0], difficulty: "low" }))).toBe(false);
    expect(blockSetsAllParameters(run({ traits: "nonsense", environment: ENVIRONMENTS[0], difficulty: "low", boss: "no" }))).toBe(false);
    expect(blockSetsAllParameters(null)).toBe(false);
  });
});

describe("mergePrefill", () => {
  const block = { prefill: { traits: ["undead"], excludeTraits: [], environments: [], difficulty: "severe", boss: null }, reasons: [{ field: "traits", value: "undead", reason: "from the entry" }, { field: "difficulty", value: "severe", reason: "from the entry" }], dropped: ["x"] };
  const service = {
    prefill: { traits: ["fire"], excludeTraits: ["fiend"], environments: ["Dungeon"], difficulty: "low", boss: true },
    reasons: [{ field: "traits", value: "fire", reason: "svc" }, { field: "excludeTraits", value: "fiend", reason: "svc" }, { field: "environments", value: "Dungeon", reason: "svc" }, { field: "difficulty", value: "low", reason: "svc" }, { field: "boss", value: "true", reason: "svc" }],
    dropped: ["y"],
  };
  it("a field the block set replaces the service's (and its reasons); an unset one keeps the service's", () => {
    const m = mergePrefill(block, service);
    expect(m.prefill).toMatchObject({ traits: ["undead"], excludeTraits: ["fiend"], environments: ["Dungeon"], difficulty: "severe", boss: true });
    expect(m.reasons.map((r) => `${r.field}:${r.reason}`)).toEqual(["traits:from the entry", "difficulty:from the entry", "excludeTraits:svc", "environments:svc", "boss:svc"]);
    expect(m.dropped).toEqual(["x", "y"]);
  });
  it("the block's traits win over a service exclude of the same trait", () => {
    const m = mergePrefill(block, { ...service, prefill: { ...service.prefill, excludeTraits: ["undead", "fiend"] }, reasons: [{ field: "excludeTraits", value: "undead", reason: "svc" }, { field: "excludeTraits", value: "fiend", reason: "svc" }] });
    expect(m.prefill.excludeTraits).toEqual(["fiend"]);
    expect(m.reasons.filter((r) => r.field === "excludeTraits").map((r) => r.value)).toEqual(["fiend"]);
    expect(m.dropped).toContain("undead");
  });
  it("with no service the block stands alone", () => {
    expect(mergePrefill(block, null).prefill).toMatchObject({ traits: ["undead"], difficulty: "severe", boss: null });
  });
});

/* ------------------------------------------------------------------------------------------- Task 2 */

const CREATURES = [
  { pack: "pf2e.pathfinder-bestiary", id: "g1", name: "Ghoul", level: 1 },
  { pack: "pf2e.pathfinder-bestiary-2", id: "g2", name: "Ghoul", level: 1 },
  { pack: "pf2e.pathfinder-bestiary", id: "t1", name: "Troll", level: 5 },
  { pack: "pf2e.pathfinder-bestiary", id: "w1", name: "Goblin (Warrior)", level: 1 },
  ...Array.from({ length: 12 }, (_, i) => ({ pack: "pf2e.pathfinder-bestiary", id: `c${i}`, name: `Beast ${i}`, level: 1 })),
];
const fakeApi = (overrides = {}) => ({
  findCreatures: vi.fn(async ({ namePattern }) => CREATURES.filter((c) => new RegExp(namePattern, "i").test(c.name))),
  findItems: vi.fn(async ({ namePattern }) => ITEMS.filter((c) => new RegExp(namePattern, "i").test(c.name))),
  ...overrides,
});
const ITEMS = [
  { pack: "pf2e.equipment-srd", id: "i1", name: "Healing Potion (Minor)", type: "consumable", level: 1 },
  { pack: "pf2e.equipment-srd", id: "i2", name: "Torch", type: "equipment", level: 0 },
  { pack: "pf2e.equipment-srd", id: "i3", name: "Gold Ingot", type: "treasure", level: 0 },
];

describe("resolveCreatures", () => {
  it("exact name, case-insensitive, first match in compendium order, with the count", async () => {
    const r = await resolveCreatures([{ name: "ghoul", count: 2 }, { name: "Troll", count: 1 }], fakeApi());
    expect(r.pins).toEqual([{ pack: "pf2e.pathfinder-bestiary", id: "g1", name: "Ghoul", level: 1, count: 2 }, { pack: "pf2e.pathfinder-bestiary", id: "t1", name: "Troll", level: 5, count: 1 }]);
    expect(r.missing).toEqual([]);
  });
  it("escapes regex characters in a name", async () => {
    const api = fakeApi();
    const r = await resolveCreatures([{ name: "Goblin (Warrior)", count: 1 }], api);
    expect(api.findCreatures).toHaveBeenCalledWith({ namePattern: "^Goblin \\(Warrior\\)$" });
    expect(r.pins).toHaveLength(1);
  });
  it("lists a name that is not found and one that only matches in part", async () => {
    const r = await resolveCreatures([{ name: "Gho", count: 1 }, { name: "Dragon", count: 1 }], fakeApi());
    expect(r.pins).toEqual([]);
    expect(r.missing).toEqual(["Gho", "Dragon"]);
  });
  it("keeps ten distinct creatures and lists the extra; the same creature twice sums counts", async () => {
    const list = Array.from({ length: 12 }, (_, i) => ({ name: `Beast ${i}`, count: 1 }));
    const r = await resolveCreatures([...list, { name: "Beast 0", count: 2 }], fakeApi());
    expect(r.pins).toHaveLength(10);
    expect(r.pins[0]).toMatchObject({ id: "c0", count: 3 });
    expect(r.overCap).toEqual(["Beast 10", "Beast 11"]);
  });
  it("one throwing lookup is that name's miss, never a throw", async () => {
    const api = fakeApi({ findCreatures: vi.fn(async ({ namePattern }) => { if (/Troll/.test(namePattern)) throw new Error("boom"); return CREATURES.filter((c) => new RegExp(namePattern, "i").test(c.name)); }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await resolveCreatures([{ name: "Troll", count: 1 }, { name: "Ghoul", count: 1 }], api);
    expect(r.missing).toEqual(["Troll"]);
    expect(r.pins.map((p) => p.name)).toEqual(["Ghoul"]);
    warn.mockRestore();
  });
});

describe("resolveLoot", () => {
  const docs = {
    "Compendium.pf2e.equipment-srd.Item.i1": { toObject: () => ({ _id: "i1", name: "Healing Potion (Minor)", type: "consumable", system: {} }) },
    "Compendium.pf2e.equipment-srd.Item.i2": { toObject: () => ({ _id: "i2", name: "Torch", type: "equipment", system: {} }) },
    "Compendium.pf2e.equipment-srd.Item.i3": { toObject: () => ({ _id: "i3", name: "Gold Ingot", type: "treasure", system: { stackGroup: "coins" } }) },
  };
  const resolveUuid = async (uuid) => docs[uuid] ?? null;

  it("an item becomes a row with the same source shape as a hand drop (plain object with a uuid), with its quantity", async () => {
    const { loot, missing } = await resolveLoot(parseLoot("Torch x3"), { api: fakeApi(), resolveUuid });
    expect(missing).toEqual([]);
    expect(loot.items).toHaveLength(1);
    expect(loot.items[0].quantity).toBe(3);
    expect(loot.items[0].source).toMatchObject({ name: "Torch", type: "equipment", uuid: "Compendium.pf2e.equipment-srd.Item.i2" });
    expect(loot.items[0].source._id).toBeUndefined();
    expect(typeof loot.items[0].source.toObject).toBe("undefined");
  });
  it("coins and the Pay NPC gear tick land in the record", async () => {
    const { loot } = await resolveLoot(parseLoot("50 gp; 3 sp"), { api: fakeApi(), resolveUuid, payNpcGear: true });
    expect(loot.coins).toEqual({ pp: 0, gp: 50, sp: 3, cp: 0 });
    expect(loot.includeNpcGear).toBe(true);
    expect(loot.items).toEqual([]);
  });
  it("a missing item, an unresolvable one and a coin-like item are listed", async () => {
    const { loot, missing } = await resolveLoot(parseLoot("Vorpal Sword; Healing Potion (Minor); Gold Ingot"), { api: fakeApi(), resolveUuid: async (u) => (u.endsWith("i1") ? null : docs[u]) });
    expect(missing).toEqual(["Vorpal Sword", "Healing Potion (Minor)", "Gold Ingot"]);
    expect(loot.items).toEqual([]);
  });
  it("one throwing lookup does not stop the others", async () => {
    const api = fakeApi({ findItems: vi.fn(async ({ namePattern }) => { if (/Torch/.test(namePattern)) throw new Error("boom"); return ITEMS.filter((c) => new RegExp(namePattern, "i").test(c.name)); }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { loot, missing } = await resolveLoot(parseLoot("Torch; Healing Potion (Minor)"), { api, resolveUuid });
    expect(missing).toEqual(["Torch"]);
    expect(loot.items.map((r) => r.source.name)).toEqual(["Healing Potion (Minor)"]);
    warn.mockRestore();
  });
  it("searches the equipment pack only, and the same item twice becomes one row", async () => {
    const api = fakeApi();
    const { loot } = await resolveLoot(parseLoot("Torch; Torch x2"), { api, resolveUuid });
    expect(api.findItems).toHaveBeenCalledWith(expect.objectContaining({ packs: ["pf2e.equipment-srd"] }));
    expect(loot.items.map((r) => r.quantity)).toEqual([3]);
  });
});
