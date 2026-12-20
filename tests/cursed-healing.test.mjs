import { describe, it, expect, vi } from "vitest";
import { healingTraitsOf, halveCursedHealing, installCursedHealingWrapper } from "../scripts/cursed-healing.mjs";
import { deathGripEffect } from "../scripts/death-curse.mjs";
import { makeActor, spellTraits } from "./helpers/curse-fixture.mjs";

// #2763 Task 2: the Death Grip curse halves HP regained "from effects with both the healing and vitality traits" (the Slithermaw: "from vitality
// healing effects"), rounded down (a general rule, no minimum is given for healing). Traits come from the real pf2e 8.7.2 spells (Heal and
// Lay on Hands carry healing and vitality; Vital Luminance carries vitality only). The pf2e chat button calls
// `applyDamage({ damage: <negative number>, item: <the card's item>, rollOptions: <Set> })` (pf2e.mjs applyDamageFromMessage); module heals pass
// neither item nor rollOptions, so their traits are unreadable and are NOT halved (a GM note says so).
const src = { actorId: "unr", tokenId: "t-unr", name: "Unrisen" };
const cursed = (halves = ["healing", "vitality"], live = false) => { const a = makeActor({ id: "aria", name: "Aria", live }); a.createEmbeddedDocuments("Item", [deathGripEffect({ source: src, halves, dc: 30 })]); return a; };
const spell = (name, live = false) => { const traits = spellTraits(name); return live ? { name, system: { traits: { value: traits } }, traits: new Set(traits) } : { name, system: { traits: { value: traits } } }; };
const opts = (name) => new Set(spellTraits(name).map((t) => `item:trait:${t}`));

describe("healingTraitsOf", () => {
  it("reads the item's trait Array, its trait Set, and the item:trait: roll options; null when none can be read", () => {
    expect([...healingTraitsOf({ item: spell("Heal") })].sort()).toEqual(["healing", "manipulate", "vitality"]);
    expect(healingTraitsOf({ item: { traits: new Set(["healing", "vitality"]) } }).has("vitality")).toBe(true);
    expect(healingTraitsOf({ rollOptions: opts("Lay on Hands") }).has("healing")).toBe(true);
    expect(healingTraitsOf({ rollOptions: [...opts("Heal")] }).has("vitality")).toBe(true);
    expect(healingTraitsOf({ damage: -4 })).toBeNull();
    expect(healingTraitsOf({ item: {}, rollOptions: new Set(["origin:ally"]) })).toBeNull();
    expect(healingTraitsOf(null)).toBeNull();
  });
  it("a throwing trait getter is unreadable, not a crash", () => {
    const item = { get system() { throw new Error("x"); } };
    expect(healingTraitsOf({ item })).toBeNull();
  });
});

describe.each([[false], [true]])("halveCursedHealing (live shape %s)", (live) => {
  it.each([["Heal"], ["Lay on Hands"]])("a %s (healing and vitality) is halved for the Unrisen's curse, rounded down", (name) => {
    const r = halveCursedHealing(cursed(["healing", "vitality"], live), { damage: -9, item: spell(name, live), token: { id: "t" } });
    expect(r.args.damage).toBe(-4);
    expect(r.args.token).toEqual({ id: "t" });
    expect(r.halved).toEqual({ from: 9, to: 4 });
    expect(r.note).toBeNull();
  });
  it("the same heal read from the roll options alone is halved", () => {
    expect(halveCursedHealing(cursed(["healing", "vitality"], live), { damage: -10, rollOptions: opts("Heal") }).args.damage).toBe(-5);
  });
  it("a heal with only the vitality trait (Vital Luminance) is NOT halved by the Unrisen's curse but IS by the Slithermaw's", () => {
    const heal = { damage: -9, item: spell("Vital Luminance", live) };
    expect(halveCursedHealing(cursed(["healing", "vitality"], live), heal).args.damage).toBe(-9);
    expect(halveCursedHealing(cursed(["vitality"], live), heal).args.damage).toBe(-4);
  });
  it("a heal with neither trait (a potion) is not halved by either", () => {
    const potion = { damage: -9, item: { name: "Potion", system: { traits: { value: ["consumable", "magical"] } } } };
    expect(halveCursedHealing(cursed(["healing", "vitality"], live), potion).args.damage).toBe(-9);
    expect(halveCursedHealing(cursed(["vitality"], live), potion).args.damage).toBe(-9);
  });
  it("one point of healing halves to 0 (round down; the rules give healing no minimum)", () => {
    expect(halveCursedHealing(cursed(["healing", "vitality"], live), { damage: -1, item: spell("Heal", live) }).args.damage).toBe(-0);
  });
  it("two curses halve once", () => {
    const a = cursed(["healing", "vitality"], live);
    a.createEmbeddedDocuments("Item", [deathGripEffect({ source: { actorId: "u2", tokenId: "t-u2", name: "Mistake" }, halves: ["healing", "vitality"], dc: 32 })]);
    expect(halveCursedHealing(a, { damage: -12, item: spell("Heal", live) }).args.damage).toBe(-6);
  });
  it("damage, a roll object, a zero amount and an actor without the curse are untouched, with no note", () => {
    const heal = spell("Heal", live);
    for (const args of [{ damage: 9, item: heal }, { damage: { total: 9, instances: [] }, item: heal }, { damage: 0, item: heal }, { damage: Number.NaN, item: heal }]) {
      const r = halveCursedHealing(cursed(["healing", "vitality"], live), args);
      expect(r.args).toBe(args);
      expect(r.note).toBeNull();
    }
    const plain = makeActor({ id: "p", live });
    expect(halveCursedHealing(plain, { damage: -9 })).toEqual({ args: { damage: -9 }, halved: null, note: null });
  });
  it("a heal whose traits cannot be read (the module's own heals pass no item) is NOT halved and says so", () => {
    const r = halveCursedHealing(cursed(["healing", "vitality"], live), { damage: -9, token: { id: "t" } });
    expect(r.args.damage).toBe(-9);
    expect(r.halved).toBeNull();
    expect(r.note).toMatch(/Aria/);
    expect(r.note).toMatch(/not halved/i);
  });
  it("an actor that cannot be read is left alone", () => {
    expect(halveCursedHealing(null, { damage: -9 }).args.damage).toBe(-9);
    expect(halveCursedHealing({}, { damage: -9 }).args.damage).toBe(-9);
  });
});

describe("installCursedHealingWrapper", () => {
  const make = () => { const calls = []; class Doc { async applyDamage(args) { calls.push(args); return "done"; } } return { Doc, calls }; };
  it("wraps applyDamage once on any client (no GM check: a player's own Heal click goes through it) and halves a cursed heal", async () => {
    const { Doc, calls } = make();
    expect(installCursedHealingWrapper({ documentClass: Doc })).toBe(true);
    const wrapped = Doc.prototype.applyDamage;
    expect(installCursedHealingWrapper({ documentClass: Doc })).toBe(true);
    expect(Doc.prototype.applyDamage).toBe(wrapped);
    const actor = Object.assign(new Doc(), cursed(["healing", "vitality"]));
    expect(await Doc.prototype.applyDamage.call(actor, { damage: -10, item: spell("Heal") })).toBe("done");
    expect(calls).toEqual([{ damage: -5, item: spell("Heal") }]);
  });
  it("whispers the unreadable-traits note, and always calls the original with the original args when halving throws", async () => {
    const { Doc, calls } = make();
    const whisper = vi.fn();
    installCursedHealingWrapper({ documentClass: Doc, whisper });
    const actor = Object.assign(new Doc(), cursed(["healing", "vitality"]));
    await Doc.prototype.applyDamage.call(actor, { damage: -9 });
    expect(whisper).toHaveBeenCalledTimes(1);
    expect(calls.at(-1)).toEqual({ damage: -9 });
    const boom = new Doc();
    Object.defineProperty(boom, "itemTypes", { get() { throw new Error("no"); } });
    Object.defineProperty(boom, "items", { get() { throw new Error("no"); } });
    await Doc.prototype.applyDamage.call(boom, { damage: -9 });
    expect(calls.at(-1)).toEqual({ damage: -9 });
  });
  it("does not install on a class with no applyDamage", () => {
    expect(installCursedHealingWrapper({ documentClass: class {} })).toBe(false);
    expect(installCursedHealingWrapper({ documentClass: undefined })).toBe(false);
  });
});
