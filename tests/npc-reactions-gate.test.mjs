import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { validateFireTable, setFireTable } from "../scripts/npc-fire-abilities.mjs";

// #1980: the Totum Font's Reactive Strike (attuned to air, fire or water) and Shield Block (earth, metal or wood)
// are registry reactions that fire only under their any-of attunement. The items are the real compendium ones.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
const TABLE = validateFireTable(load("data/npc-fire-abilities.json")).entries;
const itemOf = (name, id) => ({ ...structuredClone(SLICE.find((e) => e.name === name).item), id });

/** What a live prepared RollOption rule with a chosen `selection` yields: `elemental-attunement:<selection>`
 * among the actor's other roll options (getRollOptions() is an Array of strings). */
const liveRollOptions = (attunement) => {
  const rule = attunement.system.rules[0];
  return ["self:type:npc", "all", `${rule.option}:${rule.selection}`];
};
const font = (rollOptions, { extra = [] } = {}) => {
  const items = [itemOf("Reactive Strike", "rs1"), itemOf("Shield Block", "sb1"), ...extra];
  return { type: "npc", items, getRollOptions: rollOptions === null ? undefined : () => rollOptions };
};
const ids = (actor) => reactionItemsFor(actor).map((f) => f.def.id).sort();

beforeEach(() => setFireTable(TABLE));
afterEach(() => setFireTable(null));

describe("the font's reactions are gated by attunement (#1980)", () => {
  it("attuned to water the font keeps Reactive Strike and loses Shield Block", () => {
    expect(ids(font(["elemental-attunement:water"]))).toEqual(["reactive-strike"]);
  });
  it("attuned to metal it keeps Shield Block and loses Reactive Strike", () => {
    expect(ids(font(["elemental-attunement:metal"]))).toEqual(["shield-block"]);
  });
  it.each(["air", "fire", "water"])("%s offers Reactive Strike only", (el) => {
    expect(ids(font([`elemental-attunement:${el}`]))).toEqual(["reactive-strike"]);
  });
  it.each(["earth", "metal", "wood"])("%s offers Shield Block only", (el) => {
    expect(ids(font([`elemental-attunement:${el}`]))).toEqual(["shield-block"]);
  });
  it("with an unreadable roll-option list (none, a throwing reader, or a non-array) neither is offered", () => {
    expect(ids(font(null))).toEqual([]);
    const thrower = font([]);
    thrower.getRollOptions = () => { throw new Error("x"); };
    expect(ids(thrower)).toEqual([]);
    const notArray = font([]);
    notArray.getRollOptions = () => ({ "elemental-attunement:air": true });
    expect(ids(notArray)).toEqual([]);
  });
  it("with no attunement option at all neither is offered", () => {
    expect(ids(font([]))).toEqual([]);
  });
  it("follows the live prepared options of an Elemental Attunement rule with a selection (the chosen element)", () => {
    const attunement = structuredClone(SLICE.find((e) => e.name === "Elemental Attunement").item);
    attunement.system.rules[0].selection = "metal";
    expect(ids(font(liveRollOptions(attunement)))).toEqual(["shield-block"]);
    attunement.system.rules[0].selection = "fire";
    expect(ids(font(liveRollOptions(attunement)))).toEqual(["reactive-strike"]);
  });
});

describe("other creatures and items are unaffected (#1980)", () => {
  it("another creature's Reactive Strike (the glossary text, another hash) is offered whatever the options", () => {
    const glossary = itemOf("Reactive Strike", "rs2");
    glossary.system.description.value = "<p>@Localize[PF2E.NPC.Abilities.Glossary.ReactiveStrike]</p>";
    const actor = { type: "npc", items: [glossary], getRollOptions: () => [] };
    expect(ids(actor)).toEqual(["reactive-strike"]);
    expect(ids({ type: "npc", items: [glossary] })).toEqual(["reactive-strike"]);
  });
  it("an item without an entry (the table is empty) is unaffected", () => {
    setFireTable([]);
    expect(ids(font(["elemental-attunement:fire"]))).toEqual(["reactive-strike", "shield-block"]);
  });
});

describe("the gate fails closed before the table loads (#1980)", () => {
  it("the fire table is loaded at ready, so a reaction before the font's first turn is already gated", () => {
    const source = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(source).toMatch(/Hooks\.once\("ready", \(\) => loadFireTable\(\)\)/);
    expect(source).toMatch(/import \{ loadFireTable \} from "\.\/npc-fire-abilities\.mjs"/);
  });
});
