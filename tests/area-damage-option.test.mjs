import { describe, it, expect } from "vitest";
import { areaDamageOptionsFor } from "../scripts/area-damage-option.mjs";

// #3385: pf2e adds `area-damage` to a spell's roll options when it has an area and a damaging effect (pf2e.mjs getRollOptions); an NPC
// ability's @Damage enricher carries it as `options:area-damage`. LIVE shape: spell.system.area an object, spell.damageKinds a Set;
// compendium shape: system.area an object/null and system.damage an object keyed by id.
const liveSpell = (area, kinds = ["damage"]) => ({ type: "spell", system: { area, damage: {} }, damageKinds: new Set(kinds) });
const packSpell = (area, damage) => ({ type: "spell", system: { area, damage } });
const ability = (html) => ({ type: "action", system: { description: { value: html } } });

describe("areaDamageOptionsFor", () => {
  it("a live-shaped area damage spell gives the option", () => {
    expect(areaDamageOptionsFor({ item: liveSpell({ type: "burst", value: 20 }) })).toEqual(["area-damage"]);
  });
  it("a live-shaped spell with an area but no damaging effect gives none (a healing burst)", () => {
    expect(areaDamageOptionsFor({ item: liveSpell({ type: "burst", value: 30 }, ["healing"]) })).toEqual([]);
  });
  it("a live-shaped single-target spell (area null) gives none", () => {
    expect(areaDamageOptionsFor({ item: liveSpell(null) })).toEqual([]);
  });
  it("a compendium-shaped spell with an area and a damage object gives the option", () => {
    const damage = { abc: { formula: "6d6", type: "fire", kinds: ["damage"] } };
    expect(areaDamageOptionsFor({ item: packSpell({ type: "burst", value: 20 }, damage) })).toEqual(["area-damage"]);
  });
  it("a compendium-shaped area spell whose only kind is healing, or that has no damage, gives none", () => {
    expect(areaDamageOptionsFor({ item: packSpell({ type: "emanation", value: 30 }, { h: { formula: "2d8", type: "vitality", kinds: ["healing"] } }) })).toEqual([]);
    expect(areaDamageOptionsFor({ item: packSpell({ type: "burst", value: 10 }, {}) })).toEqual([]);
  });
  it("a damageKinds given as an Array reads the same as a Set", () => {
    expect(areaDamageOptionsFor({ item: { system: { area: { type: "burst", value: 10 } }, damageKinds: ["damage"] } })).toEqual(["area-damage"]);
    expect(areaDamageOptionsFor({ item: { system: { area: { type: "burst", value: 10 } }, damageKinds: ["healing"] } })).toEqual([]);
  });
  it("a compendium-shaped single-target spell gives none", () => {
    expect(areaDamageOptionsFor({ item: packSpell(null, { a: { formula: "4d6", type: "fire", kinds: ["damage"] } }) })).toEqual([]);
  });
  it("an NPC ability whose @Damage carries options:area-damage gives the option", () => {
    expect(areaDamageOptionsFor({ item: ability("<p>Deals @Damage[3d6[fire]|options:area-damage] damage</p>") })).toEqual(["area-damage"]);
  });
  it("an option list with extra options still counts", () => {
    expect(areaDamageOptionsFor({ item: ability("@Damage[(1d8+4)[slashing]|options:area-damage,sinful-bite]") })).toEqual(["area-damage"]);
    expect(areaDamageOptionsFor({ item: ability("@Damage[2d6[fire]|options:sinful-bite,area-damage]") })).toEqual(["area-damage"]);
  });
  it("Spreading Flames' @Damage with no option gives none, even though it hits several creatures", () => {
    expect(areaDamageOptionsFor({ item: ability("<p>@Damage[3d6[fire]] damage to each creature adjacent</p>") })).toEqual([]);
  });
  it("an option that merely contains the text (not-area-damage) is not area-damage", () => {
    expect(areaDamageOptionsFor({ item: ability("@Damage[3d6[fire]|options:not-area-damage]") })).toEqual([]);
  });
  it("the text input is read like an item's description", () => {
    expect(areaDamageOptionsFor({ text: "@Damage[4d6[fire]|options:area-damage]" })).toEqual(["area-damage"]);
    expect(areaDamageOptionsFor({ text: "@Damage[4d6[fire]]" })).toEqual([]);
  });
  it("a caller that knows its geometry passes an area shape", () => {
    expect(areaDamageOptionsFor({ area: "emanation" })).toEqual(["area-damage"]);
    expect(areaDamageOptionsFor({ area: "burst" })).toEqual(["area-damage"]);
  });
  it("an empty, blank or null area gives none", () => {
    expect(areaDamageOptionsFor({ area: "" })).toEqual([]);
    expect(areaDamageOptionsFor({ area: "  " })).toEqual([]);
    expect(areaDamageOptionsFor({ area: null })).toEqual([]);
  });
  it("no input, null item or an item with no system gives none", () => {
    expect(areaDamageOptionsFor()).toEqual([]);
    expect(areaDamageOptionsFor({})).toEqual([]);
    expect(areaDamageOptionsFor({ item: null })).toEqual([]);
    expect(areaDamageOptionsFor({ item: {} })).toEqual([]);
  });
  it("returns a fresh Array each call (callers may hand it on)", () => {
    const a = areaDamageOptionsFor({ area: "burst" });
    a.push("x");
    expect(areaDamageOptionsFor({ area: "burst" })).toEqual(["area-damage"]);
  });
});
