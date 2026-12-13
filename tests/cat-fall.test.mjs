// tests/cat-fall.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { CAT_FALL, isCatFall, catFallReduction, resetCatFallDriftWarning } from "../scripts/cat-fall.mjs";
import { fallDamage } from "../scripts/area-move.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #2592: Cat Fall (pf2e 8.7.2 feats/skill/level-1/cat-fall.json). The fixture starts from the REAL pack item.
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const pack = JSON.parse(readFileSync(`${PACKS}/feats/skill/level-1/cat-fall.json`, "utf8"));

/** Pack shape: the compendium item has no `system.slug`. */
const packFeat = () => structuredClone(pack);
/** Live shape: a prepared item; `slug` is the getter (`system.slug ?? sluggify(name)`), `system.slug` is null. */
const liveFeat = (over = {}) => ({ ...structuredClone(pack), slug: "cat-fall", system: { ...structuredClone(pack.system), slug: null }, ...over });
/** Live actor: `items` is a Foundry Collection (iterable), `skills.acrobatics.rank` a prepared number 0-4. */
class FakeCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}
const liveActor = (rank, feats = [liveFeat()]) => ({
  items: new FakeCollection(feats.map((f, i) => [`i${i}`, f])),
  skills: { acrobatics: { rank } },
});
/** Plain actor: arrays. */
const plainActor = (rank, feats = [packFeat()]) => ({ items: feats, skills: { acrobatics: { rank } } });

beforeEach(() => {
  resetCatFallDriftWarning();
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("the pinned feat", () => {
  it("pins the real text hash", () => {
    expect(descriptionHash(pack.system.description.value)).toBe(CAT_FALL.descriptionHash);
    expect(CAT_FALL.slug).toBe("cat-fall");
  });
  it("isCatFall: the real text (pack and live shape) is true; a one-word change is false", () => {
    expect(isCatFall(packFeat())).toBe(true);
    expect(isCatFall(liveFeat())).toBe(true);
    const drifted = liveFeat();
    drifted.system.description.value = drifted.system.description.value.replace("10 feet", "15 feet");
    expect(isCatFall(drifted)).toBe(false);
    expect(isCatFall({ type: "feat", name: "Other", slug: "other", system: pack.system })).toBe(false);
    expect(isCatFall(null)).toBe(false);
  });
});

describe("catFallReduction", () => {
  it.each([
    [1, { reduction: 10, landsOnFeet: false }],
    [2, { reduction: 25, landsOnFeet: false }],
    [3, { reduction: 50, landsOnFeet: false }],
    [4, { reduction: 0, landsOnFeet: true }],
    [0, { reduction: 0, landsOnFeet: false }],
  ])("rank %i (live and plain shape)", (rank, expected) => {
    expect(catFallReduction(liveActor(rank))).toEqual(expected);
    expect(catFallReduction(plainActor(rank))).toEqual(expected);
  });
  it("no feat, no actor, no skills: nothing", () => {
    const none = { reduction: 0, landsOnFeet: false };
    expect(catFallReduction(liveActor(3, []))).toEqual(none);
    expect(catFallReduction(undefined)).toEqual(none);
    expect(catFallReduction(null)).toEqual(none);
    expect(catFallReduction({ items: [packFeat()] })).toEqual(none);
    expect(catFallReduction({ items: [packFeat()], skills: { acrobatics: { rank: NaN } } })).toEqual(none);
  });
  it("a drifted text disables the reduction and whispers the GM once", () => {
    const drifted = liveFeat();
    drifted.system.description.value += " Extra.";
    const actor = liveActor(3, [drifted]);
    expect(catFallReduction(actor)).toEqual({ reduction: 0, landsOnFeet: false });
    expect(catFallReduction(actor)).toEqual({ reduction: 0, landsOnFeet: false });
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
  });
  it("a throwing item list is read as no feat", () => {
    const actor = { get items() { throw new Error("boom"); }, skills: { acrobatics: { rank: 2 } } };
    expect(catFallReduction(actor)).toEqual({ reduction: 0, landsOnFeet: false });
  });
});

describe("fallDamage with a reduction (#2592)", () => {
  it("no second argument is exactly today's result", () => {
    expect(fallDamage(30)).toEqual({ formula: "15", damage: 15, damageType: "bludgeoning", prone: true });
    expect(fallDamage(5)).toEqual({ formula: null, damage: 0, damageType: "bludgeoning", prone: false });
    expect(fallDamage(20, {})).toEqual(fallDamage(20));
  });
  it("trained: 15 ft is treated as 5 ft, nothing and not Prone", () => {
    expect(fallDamage(15, catFallReduction(liveActor(1)))).toEqual({ formula: null, damage: 0, damageType: "bludgeoning", prone: false });
  });
  it("trained: 30 ft is treated as 20 ft, 10 damage and Prone", () => {
    expect(fallDamage(30, catFallReduction(plainActor(1)))).toEqual({ formula: "10", damage: 10, damageType: "bludgeoning", prone: true });
  });
  it("expert 25 ft and master 50 ft", () => {
    expect(fallDamage(40, catFallReduction(liveActor(2)))).toMatchObject({ damage: 7, prone: true });
    expect(fallDamage(80, catFallReduction(liveActor(3)))).toMatchObject({ damage: 15, prone: true });
    expect(fallDamage(50, catFallReduction(liveActor(3)))).toMatchObject({ damage: 0, prone: false });
  });
  it("never below 0", () => {
    expect(fallDamage(5, { reduction: 50 })).toMatchObject({ damage: 0, prone: false });
  });
  it("legendary lands on its feet at any distance", () => {
    expect(fallDamage(200, catFallReduction(liveActor(4)))).toEqual({ formula: null, damage: 0, damageType: "bludgeoning", prone: false });
  });
  it("other reductions (a water landing, #2220) add before the halving", () => {
    expect(fallDamage(60, { reduction: 20 + 10 })).toMatchObject({ damage: 15 });
  });
});
