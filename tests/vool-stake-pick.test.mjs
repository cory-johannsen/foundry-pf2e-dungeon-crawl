import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  STAKE_PICK_FLAG,
  STAKE_PICK_EFFECT_FLAG,
  stakePickEntry,
  breaksStakePick,
  isPickBroken,
  isPickBrokenItem,
  pickBrokenEffectSource,
} from "../scripts/vool-stake-pick.mjs";

const fixture = JSON.parse(readFileSync("tests/fixtures/vool-stake-pick.json", "utf8"));
const table = JSON.parse(readFileSync("data/vool-stake-pick.json", "utf8"));
const MODULE = "pf2e-dungeon-crawl";

const clone = (v) => JSON.parse(JSON.stringify(v));
const withFlag = (item, on) => ({ ...item, flags: { ...item.flags, [MODULE]: on ? { [STAKE_PICK_FLAG]: true } : {} } });
const actorOf = (items) => ({ name: "Vool", items });
const voolItems = () => clone(fixture.items).map((i) => ({ ...i, id: i._id }));
const find = (items, type, name) => items.find((i) => i.type === type && i.name === name);

describe("data/vool-stake-pick.json", () => {
  it("pins the real action text by hash", () => {
    const action = find(fixture.items, "action", "Wooden Stake Pick");
    expect(table.descriptionHash).toBe(descriptionHash(action.system.description.value));
    expect(table.weaponName).toBe("+1 Wooden Stake Pick");
    expect(table.actionName).toBe("Wooden Stake Pick");
    expect(table.effectSlug).toBe("pf2edc-stake-pick-broken");
  });
});

describe("stakePickEntry", () => {
  it("matches Vool's real items (weapon, NPC melee Strike and action)", () => {
    const entry = stakePickEntry(actorOf(voolItems()), table);
    expect(entry.weapon.type).toBe("weapon");
    expect(entry.melee.type).toBe("melee");
    expect(entry.action.type).toBe("action");
  });
  it("accepts an Item collection (iterable with .contents)", () => {
    const items = voolItems();
    expect(stakePickEntry(actorOf({ [Symbol.iterator]: () => items[Symbol.iterator]() }), table)).not.toBeNull();
  });
  it("is null when the action text drifts by one word", () => {
    const items = voolItems();
    const action = find(items, "action", "Wooden Stake Pick");
    action.system.description.value = action.system.description.value.replace("breaks", "snaps");
    expect(stakePickEntry(actorOf(items), table)).toBeNull();
  });
  it("is null when the weapon is renamed or the action is missing", () => {
    const renamed = voolItems();
    find(renamed, "weapon", "+1 Wooden Stake Pick").name = "Femur";
    expect(stakePickEntry(actorOf(renamed), table)).toBeNull();
    const noAction = voolItems().filter((i) => i.type !== "action" || i.name !== "Wooden Stake Pick");
    expect(stakePickEntry(actorOf(noAction), table)).toBeNull();
  });
  it("is null for another actor with a same-named weapon but no action, and for junk", () => {
    const only = voolItems().filter((i) => i.type === "weapon");
    expect(stakePickEntry(actorOf(only), table)).toBeNull();
    expect(stakePickEntry(null, table)).toBeNull();
    expect(stakePickEntry("x", table)).toBeNull();
    expect(stakePickEntry(actorOf(voolItems()), null)).toBeNull();
    expect(stakePickEntry(actorOf(voolItems()), {})).toBeNull();
  });
});

describe("breaksStakePick", () => {
  const entry = stakePickEntry(actorOf(voolItems()), table);
  it("is true only for a critical failure with the pick (weapon or its melee Strike)", () => {
    expect(breaksStakePick({ outcome: "criticalFailure", item: entry.weapon, entry })).toBe(true);
    expect(breaksStakePick({ outcome: "criticalFailure", item: entry.melee, entry })).toBe(true);
  });
  it("is false for every other outcome, a missing outcome and another item", () => {
    for (const outcome of ["failure", "success", "criticalSuccess", undefined, null]) {
      expect(breaksStakePick({ outcome, item: entry.weapon, entry })).toBe(false);
    }
    expect(breaksStakePick({ outcome: "criticalFailure", item: { id: "other" }, entry })).toBe(false);
    expect(breaksStakePick({ outcome: "criticalFailure", item: entry.weapon, entry: null })).toBe(false);
  });
});

describe("isPickBroken / isPickBrokenItem", () => {
  it("reads the flag from item.flags", () => {
    const items = voolItems().map((i) => (i.type === "weapon" ? withFlag(i, true) : i));
    expect(isPickBroken(actorOf(items), table)).toBe(true);
    expect(isPickBroken(actorOf(voolItems()), table)).toBe(false);
  });
  it("reads the flag from item.getFlag", () => {
    const items = voolItems().map((i) => (i.type === "weapon" ? { ...i, getFlag: (m, k) => (m === MODULE && k === STAKE_PICK_FLAG ? true : undefined) } : i));
    expect(isPickBroken(actorOf(items), table)).toBe(true);
  });
  it("is false when the entry drifted, even with the flag set", () => {
    const items = voolItems().map((i) => (i.type === "weapon" ? withFlag(i, true) : i));
    find(items, "action", "Wooden Stake Pick").system.description.value += " changed";
    expect(isPickBroken(actorOf(items), table)).toBe(false);
  });
  it("isPickBrokenItem is a table-free flag read on any item", () => {
    expect(isPickBrokenItem(withFlag({ id: "a" }, true))).toBe(true);
    expect(isPickBrokenItem({ id: "a" })).toBe(false);
    expect(isPickBrokenItem(null)).toBe(false);
  });
});

describe("pickBrokenEffectSource", () => {
  const src = pickBrokenEffectSource();
  it("is a persistent, descriptive effect that the combat-end sweep does not own", () => {
    expect(src.type).toBe("effect");
    expect(src.name).toBe("Wooden stake pick: broken");
    expect(src.system.slug).toBe("pf2edc-stake-pick-broken");
    expect(src.system.duration.unit).toBe("unlimited");
    expect(src.system.rules).toEqual([]);
    expect(src.flags[MODULE][STAKE_PICK_EFFECT_FLAG]).toBe(true);
    expect(src.flags[MODULE].agentSelfEffect).toBeUndefined();
  });
});
