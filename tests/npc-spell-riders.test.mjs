import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { findSpellRider, validateSpellRiderTable, setSpellRiderTable, loadSpellRiderTable } from "../scripts/npc-spell-riders.mjs";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";

// #1047: the real compendium items (see the fixture's source line).
const fixture = JSON.parse(readFileSync(new URL("./fixtures/npc-spell-riders.json", import.meta.url), "utf8"));
const table = JSON.parse(readFileSync(new URL("../data/npc-spell-riders.json", import.meta.url), "utf8"));
const byActor = (actor) => fixture.entries.find((e) => e.actor === actor).item;
const withText = (item, text) => ({ ...item, system: { ...item.system, description: { value: text } } });

describe("the shipped reviewed table", () => {
  it("validates with no problems", () => {
    const { entries, problems } = validateSpellRiderTable(table);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(5);
  });
});

describe("findSpellRider", () => {
  const dispel = { shape: "dispelRider", params: { spellSlug: "dispel-magic", oncePerRound: true } };
  for (const actor of ["balor", "leydroth", "treerazer"]) {
    it(`matches ${actor}'s Dispelling Strike as a rider`, () => {
      expect(findSpellRider(byActor(actor), table)).toMatchObject(dispel);
    });
  }
  it("matches Dimensional Ambush", () => {
    expect(findSpellRider(byActor("katpaskir"), table)).toMatchObject({
      shape: "castThenStrike",
      cost: 2,
      params: { spellSlug: "translocate", extraDice: 3, mapCount: 2 },
    });
  });
  it("matches Drain Magic with its last-action requirement", () => {
    const found = findSpellRider(byActor("vanyver"), table);
    expect(found).toMatchObject({ shape: "lastActionDispel", cost: 1, params: { spellSlug: "dispel-magic", limb: "jaws", tempHpMultiplier: 2 } });
    expect(found.requirement.lastAction).toEqual([{ type: "lastStrikeHit" }, { type: "lastStrikeLimb", value: "jaws" }]);
  });
  it("returns null for a one-word text change", () => {
    const item = byActor("katpaskir");
    const text = item.system.description.value.replace("three extra dice", "four extra dice");
    expect(findSpellRider(withText(item, text), table)).toBeNull();
  });
  it("returns null for a renamed item, a missing item and a non-action item", () => {
    expect(findSpellRider({ ...byActor("vanyver"), name: "Siphon Magic" }, table)).toBeNull();
    expect(findSpellRider(null, table)).toBeNull();
    expect(findSpellRider({ ...byActor("vanyver"), type: "feat" }, table)).toBeNull();
  });
  it("an empty table matches nothing", () => {
    expect(findSpellRider(byActor("vanyver"), [])).toBeNull();
    expect(findSpellRider(byActor("vanyver"), undefined)).toBeNull();
  });
});

describe("validateSpellRiderTable", () => {
  it("drops an entry with an unknown shape or a malformed hash", () => {
    const good = table.entries[0];
    const { entries, problems } = validateSpellRiderTable({ entries: [good, { ...good, name: "X", shape: "nope" }, { ...good, name: "Y", descriptionHash: "zz" }] });
    expect(entries).toHaveLength(1);
    expect(problems).toHaveLength(2);
  });
});

describe("loadSpellRiderTable", () => {
  it("never rejects, and an unavailable table is empty", async () => {
    setSpellRiderTable(null);
    await expect(loadSpellRiderTable()).resolves.toEqual([]);
  });
});

describe("parseStrikePlusAbility consults the reviewed table", () => {
  it("returns the new shapes for Dimensional Ambush and Drain Magic", () => {
    setSpellRiderTable(table.entries);
    expect(parseStrikePlusAbility(byActor("katpaskir"))).toMatchObject({ shape: "castThenStrike", cost: 2 });
    expect(parseStrikePlusAbility(byActor("vanyver"))).toMatchObject({ shape: "lastActionDispel", cost: 1 });
  });
  it("never returns a Dispelling Strike as a Strike candidate", () => {
    setSpellRiderTable(table.entries);
    for (const actor of ["balor", "leydroth", "treerazer"]) expect(parseStrikePlusAbility(byActor(actor))).toBeNull();
  });
  it("still returns null for the unrelated oneOffRider items of the long-tail golden", () => {
    setSpellRiderTable(table.entries);
    const golden = JSON.parse(readFileSync(new URL("./fixtures/npc-strike-long-tail.json", import.meta.url), "utf8"));
    const rows = golden.groups.filter((g) => !["Dimensional Ambush", "Drain Magic"].includes(g.name) && g.family === "oneOffRider");
    expect(rows.length).toBeGreaterThan(50);
    for (const row of rows) expect(parseStrikePlusAbility(row.sample.item), row.name).toBeNull();
  });
  it("an empty table turns the abilities off", () => {
    setSpellRiderTable([]);
    expect(parseStrikePlusAbility(byActor("katpaskir"))).toBeNull();
    expect(parseStrikePlusAbility(byActor("vanyver"))).toBeNull();
  });
});
