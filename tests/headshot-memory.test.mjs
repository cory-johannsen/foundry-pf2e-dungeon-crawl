// #1879: Headshot's pure helpers -- "if you've damaged the target within the last minute with the same weapon" --
// and the headless list ("Creatures with no head (such as dullahans or oozes) are immune").
//
// LIVE shapes (read-only query of the 14.371 world, pf2e 8.7.2): an NPC actor's `system.traits.value` is an Array of
// trait slugs while `actor.traits` is a Set; an NPC actor has no `slug` of its own, only its `name` (and a compendium
// source). Both trait shapes are covered below, and a creature is recognised by either.
import { describe, it, expect } from "vitest";
import { HEADLESS_CREATURES, HEADSHOT_IMMUNITY_SECONDS, HEADSHOT_WINDOW_SECONDS, damagedWithinMinute, headshotMemoryFromFlag, headshotMemoryToFlag, isHeadless, rememberDamage } from "../scripts/firearm-state.mjs";

const hit = { targetId: "orc", weaponKey: "flintlock-pistol" };

describe("rememberDamage / damagedWithinMinute", () => {
  it("the window is one minute (60 s, ten rounds) and the immunity one day", () => {
    expect(HEADSHOT_WINDOW_SECONDS).toBe(60);
    expect(HEADSHOT_IMMUNITY_SECONDS).toBe(86400);
  });
  it("a hit made ten rounds (60 s) earlier counts; one made eleven (66 s) earlier does not", () => {
    const memory = rememberDamage({}, { ...hit, worldTime: 1000 });
    expect(damagedWithinMinute(memory, { ...hit, worldTime: 1060 })).toBe(true);
    expect(damagedWithinMinute(memory, { ...hit, worldTime: 1061 })).toBe(false);
    expect(damagedWithinMinute(memory, { ...hit, worldTime: 1066 })).toBe(false);
  });
  it("the same moment counts", () => {
    expect(damagedWithinMinute(rememberDamage({}, { ...hit, worldTime: 1000 }), { ...hit, worldTime: 1000 })).toBe(true);
  });
  it("a different weapon or a different target does not", () => {
    const memory = rememberDamage({}, { ...hit, worldTime: 1000 });
    expect(damagedWithinMinute(memory, { ...hit, weaponKey: "hand-crossbow", worldTime: 1010 })).toBe(false);
    expect(damagedWithinMinute(memory, { ...hit, targetId: "goblin", worldTime: 1010 })).toBe(false);
  });
  it("a later hit refreshes the minute", () => {
    let memory = rememberDamage({}, { ...hit, worldTime: 1000 });
    memory = rememberDamage(memory, { ...hit, worldTime: 1050 });
    expect(damagedWithinMinute(memory, { ...hit, worldTime: 1100 })).toBe(true);
    expect(damagedWithinMinute(memory, { ...hit, worldTime: 1111 })).toBe(false);
  });
  it("the memory is pruned on every write: entries older than a minute (and empty targets) are dropped", () => {
    let memory = rememberDamage({}, { targetId: "old", weaponKey: "a", worldTime: 100 });
    memory = rememberDamage(memory, { targetId: "orc", weaponKey: "a", worldTime: 150 });
    memory = rememberDamage(memory, { targetId: "orc", weaponKey: "b", worldTime: 300 });
    expect(memory).toEqual({ orc: { b: 300 } });
  });
  it("is pure: the memory passed in is not mutated", () => {
    const before = { orc: { "flintlock-pistol": 990 } };
    const copy = structuredClone(before);
    rememberDamage(before, { ...hit, worldTime: 1000 });
    expect(before).toEqual(copy);
  });
  it("an empty, missing or malformed memory is false, and a malformed write recovers", () => {
    for (const bad of [undefined, null, {}, [], "x", 7, { orc: null }, { orc: "x" }, { orc: { "flintlock-pistol": "soon" } }, { orc: { "flintlock-pistol": NaN } }]) {
      expect(damagedWithinMinute(bad, { ...hit, worldTime: 1000 })).toBe(false);
    }
    expect(rememberDamage("garbage", { ...hit, worldTime: 1000 })).toEqual({ orc: { "flintlock-pistol": 1000 } });
  });
  it("a hit stamped in the future (the clock was set back) never counts", () => {
    expect(damagedWithinMinute({ orc: { "flintlock-pistol": 2000 } }, { ...hit, worldTime: 1000 })).toBe(false);
  });
  it("missing ids or time are false and are not written", () => {
    const memory = rememberDamage({}, { ...hit, worldTime: 1000 });
    expect(damagedWithinMinute(memory, { targetId: null, weaponKey: "flintlock-pistol", worldTime: 1000 })).toBe(false);
    expect(damagedWithinMinute(memory, { ...hit, worldTime: undefined })).toBe(false);
    expect(rememberDamage(memory, { targetId: "orc", weaponKey: null, worldTime: 1000 })).toEqual(memory);
    expect(rememberDamage(memory, { ...hit, worldTime: undefined })).toEqual(memory);
  });
});

describe("isHeadless", () => {
  const actor = ({ name = "Creature", traitsArray, traitsSet } = {}) => ({
    name,
    ...(traitsSet ? { traits: new Set(traitsSet) } : {}),
    system: { traits: { value: traitsArray ?? [] } },
  });
  it("lists oozes, dullahans and headless rustlers, each with a reason", () => {
    expect(HEADLESS_CREATURES.length).toBeGreaterThanOrEqual(3);
    for (const entry of HEADLESS_CREATURES) expect(entry.reason).toMatch(/\S/);
    expect(HEADLESS_CREATURES.map((e) => e.trait ?? e.slug)).toEqual(expect.arrayContaining(["ooze", "dullahan", "headless-rustler"]));
  });
  it("an ooze is headless by its trait, whichever live shape carries it (Array under system, or the Set)", () => {
    expect(isHeadless(actor({ traitsArray: ["ooze"] }))).toBe(true);
    expect(isHeadless(actor({ traitsSet: ["ooze"] }))).toBe(true);
    expect(isHeadless(actor({ traitsArray: ["ooze"], traitsSet: ["ooze"] }))).toBe(true);
  });
  it("a dullahan and a headless rustler are headless by name (an NPC actor has no slug of its own)", () => {
    expect(isHeadless(actor({ name: "Dullahan" }))).toBe(true);
    expect(isHeadless(actor({ name: "Headless Rustler" }))).toBe(true);
    expect(isHeadless(actor({ name: "Dullahan (Elite)" }))).toBe(true);
    expect(isHeadless(actor({ name: "Elite Dullahan" }))).toBe(true);
    expect(isHeadless(actor({ name: "  dullahan " }))).toBe(true);
  });
  it("an orc, an ettin (redundant heads: not headless) and an unreadable actor are not headless", () => {
    expect(isHeadless(actor({ name: "Orc Brute", traitsArray: ["humanoid", "orc"] }))).toBe(false);
    expect(isHeadless(actor({ name: "Ettin", traitsArray: ["giant"] }))).toBe(false);
    expect(isHeadless(null)).toBe(false);
    expect(isHeadless({})).toBe(false);
  });
  it("a name that merely contains a listed slug is not headless", () => {
    expect(isHeadless(actor({ name: "Dullahan Hunter" }))).toBe(false);
  });
});

describe("the stored form: an array, because setFlag merges nested objects and would keep a pruned entry", () => {
  it("round-trips", () => {
    const memory = { orc: { a: 1000, b: 1010 }, goblin: { a: 1020 } };
    const flag = headshotMemoryToFlag(memory);
    expect(Array.isArray(flag)).toBe(true);
    expect(flag).toHaveLength(3);
    expect(headshotMemoryFromFlag(flag)).toEqual(memory);
  });
  it("reads anything malformed as empty and skips bad entries", () => {
    for (const bad of [undefined, null, {}, "x", 5]) expect(headshotMemoryFromFlag(bad)).toEqual({});
    expect(headshotMemoryFromFlag([null, 3, { targetId: "orc" }, { targetId: "orc", weaponKey: "a", at: "soon" }, { targetId: "orc", weaponKey: "a", at: 5 }])).toEqual({ orc: { a: 5 } });
    expect(headshotMemoryToFlag("garbage")).toEqual([]);
  });
});
