// #2233: sneak attack detection for strike sounds. Live shapes (pf2e 8.7.2, pf2e.mjs):
//  - the attack message's flags.pf2e.context.options is an Array (CheckContext serialisation, `Array.from(t.options).sort()`,
//    ~line 18391); an in-memory roll context holds a Set (`new Set(o)` at the end of createRollOptions, ~line 14877);
//  - the Strike item's getRollOptions("item") holds `item:tag:<tag>` for each system.traits.otherTags entry (~line 46953);
//  - class-features/sneak-attack adds the `sneak-attack` other-tag by an ItemAlteration and the off-guard option on target.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { attackIsSneakAttack } from "../scripts/npc-own-event.mjs";
import { strikeSoundContext } from "../scripts/dungeon-combat.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const TAG = "item:tag:sneak-attack";
const OFF = "target:condition:off-guard";
const msg = (options) => ({ flags: { pf2e: { context: { options } } } });
const asArray = (...o) => msg(o);
const asSet = (...o) => msg(new Set(o));

describe("attackIsSneakAttack (#2233)", () => {
  it("both options as the live Array: true", () => expect(attackIsSneakAttack(asArray("a", TAG, OFF))).toBe(true));
  it("both options as a Set: true", () => expect(attackIsSneakAttack(asSet(TAG, OFF))).toBe(true));
  it("only the tag: false", () => {
    expect(attackIsSneakAttack(asArray(TAG))).toBe(false);
    expect(attackIsSneakAttack(asSet(TAG))).toBe(false);
  });
  it("only off-guard: false", () => {
    expect(attackIsSneakAttack(asArray(OFF))).toBe(false);
    expect(attackIsSneakAttack(asSet(OFF))).toBe(false);
  });
  it("neither: false", () => expect(attackIsSneakAttack(asArray("x"))).toBe(false));
  it("no message, flags or options, or options that are not a collection: false without throwing", () => {
    for (const m of [undefined, null, {}, { flags: {} }, { flags: { pf2e: {} } }, msg(undefined), msg("target:condition:off-guard"), msg(42), msg({ [TAG]: 1 })]) {
      expect(attackIsSneakAttack(m)).toBe(false);
    }
  });
  it("tag only on the item (getRollOptions returns the Array) plus off-guard on the message: true", () => {
    expect(attackIsSneakAttack(asArray(OFF), { getRollOptions: () => ["item:rapier", TAG] })).toBe(true);
    expect(attackIsSneakAttack(asSet(OFF), { getRollOptions: () => new Set([TAG]) })).toBe(true);
  });
  it("the item's tag without off-guard is still false", () => {
    expect(attackIsSneakAttack(asArray("x"), { getRollOptions: () => [TAG] })).toBe(false);
  });
  it("a throwing or odd getRollOptions: false", () => {
    expect(attackIsSneakAttack(asArray(OFF), { getRollOptions: () => { throw new Error("boom"); } })).toBe(false);
    expect(attackIsSneakAttack(asArray(OFF), { getRollOptions: () => null })).toBe(false);
    expect(attackIsSneakAttack(asArray(OFF), {})).toBe(false);
  });
});

describe("strikeSoundContext (#2233)", () => {
  const target = { actor: { system: { attributes: { shield: { raised: false } } } } };
  const item = { isRanged: false, system: { group: "sword", damage: { damageType: "piercing" } } };
  it("carries sneakAttack true for the live-shaped message", () => {
    expect(strikeSoundContext({ item }, target, asArray(TAG, OFF)).sneakAttack).toBe(true);
    expect(strikeSoundContext({ item }, target, asSet(TAG, OFF)).sneakAttack).toBe(true);
  });
  it("is false for an NPC synthetic Strike with no options, and with no message at all", () => {
    const npcItem = { isRanged: false, system: { damageRolls: { a: { damageType: "slashing" } } } };
    expect(strikeSoundContext({ item: npcItem }, target, { flags: { pf2e: { context: {} } } }).sneakAttack).toBe(false);
    expect(strikeSoundContext({ item: npcItem }, target).sneakAttack).toBe(false);
  });
  it("keeps the existing fields", () => {
    expect(strikeSoundContext({ item }, target, asArray(OFF))).toMatchObject({ isRanged: false, weaponGroup: "sword", damageType: "piercing", blocked: false, sneakAttack: false });
  });
});

describe("both Strike call sites pass the attack message (#2233)", () => {
  const src = readCombatSource();
  it("every strikeSoundContext call passes attackMessage", () => {
    const calls = [...src.matchAll(/(?<!function )strikeSoundContext\(strike, target(?:, ([^)]*))?\)/g)];
    expect(calls.length).toBe(2);
    for (const c of calls) expect(c[1]).toBe("attackMessage");
  });
});
