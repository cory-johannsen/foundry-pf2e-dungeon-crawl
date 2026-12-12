import { describe, it, expect } from "vitest";
import { SUSPEND_CATEGORIES, classifyItem, planSuspension, snapshotItem, pausedSource } from "../scripts/npc-suspended-effects.mjs";
import { data, persistentDamage, condition, effectItem } from "./helpers/death-gasp-items.mjs";

// #1932: classification, snapshot and paused-duration source for Death Gasp, on the real pf2e 8.7.2 condition data.
const ALL = SUSPEND_CATEGORIES;
const NO_SLEEP = ALL.filter((c) => c !== "sleep");

describe.skipIf(data.missing)("classifyItem", () => {
  it("the category list is the six the Death Gasp texts name", () => {
    expect(SUSPEND_CATEGORIES).toEqual(["bleed", "death", "disease", "paralyzed", "poison", "sleep"]);
  });
  it("paralyzed condition matches paralyzed", () => {
    expect(classifyItem(condition("paralyzed"), ALL)).toEqual({ category: "paralyzed" });
  });
  it("persistent bleed and persistent poison match; persistent fire does not", () => {
    expect(classifyItem(persistentDamage("bleed"), ALL)).toEqual({ category: "bleed" });
    expect(classifyItem(persistentDamage("poison"), ALL)).toEqual({ category: "poison" });
    expect(classifyItem(persistentDamage("fire"), ALL)).toBeNull();
  });
  it("afflictions and effects match by their traits", () => {
    expect(classifyItem(effectItem({ id: "a1", name: "Spider Venom", type: "affliction", traits: ["poison"] }), ALL)).toEqual({ category: "poison" });
    expect(classifyItem(effectItem({ id: "a2", name: "Filth Fever", traits: ["disease"] }), ALL)).toEqual({ category: "disease" });
    expect(classifyItem(effectItem({ id: "a3", name: "Wail", traits: ["death", "necromancy"] }), ALL)).toEqual({ category: "death" });
    expect(classifyItem(effectItem({ id: "a4", name: "Slumber", traits: ["sleep", "mental"] }), ALL)).toEqual({ category: "sleep" });
  });
  it("a category outside the entry's list is not matched (Iloise has no sleep)", () => {
    expect(classifyItem(effectItem({ id: "a4", name: "Slumber", traits: ["sleep"] }), NO_SLEEP)).toBeNull();
  });
  it("an item with nothing relevant is null", () => {
    expect(classifyItem(effectItem({ id: "a5", name: "Bless", traits: ["mental"] }), ALL)).toBeNull();
    expect(classifyItem(condition("frightened"), ALL)).toBeNull();
  });
  it("a bare unconscious condition is unclassifiable", () => {
    expect(classifyItem(condition("unconscious"), ALL)).toEqual({ unclassified: true });
  });
});

describe.skipIf(data.missing)("planSuspension", () => {
  it("a child condition travels with its matched parent, parents first", () => {
    const child = condition("unconscious", { id: "child0000000000a", references: { parent: { id: "slumberxxxxxxxxx" } } });
    const parent = effectItem({ id: "slumberxxxxxxxxx", name: "Slumber", traits: ["sleep"] });
    const plan = planSuspension([child, parent], ALL);
    expect(plan.matched.map((i) => i.id)).toEqual(["slumberxxxxxxxxx", "child0000000000a"]);
    expect(plan.unclassified).toEqual([]);
  });
  it("a grandchild follows transitively", () => {
    const a = effectItem({ id: "aaaaaaaaaaaaaaaa", name: "Venom", type: "affliction", traits: ["poison"] });
    const b = condition("sickened", { id: "bbbbbbbbbbbbbbbb", references: { parent: { id: "aaaaaaaaaaaaaaaa" } } });
    const c = condition("slowed", { id: "cccccccccccccccc", references: { parent: { id: "bbbbbbbbbbbbbbbb" } } });
    expect(planSuspension([c, b, a], ALL).matched.map((i) => i.id)).toEqual(["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", "cccccccccccccccc"]);
  });
  it("a bare unconscious condition is reported and left; unrelated items are ignored", () => {
    const plan = planSuspension([condition("unconscious"), persistentDamage("bleed"), condition("frightened")], ALL);
    expect(plan.matched.map((i) => i.slug ?? i.name)).toHaveLength(1);
    expect(plan.unclassified).toEqual(["Unconscious"]);
  });
  it("without sleep in the list a bare unconscious condition is not reported", () => {
    expect(planSuspension([condition("unconscious")], NO_SLEEP)).toEqual({ matched: [], unclassified: [] });
  });
});

describe.skipIf(data.missing)("snapshotItem and pausedSource", () => {
  const timed = (unit, value, start, now) => effectItem({ id: "tttttttttttttttt", name: "Venom", traits: ["poison"], duration: { unit, value, expiry: "turn-start", sustained: false }, start }, { now: () => now });
  it("snapshots the source and the remaining seconds", () => {
    const snap = snapshotItem(timed("rounds", 10, 1000 - 36, 1000));
    expect(snap.remainingSeconds).toBe(24);
    expect(snap.source.name).toBe("Venom");
  });
  it("unlimited and unreadable durations snapshot null", () => {
    expect(snapshotItem(persistentDamage("bleed")).remainingSeconds).toBeNull();
    expect(snapshotItem({ toObject: () => ({ name: "x", system: {} }) }).remainingSeconds).toBeNull();
  });
  it("a 10-round effect with 4 rounds left restores with the same time left, whatever the clock", () => {
    const snap = snapshotItem(timed("rounds", 10, 964, 1000));
    expect(pausedSource(snap, 1000).system.start.value).toBe(1000 - (60 - 24));
    expect(pausedSource(snap, 90_000).system.start.value).toBe(90_000 - 36);
  });
  it("minute and day units use 60 and 86400 seconds", () => {
    expect(pausedSource({ source: timed("minutes", 2, 0, 0).toObject(), remainingSeconds: 90 }, 500).system.start.value).toBe(500 - (120 - 90));
    expect(pausedSource({ source: timed("days", 1, 0, 0).toObject(), remainingSeconds: 1000 }, 500_000).system.start.value).toBe(500_000 - (86_400 - 1000));
  });
  it("unlimited duration or null remaining is recreated as snapshotted", () => {
    const unl = snapshotItem(persistentDamage("poison"));
    expect(pausedSource(unl, 777)).toEqual(unl.source);
    const src = timed("rounds", 10, 0, 0).toObject();
    expect(pausedSource({ source: src, remainingSeconds: null }, 777)).toEqual(src);
  });
  it("never mutates the snapshot", () => {
    const snap = snapshotItem(timed("rounds", 10, 964, 1000));
    const before = JSON.stringify(snap);
    pausedSource(snap, 5000);
    expect(JSON.stringify(snap)).toBe(before);
  });
});
