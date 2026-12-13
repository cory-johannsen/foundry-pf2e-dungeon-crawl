import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate, switchAttunementAtInitiative } from "../scripts/dungeon-combat.mjs";
import { applyInitiativeReactions } from "../scripts/npc-ambush.mjs";
import { validateFireTable, setFireTable, fireEntryFor, attunementElements, chooseAttunement, switchAttunement, findAttunement, currentAttunement } from "../scripts/npc-fire-abilities.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { TABLE, dataOf, fontItem, selfWorld, saveFoe } from "./helpers/totum-font-fixture.mjs";

// #1980: switching the Totum Font's attunement. The real Elemental Attunement item (pf2e 8.7.2): "They can change this
// attunement to the element of their choice as a single action, or as a free action when they roll initiative."
// rules[0] is a toggleable RollOption "elemental-attunement" with suboptions air/earth/fire/metal/water/wood; the
// compendium has no `selection`, a live item carries one.
const ELEMENTS = ["air", "earth", "fire", "metal", "water", "wood"];

beforeEach(() => {
  installGlobals();
  setFireTable(TABLE);
});
afterEach(() => setFireTable(null));

/** The attunement item: `selection` undefined is the compendium shape, a string the live shape. `effective` is the
 * element the system's prepared roll option follows (the default when nothing is selected: the first suboption).
 * `follows: false` makes item.update a write the system ignores. */
function attunement({ selection, follows = true } = {}) {
  const data = structuredClone(dataOf("Elemental Attunement"));
  if (selection !== undefined) data.system.rules[0].selection = selection;
  const item = { ...data, id: "ea1", slug: null, type: "action", flags: {}, update: vi.fn(), toMessage: vi.fn(async () => {}) };
  item.update.mockImplementation(async (changes) => {
    if (follows) item.system = { ...item.system, rules: changes["system.rules"] };
  });
  return item;
}
const optionsOf = (item) => () => {
  const rule = item.system.rules[0];
  const first = rule.suboptions[0];
  const element = rule.selection ?? (typeof first === "string" ? first : first.value);
  return [`elemental-attunement:${element}`, "self:trait:totum"];
};

describe("the attunementSwitch table entry (#1980)", () => {
  const raw = () => JSON.parse(readFileSync(new URL("../data/npc-fire-abilities.json", import.meta.url), "utf8"));
  it("is the reviewed entry for the real item", () => {
    expect(TABLE.find((e) => e.name === "Elemental Attunement")).toEqual({
      family: "attunementSwitch", name: "Elemental Attunement", descriptionHash: "13458acd38e4da", option: "elemental-attunement", cost: 1,
    });
    expect(fireEntryFor(dataOf("Elemental Attunement"), TABLE)?.family).toBe("attunementSwitch");
  });
  it.each([
    ["no option", (e) => { delete e.option; }, /option/],
    ["a cost of 0", (e) => { e.cost = 0; }, /cost/],
    ["a cost of 4", (e) => { e.cost = 4; }, /cost/],
  ])("rejects %s", (_n, mutate, message) => {
    const r = raw();
    mutate(r.entries.find((e) => e.name === "Elemental Attunement"));
    const out = validateFireTable(r);
    expect(out.entries.some((e) => e.name === "Elemental Attunement")).toBe(false);
    expect(out.problems.join("\n")).toMatch(message);
  });
});

describe("attunementElements / currentAttunement / chooseAttunement (#1980)", () => {
  it("reads the elements from the rule's suboptions, as compendium objects, as live objects and as plain strings", () => {
    expect(attunementElements(attunement())).toEqual(ELEMENTS);
    expect(attunementElements(attunement({ selection: "metal" }))).toEqual(ELEMENTS);
    const strings = attunement();
    strings.system.rules[0].suboptions = ["air", "wood"];
    expect(attunementElements(strings)).toEqual(["air", "wood"]);
  });
  it("is an empty list for an item with no attunement rule, a bad rule or nothing at all", () => {
    expect(attunementElements({ system: { rules: [] } })).toEqual([]);
    expect(attunementElements({ system: { rules: [{ key: "RollOption", option: "other", suboptions: [{ value: "x" }] }] } })).toEqual([]);
    expect(attunementElements({ system: { rules: "nope" } })).toEqual([]);
    expect(attunementElements(null)).toEqual([]);
  });
  it("currentAttunement is the element the roll options name, or null (unreadable, none, or an unknown element)", () => {
    expect(currentAttunement(["elemental-attunement:water", "x"], ELEMENTS)).toBe("water");
    expect(currentAttunement(["x"], ELEMENTS)).toBeNull();
    expect(currentAttunement(["elemental-attunement:plasma"], ELEMENTS)).toBeNull();
    expect(currentAttunement(null, ELEMENTS)).toBeNull();
  });
  it("chooses the element whose abilities reach the most creatures; a tie keeps the current element", () => {
    expect(chooseAttunement({ elements: ELEMENTS, current: "air", targetsByElement: { metal: 2, air: 1 } })).toBe("metal");
    expect(chooseAttunement({ elements: ELEMENTS, current: "water", targetsByElement: { water: 3, wood: 3, air: 1 } })).toBe("water");
    expect(chooseAttunement({ elements: ELEMENTS, current: "fire", targetsByElement: { water: 3, wood: 3 } })).toBe("water");
  });
  it("keeps the current element when nothing has a target, and falls back to the first element when none is current", () => {
    expect(chooseAttunement({ elements: ELEMENTS, current: "earth", targetsByElement: {} })).toBe("earth");
    expect(chooseAttunement({ elements: ELEMENTS, current: null, targetsByElement: {} })).toBe("air");
    expect(chooseAttunement({ elements: [], current: null, targetsByElement: { air: 1 } })).toBeNull();
  });
});

describe("switchAttunement (#1980)", () => {
  const actorWith = (item, { options } = {}) => ({ items: Object.assign([item], { get: () => item }), getRollOptions: options ?? optionsOf(item) });
  it("writes the selection into a copy of the rule array and confirms the roll option followed (compendium rule, no selection)", async () => {
    const item = attunement();
    const before = item.system.rules;
    const result = await switchAttunement(actorWith(item), "wood", TABLE);
    expect(result).toEqual({ switched: true });
    const changes = item.update.mock.calls[0][0]["system.rules"];
    expect(changes[0]).toMatchObject({ key: "RollOption", option: "elemental-attunement", selection: "wood" });
    expect(changes[1]).toEqual(before[1]);
    expect(before[0].selection).toBeUndefined();
  });
  it("writes over a live rule that already has a selection", async () => {
    const item = attunement({ selection: "air" });
    const actor = actorWith(item);
    expect(await switchAttunement(actor, "earth", TABLE)).toEqual({ switched: true });
    expect(actor.getRollOptions()).toContain("elemental-attunement:earth");
  });
  it("reports switched: false with a note when the roll option did not follow, and never assumes", async () => {
    const item = attunement({ selection: "air", follows: false });
    const result = await switchAttunement(actorWith(item), "earth", TABLE);
    expect(result.switched).toBe(false);
    expect(result.note).toMatch(/earth/);
  });
  it("reports switched: false when the roll options cannot be read, the element is unknown, or the item is missing", async () => {
    const item = attunement();
    expect((await switchAttunement(actorWith(item, { options: () => null }), "wood", TABLE)).switched).toBe(false);
    const unknown = attunement();
    expect((await switchAttunement(actorWith(unknown), "plasma", TABLE)).switched).toBe(false);
    expect(unknown.update).not.toHaveBeenCalled();
    expect((await switchAttunement({ items: [] }, "wood", TABLE)).switched).toBe(false);
  });
  it("reports switched: false when the write throws", async () => {
    const item = attunement();
    item.update.mockRejectedValue(new Error("denied"));
    const result = await switchAttunement(actorWith(item), "wood", TABLE);
    expect(result.switched).toBe(false);
    expect(result.note).toMatch(/denied/);
  });
  it("findAttunement matches only the reviewed item (name and text), not any item with a similar rule", () => {
    const item = attunement();
    expect(findAttunement({ items: [item] }, TABLE)?.item).toBe(item);
    const changed = attunement();
    changed.system.description = { value: "changed" };
    expect(findAttunement({ items: [changed] }, TABLE)).toBeNull();
  });
});

// A font at gx 0, foes placed to favour one element. The font is attuned to `current`.
function world({ foes, current = "air", selection = current, remaining = 3, withAbilities = true }) {
  const ea = attunement({ selection });
  const items = [
    ea,
    ...(withAbilities ? [fontItem("Tempest Charge", "tc1"), fontItem("Overflowing Tide", "ot1"), fontItem("Serrated Flurry", "sf1"), fontItem("Briar's Hold", "bh1"), fontItem("Elemental Eruption", "ee1")] : []),
  ];
  const w = selfWorld({ items, foes, options: [`elemental-attunement:${current}`], remaining });
  w.mover.actor.getRollOptions = optionsOf(ea);
  return { ...w, ea };
}
const offers = async (w, remaining = 3) => (await computeNpcSelfEntries(w.combat, w.mover, remaining)).filter((e) => e.family === "attunementSwitch");

describe("the one-action switch candidates (#1980)", () => {
  it("offers a cost-1 candidate per other element whose abilities reach more creatures than the current element's", async () => {
    // Two creatures adjacent: metal (Serrated Flurry needs two in reach) and earth/wood/water reach them; air reaches them too
    // only through a move, but both are already in reach, so the current element (air) reaches 0 (Tempest Charge refuses in-reach).
    const w = world({ foes: [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2)], current: "air" });
    const out = await offers(w);
    expect(out.length).toBeGreaterThan(0);
    for (const e of out) expect(e).toMatchObject({ family: "attunementSwitch", name: "Elemental Attunement", cost: 1, itemId: "ea1" });
    expect(out.map((e) => e.effect)).not.toContain("air");
    expect(out.map((e) => e.effect)).toContain("metal");
  });
  it("is not offered when the current element already reaches the most creatures", async () => {
    const w = world({ foes: [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2)], current: "metal" });
    expect((await offers(w)).map((e) => e.effect)).not.toContain("water");
    const metalOnly = await offers(w);
    for (const e of metalOnly) expect(e.effect).not.toBe("metal");
  });
  it("is not offered with no creature in range, with no actions, or without the reviewed item", async () => {
    expect(await offers(world({ foes: [saveFoe("far", 20, 1)], current: "air" }))).toEqual([]);
    expect(await offers(world({ foes: [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2)], current: "air" }), 0)).toEqual([]);
    const w = world({ foes: [saveFoe("f1", 1, 1)], current: "air" });
    const item = w.mover.actor.itemTypes.action.find((i) => i.id === "ea1");
    item.system.description = { value: "changed" };
    expect(await offers(w)).toEqual([]);
  });
  it("is not offered when the roll options are unreadable (the current element is unknown)", async () => {
    const w = world({ foes: [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2)], current: "air" });
    w.mover.actor.getRollOptions = () => null;
    expect(await offers(w)).toEqual([]);
  });
  it("works with the compendium rule (no selection): the default is the first suboption", async () => {
    const w = world({ foes: [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2)], current: "air", selection: undefined });
    expect((await offers(w)).length).toBeGreaterThan(0);
  });
});

describe("executing the switch (#1980)", () => {
  const candidate = (effect) => ({ type: "npcSelf", family: "attunementSwitch", itemId: "ea1", effect, targetId: null });
  it("switches the attunement and reports it; no attack is made", async () => {
    const w = world({ foes: [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2)], current: "air" });
    const result = await executeNpcSelfCandidate(w.combat, w.mover, candidate("metal"));
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(result.text).toMatch(/metal/);
    expect(w.mover.actor.getRollOptions()).toContain("elemental-attunement:metal");
  });
  it("refuses the element it is already attuned to, an unknown element, and a write the system ignored", async () => {
    const w = world({ foes: [saveFoe("f1", 1, 1)], current: "air" });
    expect(await executeNpcSelfCandidate(w.combat, w.mover, candidate("air"))).toMatchObject({ performed: false });
    expect(await executeNpcSelfCandidate(w.combat, w.mover, candidate("plasma"))).toMatchObject({ performed: false });
    expect(w.ea.update).not.toHaveBeenCalled();
    const ignored = world({ foes: [saveFoe("f1", 1, 1)], current: "air" });
    ignored.ea.update.mockImplementation(async () => {});
    const result = await executeNpcSelfCandidate(ignored.combat, ignored.mover, candidate("metal"));
    expect(result).toMatchObject({ performed: false });
    expect(result.gmNote).toMatch(/metal/);
  });
});

describe("the free switch at initiative (#1980)", () => {
  const plain = (combatant) => ({ ...combatant });
  it("applyInitiativeReactions calls deps.attunement once per non-party combatant and records who switched", async () => {
    const a = { id: "a", actor: { id: "a", items: [] } };
    const b = { id: "b", actor: { id: "b", items: [] } };
    const party = { id: "p", actor: { id: "p", items: [] } };
    const attunement = vi.fn(async (c) => (c.id === "a" ? { switched: true, element: "metal" } : { switched: false }));
    const combat = { getFlag: () => undefined, setFlag: vi.fn() };
    const result = await applyInitiativeReactions(combat, [a, b, party], { partyIds: new Set(["p"]), attunement });
    expect(attunement.mock.calls.map((c) => c[0].id)).toEqual(["a", "b"]);
    expect(result.attunements).toEqual(["a"]);
  });
  it("an attunement dep that throws never stops the others", async () => {
    const attunement = vi.fn(async (c) => { if (c.id === "a") throw new Error("boom"); return { switched: true }; });
    const result = await applyInitiativeReactions({ getFlag: () => undefined, setFlag: vi.fn() }, [{ id: "a", actor: { items: [] } }, { id: "b", actor: { items: [] } }], { attunement });
    expect(result.attunements).toEqual(["b"]);
  });
  it("without the dep nothing changes", async () => {
    const result = await applyInitiativeReactions({ getFlag: () => undefined, setFlag: vi.fn() }, [plain({ id: "a", actor: { items: [] } })], {});
    expect(result.attunements).toEqual([]);
  });
});

describe("switchAttunementAtInitiative (#1980)", () => {
  it("attunes to the element whose abilities reach the most creatures from the opening positions", async () => {
    // Four creatures within 20 feet and two in reach: water and wood reach 4, metal 2, earth 2, air 0 (all in reach).
    const foes = [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2), saveFoe("f3", 3, 1), saveFoe("f4", 4, 1)];
    const w = world({ foes, current: "air" });
    const result = await switchAttunementAtInitiative(w.combat, w.mover);
    expect(result.switched).toBe(true);
    expect(["water", "wood"]).toContain(result.element);
    expect(w.mover.actor.getRollOptions()).toContain(`elemental-attunement:${result.element}`);
  });
  it("a lone far creature favours air (Tempest Charge reaches it); none keeps the current element and writes nothing", async () => {
    const far = world({ foes: [saveFoe("f1", 8, 1)], current: "wood" });
    const out = await switchAttunementAtInitiative(far.combat, far.mover);
    expect(out).toMatchObject({ switched: true, element: "air" });
    const none = world({ foes: [saveFoe("f1", 40, 1)], current: "earth" });
    expect(await switchAttunementAtInitiative(none.combat, none.mover)).toEqual({ switched: false });
    expect(none.ea.update).not.toHaveBeenCalled();
  });
  it("keeps the current element on a tie and does nothing when the font is not a reviewed Totum Font", async () => {
    const tie = world({ foes: [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2)], current: "metal" });
    expect((await switchAttunementAtInitiative(tie.combat, tie.mover)).switched).toBe(false);
    const other = world({ foes: [saveFoe("f1", 1, 1)], current: "air" });
    other.mover.actor.items = [];
    expect(await switchAttunementAtInitiative(other.combat, other.mover)).toEqual({ switched: false });
  });
  it("reports the system ignoring the write instead of assuming it", async () => {
    const w = world({ foes: [saveFoe("f1", 8, 1)], current: "wood" });
    w.ea.update.mockImplementation(async () => {});
    const result = await switchAttunementAtInitiative(w.combat, w.mover);
    expect(result.switched).toBe(false);
    expect(result.note).toMatch(/air/);
  });
});
