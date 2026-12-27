import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  validateInitiativeActionsTable,
  setInitiativeActionsTable,
  getInitiativeActionsTable,
  initiativeActionFor,
  initiativeActionItemFor,
  SUITS,
  readHarrowSuit,
} from "../scripts/npc-initiative-actions.mjs";

// #2051 Task 1: the reviewed table of the two initiative-timing free actions, the six-suit table and the suit reader.
// Everything runs the REAL pack items (tests/fixtures/npc-initiative-actions-slice.json, pf2e 8.7.2): the 17 Read the
// Cards stat blocks with their Harrowkin Suit item and the two Warning Hoot stat blocks.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries: slice } = load("tests/fixtures/npc-initiative-actions-slice.json");
const shipped = load("data/npc-initiative-actions.json");
const { entries: table, problems } = validateInitiativeActionsTable(shipped);
const cards = slice.filter((e) => e.item.name === "Read the Cards");
const hoots = slice.filter((e) => e.item.name === "Warning Hoot");

class Collection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
}
const liveItem = (i) => ({ id: i._id, name: i.name, type: i.type, system: structuredClone(i.system) });
const actorOf = (e) => ({ items: new Collection([e.item, ...(e.suitItem ? [e.suitItem] : [])].map((i) => [i._id, liveItem(i)])) });

afterEach(() => setInitiativeActionsTable(null));

describe("the shipped table and the real items", () => {
  it("loads with no problems and holds the three reviewed entries", () => {
    expect(problems).toEqual([]);
    expect(table.map((e) => e.ability).sort()).toEqual(["livingFortification", "readTheCards", "warningHoot"]);
  });
  it("the slice holds 17 Read the Cards and 2 Warning Hoot items, each hash the entry's", () => {
    expect(cards).toHaveLength(17);
    expect(hoots).toHaveLength(2);
    expect(new Set(cards.map((e) => e.hash))).toEqual(new Set(["1ccdfad53fece3"]));
    expect(new Set(hoots.map((e) => e.hash))).toEqual(new Set(["1a0d7e44aaea45"]));
  });
  it("every real item (live Collection shape) matches exactly its own entry", () => {
    for (const e of cards) expect(initiativeActionFor(liveItem(e.item), table)?.ability, e.actor).toBe("readTheCards");
    for (const e of hoots) expect(initiativeActionFor(liveItem(e.item), table)?.ability, e.actor).toBe("warningHoot");
  });
  it("initiativeActionItemFor finds the item on a live actor Collection and on a plain array", () => {
    for (const e of slice) {
      const a = actorOf(e);
      const found = initiativeActionItemFor(a, table);
      expect(found?.item.name, e.actor).toBe(e.item.name);
      expect(initiativeActionItemFor({ items: Array.from(a.items) }, table)?.row.key).toBe(found.row.key);
    }
  });
  it("a changed text or another name matches nothing", () => {
    const item = liveItem(cards[0].item);
    item.system.description.value += "<p>changed</p>";
    expect(initiativeActionFor(item, table)).toBeNull();
    expect(initiativeActionFor({ ...liveItem(hoots[0].item), name: "Warning Howl" }, table)).toBeNull();
    expect(initiativeActionFor(null, table)).toBeNull();
    expect(initiativeActionFor(liveItem(cards[0].item), [])).toBeNull();
  });
  it("the table seam and getter", () => {
    setInitiativeActionsTable(table);
    expect(getInitiativeActionsTable()).toBe(table);
    expect(initiativeActionFor(liveItem(cards[0].item))?.ability).toBe("readTheCards");
    setInitiativeActionsTable(null);
    expect(getInitiativeActionsTable()).toEqual([]);
  });
});

describe("validateInitiativeActionsTable", () => {
  const good = table[0];
  it("drops a bad entry, a duplicate key and a duplicate pin, keeping the rest", () => {
    const r = validateInitiativeActionsTable({
      entries: [good, { ...good }, { ...table[1], key: good.key }, { ...table[1], ability: "bogus" }, { ...table[1], extra: 1 }, { ...table[1], descriptionHash: "xyz" }, { ...table[1], fixture: { name: "x", descriptionHash: "y" } }, table[1]],
    });
    expect(r.entries).toEqual([good, table[1]]);
    expect(r.problems).toHaveLength(7); // two for the bad hash (the pin and its fixture)
  });
  it("rejects a non-object table", () => {
    expect(validateInitiativeActionsTable(null).entries).toEqual([]);
    expect(validateInitiativeActionsTable({}).problems).toHaveLength(1);
  });
  it("every shipped fixture block equals its entry's own name and hash", () => {
    expect(table).toHaveLength(3);
    for (const e of table) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it("the JSON schema file parses and names every entry key", () => {
    const schema = load("data/schema/npc-initiative-actions.schema.json");
    expect(schema.definitions.entry.required).toEqual(expect.arrayContaining(Object.keys(table[0])));
  });
});

describe("SUITS (the item's own six-suit text)", () => {
  it("has six rows in d6 order with the doubled values", () => {
    expect(SUITS.map((s) => [s.roll, s.suit, s.kind, s.value, s.doubled])).toEqual([
      [1, "hammers", "damage", 2, 4],
      [2, "keys", "ac", 1, 2],
      [3, "shields", "fastHealing", 5, 10],
      [4, "books", "skillCheck", 1, 2],
      [5, "stars", "savingThrow", 1, 2],
      [6, "crowns", "reroll", null, null],
    ]);
    expect(Object.isFrozen(SUITS)).toBe(true);
  });
  it("every row's value appears in the real item text (no invented number)", () => {
    const text = cards[0].item.system.description.value;
    expect(text).toContain("<strong>Hammers</strong> The harrowkin gains a +2 status bonus to damage rolls");
    expect(text).toContain("<strong>Keys</strong> The harrowkin gains a +1 status bonus to AC");
    expect(text).toContain("<strong>Shields</strong> The harrowkin gains fast healing 5");
    expect(text).toContain("<strong>Books</strong> The harrowkin gains a +1 status bonus to skill checks");
    expect(text).toContain("<strong>Stars</strong> The harrowkin gains a +1 status bonus to saving throws");
    expect(text).toContain("<strong>Crown</strong> The harrowkin can reroll 1 check within the next minute and take the higher result");
  });
});

describe("readHarrowSuit", () => {
  it("reads the live Array of roll options (ChoiceSet rollOption harrow-suit)", () => {
    expect(readHarrowSuit(["self:type:npc", "harrow-suit:keys", "size:medium"])).toBe("keys");
    expect(readHarrowSuit(["harrow-suit:crowns"])).toBe("crowns");
  });
  it("accepts a Set as well", () => {
    expect(readHarrowSuit(new Set(["harrow-suit:stars"]))).toBe("stars");
  });
  it("returns null for none, two suits, an unknown suit, or a lookalike option", () => {
    expect(readHarrowSuit([])).toBeNull();
    expect(readHarrowSuit(undefined)).toBeNull();
    expect(readHarrowSuit(["harrow-suit:keys", "harrow-suit:books"])).toBeNull();
    expect(readHarrowSuit(["harrow-suit:swords"])).toBeNull();
    expect(readHarrowSuit(["harrow-doll:harrow-suit:keys"])).toBeNull();
    expect(readHarrowSuit(["harrow-suit:keys", "harrow-doll:harrow-suit:books"])).toBe("keys");
  });
  it("two copies of the same suit option still read that suit", () => {
    expect(readHarrowSuit(["harrow-suit:keys", "harrow-suit:keys"])).toBe("keys");
  });
  it("the real suit items' ChoiceSet selections are all readable suits, as the live option harrow-suit:<selection>", () => {
    const withSuit = cards.filter((e) => e.suitItem);
    expect(withSuit).toHaveLength(16);
    for (const e of withSuit) {
      const rule = e.suitItem.system.rules.find((r) => r.rollOption === "harrow-suit");
      expect(readHarrowSuit([`harrow-suit:${rule.selection}`]), e.actor).toBe(rule.selection);
      expect(SUITS.map((s) => s.suit)).toContain(rule.selection);
    }
    expect(cards.filter((e) => !e.suitItem).map((e) => e.actor)).toEqual(["Fabled Harrowkin"]);
  });
});
