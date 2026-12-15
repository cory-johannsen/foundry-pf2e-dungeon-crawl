import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { landedDamage, splitDamage, isSplitEligible } from "../scripts/share-life.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2359: the pure Share Life split. RECORDED DEVIATION D1 (owner decision 2026-12-14, option c): D is the damage that LANDED on the host after its own
// resistances/weaknesses/immunities; RAW halves first and then applies the host's IWR. The HP objects carry the live shape (`system.attributes.hp`
// { value, max, temp } numbers) beside the plain { value, temp } pair; the real pack HP of the three guardians is read through the data-dir check.
const { packsDir } = resolvePf2eDataDir();
const havePack = checkPf2eDataDir().ok;
const REAL = [
  ["Chakanaj", "night-of-the-gray-death-bestiary/chakanaj.json"],
  ["Tattoo Guardian", "pathfinder-bestiary-3/tattoo-guardian.json"],
  ["Thorn Guardian", "strength-of-thousands-bestiary/book-6-shadows-of-the-ancients/thorn-guardian.json"],
];
const live = (value, temp = 0, max = 100) => ({ value, max, temp });

describe("landedDamage", () => {
  it("uses options.damageTaken when it is a positive number (pf2e totalApplied, temp HP absorption included)", () => {
    expect(landedDamage({ damageTaken: 7 })).toBe(7);
    expect(landedDamage({ damageTaken: 7, before: live(10, 2), after: live(10, 2) })).toBe(7);
  });
  it("a negative or zero damageTaken (a heal) is 0, even when a net drop is shown", () => {
    expect(landedDamage({ damageTaken: -4 })).toBe(0);
    expect(landedDamage({ damageTaken: 0, before: live(10), after: live(10) })).toBe(0);
    expect(landedDamage({ damageTaken: -4, before: live(10), after: live(6) })).toBe(0);
  });
  it("falls back to the net drop of value + temp from the stash when damageTaken is absent", () => {
    expect(landedDamage({ before: { value: 10, temp: 2 }, after: { value: 6, temp: 0 } })).toBe(6);
    expect(landedDamage({ before: live(10, 2), after: live(6, 0) })).toBe(6);
    expect(landedDamage({ damageTaken: undefined, before: live(10, 0), after: live(10, 0) })).toBe(0);
  });
  it("a net rise, a non-number damageTaken and missing state are 0", () => {
    expect(landedDamage({ before: live(6), after: live(10) })).toBe(0);
    expect(landedDamage({ damageTaken: "7" })).toBe(0);
    expect(landedDamage({})).toBe(0);
    expect(landedDamage({ before: live(10) })).toBe(0);
  });
});

describe("splitDamage (host takes floor(D/2) from its pre-hit state, guardian the remainder, temp HP first, never below 0)", () => {
  const split = (damage, host, guardian) => splitDamage({ damage, host, guardian });
  it("D 5: host 2, guardian 3; D 4: 2 and 2; D 1: 0 and 1; the shares sum to D", () => {
    for (const [d, h, g] of [[5, 2, 3], [4, 2, 2], [1, 0, 1], [0, 0, 0], [9, 4, 5]]) {
      const r = split(d, { value: 20, temp: 0 }, { value: 30, temp: 0 });
      expect([r.hostTaken, r.guardianTaken]).toEqual([h, g]);
      expect(r.hostTaken + r.guardianTaken).toBe(d);
      expect(r.host.value).toBe(20 - h);
      expect(r.guardian.value).toBe(30 - g);
    }
  });
  it("the host's half comes off temp HP first: { value 20, temp 3 } taking 4 loses 3 temp then 1 value; the guardian's { temp 2 } taking 3 loses 2 temp then 1", () => {
    const r = split(8, { value: 20, temp: 3 }, { value: 30, temp: 2 });
    expect(r.hostTaken).toBe(4);
    expect(r.host).toEqual({ value: 19, temp: 0 });
    expect(r.guardianTaken).toBe(4);
    expect(r.guardian).toEqual({ value: 28, temp: 0 });
    const r2 = split(6, { value: 20, temp: 3 }, { value: 30, temp: 2 });
    expect(r2.host).toEqual({ value: 20, temp: 0 });
    expect(r2.guardian).toEqual({ value: 29, temp: 0 });
  });
  it("accepts the live HP object (max beside value and temp) and returns plain { value, temp }", () => {
    const r = split(10, live(40, 5, 60), live(25, 0, 50));
    expect(r.host).toEqual({ value: 40, temp: 0 });
    expect(r.guardian).toEqual({ value: 20, temp: 0 });
  });
  it("a missing temp reads as 0", () => {
    const r = split(10, { value: 20 }, { value: 30 });
    expect(r.host).toEqual({ value: 15, temp: 0 });
    expect(r.guardian).toEqual({ value: 25, temp: 0 });
  });
  it("never below 0, hostZero / guardianZero flag the 0 HP side, and the overkill is not carried", () => {
    const r = split(40, { value: 5, temp: 0 }, { value: 8, temp: 0 });
    expect(r.host.value).toBe(0);
    expect(r.hostZero).toBe(true);
    expect(r.guardian.value).toBe(0);
    expect(r.guardianZero).toBe(true);
    const ok = split(10, { value: 20, temp: 0 }, { value: 30, temp: 0 });
    expect(ok.hostZero).toBe(false);
    expect(ok.guardianZero).toBe(false);
  });
  it("the fire-resistance example (D1): host resistance 5 to fire takes 20 fire, 15 lands, so the host loses 7 and the guardian 8 (RAW: 5 and 10)", () => {
    const r = split(15, { value: 100, temp: 0 }, { value: 100, temp: 0 });
    expect([r.hostTaken, r.guardianTaken]).toEqual([7, 8]);
  });
  it.skipIf(!havePack).each(REAL)("real pack HP of %s: the shares sum to D and stay within its HP", (_name, file) => {
    const hp = JSON.parse(readFileSync(`${packsDir}/${file}`, "utf8")).system.attributes.hp;
    const r = split(33, { value: 60, temp: 0 }, { value: hp.value, temp: hp.temp ?? 0 });
    expect(r.guardianTaken).toBe(17);
    expect(r.guardian.value).toBe(hp.value - 17);
  });
});

describe("isSplitEligible", () => {
  const ok = { bondState: "bonded", hostLive: true, guardianHp: 30, guardianDefeated: false, ownWrite: false };
  it("is true for a bonded guardian with a live host, HP above 0, not defeated, not an own write", () => {
    expect(isSplitEligible(ok)).toBe(true);
  });
  it.each([
    ["a free bond", { bondState: "free" }], ["no bond", { bondState: undefined }], ["a gone host", { hostLive: false }], ["a guardian at 0 HP", { guardianHp: 0 }],
    ["a guardian with unreadable HP", { guardianHp: undefined }], ["a defeated guardian", { guardianDefeated: true }], ["an own write", { ownWrite: true }],
  ])("is false for %s", (_n, over) => {
    expect(isSplitEligible({ ...ok, ...over })).toBe(false);
  });
});
