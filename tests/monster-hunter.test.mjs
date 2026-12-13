import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  MONSTER_HUNTER, ONCE_PER_DAY_SECONDS, EFFECT_UUID, isMonsterHunter, hasMasterMonsterHunter, qualifies, usedToday, recordUse, chooseReceivers,
} from "../scripts/monster-hunter.mjs";

// #2593 Task 1: the pure rules. Fixtures start from the real pf2e 8.7.2 pack items (tests/fixtures/monster-hunter-real.json); each branch that reads an
// actor runs against a plain shape (items array, flags object) and a live shape (itemTypes, getFlag, a Collection-like items list).
const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/monster-hunter-real.json", import.meta.url), "utf8"));
const featItem = (over = {}) => ({ id: "f1", name: "Monster Hunter", type: "feat", system: structuredClone(REAL.feat.system), ...over });
const masterItem = () => ({ id: "f2", name: "Master Monster Hunter", type: "feat", system: structuredClone(REAL.master.system) });

describe("the pins", () => {
  it("pins the real Monster Hunter text by name and description hash", () => {
    expect(MONSTER_HUNTER).toMatchObject({ name: "Monster Hunter", slug: "monster-hunter", descriptionHash: "193eeaa221543a" });
    expect(descriptionHash(REAL.feat.system.description.value)).toBe("193eeaa221543a");
    expect(descriptionHash(REAL.master.system.description.value)).toBe("0644f7c30abd4b");
    expect(descriptionHash(REAL.legendary.system.description.value)).toBe("0cb0de576c9358");
  });
  it("names the pack effect and the one-day window", () => {
    expect(EFFECT_UUID).toBe(`Compendium.pf2e.feat-effects.Item.${REAL.effect._id}`);
    expect(REAL.effect.name).toBe("Effect: Monster Hunter");
    expect(ONCE_PER_DAY_SECONDS).toBe(86400);
  });
  it("accepts the real feat and rejects a drifted text or another feat", () => {
    expect(isMonsterHunter(featItem())).toBe(true);
    expect(isMonsterHunter(featItem({ system: { ...structuredClone(REAL.feat.system), description: { value: "<p>changed</p>" } } }))).toBe(false);
    expect(isMonsterHunter(featItem({ name: "Master Monster Hunter" }))).toBe(false);
    expect(isMonsterHunter(null)).toBe(false);
  });
  it("is not changed by the Legendary and Master alterations: they act on the item's addenda and otherTags, not on the stored description", () => {
    expect(REAL.legendary.system.rules[0]).toMatchObject({ key: "ItemAlteration", property: "other-tags", value: "legendary-monster-hunter", predicate: ["item:slug:monster-hunter"] });
    expect(REAL.master.system.rules[0]).toMatchObject({ key: "ItemAlteration", property: "description", mode: "add" });
  });
});

describe.each([["plain", false], ["live", true]])("hasMasterMonsterHunter (%s shape)", (_n, live) => {
  const actor = (feats) => (live
    ? { itemTypes: { feat: feats.map((f) => ({ ...f, slug: f.name.toLowerCase().replace(/ /g, "-") })) } }
    : { items: feats });
  it("is true only with the Master Monster Hunter feat", () => {
    expect(hasMasterMonsterHunter(actor([featItem(), masterItem()]))).toBe(true);
    expect(hasMasterMonsterHunter(actor([featItem()]))).toBe(false);
    expect(hasMasterMonsterHunter(actor([]))).toBe(false);
  });
});

describe("qualifies", () => {
  it.each([
    ["criticalSuccess", false, true], ["success", false, false], ["failure", false, false], ["criticalFailure", false, false],
    ["criticalSuccess", true, true], ["success", true, true], ["failure", true, false], ["criticalFailure", true, false],
    [null, true, false], [undefined, false, false],
  ])("%s with master=%s is %s", (outcome, master, expected) => {
    expect(qualifies(outcome, { master })).toBe(expected);
  });
});

describe.each([["plain", false], ["live", true]])("usedToday and recordUse (%s shape)", (_n, live) => {
  const mk = (record) => {
    const flags = record ? { [MODULE]: { monsterHunter: record } } : {};
    const a = { id: "ranger", flags, setFlag: vi.fn(async (scope, key, value) => { a.flags[scope] = { ...(a.flags[scope] ?? {}), [key]: value }; }) };
    if (live) a.getFlag = (scope, key) => a.flags?.[scope]?.[key];
    return a;
  };
  it("blocks within 86400 s of the last bonus against the same creature, and not at 86400 s", () => {
    const a = mk({ orc: 1000 });
    expect(usedToday(a, "orc", 1000)).toBe(true);
    expect(usedToday(a, "orc", 1000 + 86399)).toBe(true);
    expect(usedToday(a, "orc", 1000 + 86400)).toBe(false);
  });
  it("is per creature: another actor id and an empty record are free", () => {
    expect(usedToday(mk({ orc: 1000 }), "troll", 1001)).toBe(false);
    expect(usedToday(mk(null), "orc", 5)).toBe(false);
  });
  it("records by the target's actor id and keeps the other creatures' records", async () => {
    const a = mk({ orc: 1000 });
    await recordUse(a, "troll", 5000);
    expect(a.setFlag).toHaveBeenCalledWith(MODULE, "monsterHunter", { orc: 1000, troll: 5000 });
    expect(usedToday(a, "troll", 5001)).toBe(true);
    expect(usedToday(a, "orc", 1001)).toBe(true);
  });
  it("a record written then refreshed a day later frees the creature again only after another day", async () => {
    const a = mk({ orc: 0 });
    await recordUse(a, "orc", 90000);
    expect(usedToday(a, "orc", 90000 + 86399)).toBe(true);
    expect(usedToday(a, "orc", 90000 + 86400)).toBe(false);
  });
});

describe("chooseReceivers", () => {
  const c = (id, over = {}) => ({ id, isDefeated: false, ...over });
  const ranger = c("r");
  const allies = [c("a1"), c("a2"), c("a3", { isDefeated: true })];
  it("a player's pick: the Ranger plus the picked allies only", () => {
    expect(chooseReceivers({ ranger, allies, picked: ["a2"], ai: false }).map((x) => x.id)).toEqual(["r", "a2"]);
    expect(chooseReceivers({ ranger, allies, picked: [], ai: false }).map((x) => x.id)).toEqual(["r"]);
  });
  it("never takes a picked id that is not among the allies (an enemy, a stranger) nor a defeated ally", () => {
    expect(chooseReceivers({ ranger, allies, picked: ["e1", "a3", "a1"], ai: false }).map((x) => x.id)).toEqual(["r", "a1"]);
  });
  it("the AI gives it to the Ranger and every standing ally, never a defeated one", () => {
    expect(chooseReceivers({ ranger, allies, picked: ["ignored"], ai: true }).map((x) => x.id)).toEqual(["r", "a1", "a2"]);
  });
  it("lists the Ranger once even if the allies or the pick include it", () => {
    expect(chooseReceivers({ ranger, allies: [ranger, ...allies], picked: ["r", "a1"], ai: false }).map((x) => x.id)).toEqual(["r", "a1"]);
    expect(chooseReceivers({ ranger, allies: [ranger, ...allies], picked: [], ai: true }).map((x) => x.id)).toEqual(["r", "a1", "a2"]);
  });
  it("a defeated Ranger still gets nothing special: the caller never calls it for one, but the Ranger stays first", () => {
    expect(chooseReceivers({ ranger, allies: [], picked: [], ai: true }).map((x) => x.id)).toEqual(["r"]);
  });
});
