import { describe, it, expect } from "vitest";
import { hasBlood, lastStrikeTargetId, BLEED_ROLL_OPTIONS } from "../scripts/blood-target.mjs";

// #2368: "a target with blood" is "not immune to bleed" (the rules' own Bloodsense gloss; no rule defines the set). The live shape
// (read-only, 2026-12-13): `actor.attributes.immunities` is an Array of pf2e `Immunity` objects ({ type, exceptions, test(optionSet) }),
// and `actor.system.attributes.immunities` holds the very same prepared objects; the compendium shape is plain { type, exceptions } rows.

/** A live-shaped Immunity: `test` mirrors IWR#test (the type's roll options, minus the exceptions'). */
const MATCH = { bleed: true, "object-immunities": true, "all-damage": true, physical: true };
const liveImmunity = (type, exceptions = []) => ({
  type, exceptions,
  test: (opts) => !!MATCH[type] && opts.has(type === "physical" ? "damage:category:physical" : "damage") && !exceptions.some((e) => !!MATCH[e?.type ?? e]),
});
const live = (immunities, traits = []) => ({ traits: new Set(traits), attributes: { immunities }, system: { attributes: { immunities }, traits: { value: [...traits] } } });
const source = (immunities, traits = []) => ({ system: { attributes: { immunities }, traits: { value: traits } } });

describe("hasBlood: not immune to bleed", () => {
  it("the system's own roll options for bleed damage are the test input", () => {
    expect([...BLEED_ROLL_OPTIONS]).toEqual(["damage", "damage:type:bleed", "damage:category:physical"]);
  });
  it("LIVE shape: a creature with no immunities has blood", () => {
    expect(hasBlood(live([]))).toBe(true);
  });
  it.each(["bleed", "object-immunities", "all-damage", "physical"])("LIVE shape: an Immunity of type %s means no blood", (type) => {
    expect(hasBlood(live([liveImmunity("poison"), liveImmunity(type)]))).toBe(false);
  });
  it("LIVE shape: unrelated immunities keep the blood (a Hexmoth's acid, poison, mental)", () => {
    expect(hasBlood(live([liveImmunity("acid"), liveImmunity("poison"), liveImmunity("mental")]))).toBe(true);
  });
  it("LIVE shape: an immunity with a bleed exception does not count (as the system's predicate)", () => {
    expect(hasBlood(live([liveImmunity("object-immunities", ["bleed"])]))).toBe(true);
  });
  it("COMPENDIUM shape: plain { type, exceptions } rows", () => {
    expect(hasBlood(source([{ type: "bleed" }, { type: "poison" }]))).toBe(false);
    expect(hasBlood(source([{ type: "object-immunities", exceptions: [] }]))).toBe(false);
    expect(hasBlood(source([{ type: "acid" }]))).toBe(true);
    expect(hasBlood(source([]))).toBe(true);
    expect(hasBlood(source([{ type: "object-immunities", exceptions: ["bleed"] }]))).toBe(true);
    expect(hasBlood(source([{ type: "all-damage", exceptions: [{ type: "bleed" }] }]))).toBe(true);
  });
  it("traits do not decide it: an undead WITHOUT a bleed immunity (a vampire) has blood, a construct WITH one does not", () => {
    expect(hasBlood(live([], ["undead", "vampire"]))).toBe(true);
    expect(hasBlood(live([liveImmunity("bleed")], ["construct"]))).toBe(false);
  });
  it("an unreadable actor fails closed (no blood)", () => {
    for (const bad of [null, undefined, {}, { system: {} }, { attributes: {} }, { attributes: { immunities: "bleed" } }, { system: { attributes: { immunities: null } } }]) expect(hasBlood(bad), JSON.stringify(bad)).toBe(false);
  });
  it("a row that cannot be read fails closed too", () => {
    expect(hasBlood(source([null]))).toBe(false);
    expect(hasBlood(source([{ exceptions: [] }]))).toBe(false);
  });
});

describe("lastStrikeTargetId", () => {
  const rec = (strike, type = "npcStrike") => ({ type, index: 1, strike });
  const strike = (over = {}) => ({ limb: "feeding-tendril", targetId: "t1", hit: true, degree: "success", dealtDamage: true, damageTypes: [], anyHit: true, allHit: true, ...over });
  it("a hitting Strike with the limb gives its target (hyphenated slug vs spaced name)", () => {
    expect(lastStrikeTargetId(rec(strike()), "feeding tendril")).toBe("t1");
    expect(lastStrikeTargetId(rec(strike()), "feeding-tendril")).toBe("t1");
    expect(lastStrikeTargetId(rec(strike({ limb: "proboscis" })), "proboscis")).toBe("t1");
  });
  it.each([
    ["a miss", rec(strike({ hit: false, degree: "failure" }))],
    ["another limb", rec(strike({ limb: "fist" }))],
    ["no record", null],
    ["a non-Strike action", { type: "stride", index: 1, strike: null }],
    ["a Strike with no target", rec(strike({ targetId: null }))],
    ["a non-Strike type carrying a strike", rec(strike(), "other")],
  ])("%s gives nothing", (_n, last) => {
    expect(lastStrikeTargetId(last, "feeding tendril")).toBeNull();
  });
});
