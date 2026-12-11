import { describe, it, expect } from "vitest";
import { fastHealingRules, suspendRules, restoreSuspended } from "../scripts/form-state.mjs";

// #1556: a form can suspend the actor's own fast healing (ignored rule elements) and give it back.

const MODULE_ID = "pf2e-dungeon-crawl";
const ruleFH = (extra = {}) => ({ key: "FastHealing", type: "fast-healing", value: 10, ...extra });
const ruleReg = () => ({ key: "FastHealing", type: "regeneration", value: 10, deactivatedBy: ["fire"] });
const makeItem = (id, rules, flags = {}) => {
  const item = { id, system: { rules }, flags, updates: [] };
  item.update = async (data) => {
    item.updates.push(data);
    if (data["system.rules"]) item.system.rules = data["system.rules"];
    for (const [k, v] of Object.entries(data)) {
      if (k.startsWith(`flags.${MODULE_ID}.`)) {
        const key = k.slice(`flags.${MODULE_ID}.`.length);
        item.flags[MODULE_ID] = { ...(item.flags[MODULE_ID] ?? {}) };
        if (key.startsWith("-=")) delete item.flags[MODULE_ID][key.slice(2)];
        else item.flags[MODULE_ID][key] = v;
      }
    }
  };
  return item;
};
const actorWith = (...items) => ({ items: new Map(items.map((i) => [i.id, i])) });

describe("fastHealingRules (#1556)", () => {
  it("finds fast healing, not regeneration, and skips an already-ignored rule", () => {
    const a = makeItem("a", [{ key: "Resistance" }, ruleFH(), ruleReg(), ruleFH({ ignored: true })]);
    const found = fastHealingRules(actorWith(a));
    expect(found).toHaveLength(1);
    expect(found[0].item).toBe(a);
    expect(found[0].indexes).toEqual([1]);
  });
});

describe("suspendRules / restoreSuspended (#1556)", () => {
  it("ignores exactly the fast healing rules, flags the item and returns the record", async () => {
    const a = makeItem("a", [ruleFH(), ruleReg()]);
    const b = makeItem("b", [ruleFH({ value: 5 })]);
    const record = await suspendRules(actorWith(a, b));
    expect(record).toEqual([{ itemId: "a", ruleIndexes: [0] }, { itemId: "b", ruleIndexes: [0] }]);
    expect(a.system.rules[0].ignored).toBe(true);
    expect(a.system.rules[1].ignored).toBeUndefined();
    expect(a.flags[MODULE_ID].suspendedBy).toBeTruthy();
    expect(a.updates).toHaveLength(1);
  });

  it("restores them, clears the marker, skips a deleted item and leaves a hand-ignored rule alone", async () => {
    const a = makeItem("a", [ruleFH(), ruleFH({ ignored: true })]);
    const actor = actorWith(a);
    const record = await suspendRules(actor);
    expect(record).toEqual([{ itemId: "a", ruleIndexes: [0] }]);
    await restoreSuspended(actor, [...record, { itemId: "gone", ruleIndexes: [0] }]);
    expect(a.system.rules[0].ignored).toBe(false);
    expect(a.system.rules[1].ignored).toBe(true);
    expect(a.flags[MODULE_ID]?.suspendedBy).toBeUndefined();
  });

  it("an actor with none writes nothing", async () => {
    const a = makeItem("a", [ruleReg()]);
    expect(await suspendRules(actorWith(a))).toEqual([]);
    expect(a.updates).toEqual([]);
    await restoreSuspended(actorWith(a), []);
    await restoreSuspended(actorWith(a), undefined);
    expect(a.updates).toEqual([]);
  });
});
