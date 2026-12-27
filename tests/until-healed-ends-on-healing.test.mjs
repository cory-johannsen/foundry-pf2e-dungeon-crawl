import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { MODULE_ID, UNTIL_HEALED_FLAG, endsOnHealingTargets, stashHp, handleHpRise, registerUntilHealedHooks, HP_BEFORE_OPTION } from "../scripts/until-healed.mjs";
import { DUEL_REVERT } from "../scripts/fated-duel-guards.mjs";

// #2773: ONE ends-when-healed mechanism. The #2367 pair deletes both the module's untilHealed effect items (the Blood Drain family, Gnaw) and the condition items flagged
// `endsOnHealing` (#1688, Feed on Blood's Drained). Live shapes: `items` a Foundry Collection (iterable of documents, not an Array), `itemTypes.effect` an Array,
// the flagged condition a `type: "condition"` item whose flag sits on `flags[MODULE]` (written by `setFlag` on the created condition).
class LiveCollection { constructor(items) { this.items = items; } [Symbol.iterator]() { return this.items[Symbol.iterator](); } get size() { return this.items.length; } }
function actorOf({ hp = 10, temp = 0, effects = [], conditions = [] } = {}) {
  const actor = {
    id: "v1", name: "Victim", system: { attributes: { hp: { value: hp, max: 40, temp } } }, itemTypes: { effect: effects },
    items: new LiveCollection([...effects, ...conditions]),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.deleted.push(...ids); }), deleted: [],
  };
  return actor;
}
const effect = (id) => ({ id, type: "effect", name: "Effect: Drained until healed", flags: { [MODULE_ID]: { [UNTIL_HEALED_FLAG]: { sourceActorId: "m", sourceTokenId: "t", conditionSlug: "drained", value: 1 } } } });
const flagged = (id, slug = "drained") => ({ id, type: "condition", slug, system: { slug }, flags: { [MODULE_ID]: { endsOnHealing: true } } });
const plain = (id) => ({ id, type: "condition", slug: "drained", system: { slug: "drained" }, flags: {} });
const gm = { isActiveGm: () => true };
const hpChange = (value) => ({ system: { attributes: { hp: { value } } } });

/** What pf2e does: preUpdateActor stashes, the write lands, updateActor handles. */
async function heal(actor, to, options = {}) {
  const changes = hpChange(to);
  stashHp(actor, changes, options);
  actor.system.attributes.hp.value = to;
  return handleHpRise({ actor, changes, options, deps: gm });
}

describe("endsOnHealingTargets", () => {
  it("is the untilHealed effects plus the condition items flagged endsOnHealing, and nothing else", () => {
    const a = actorOf({ effects: [effect("e1")], conditions: [flagged("c1"), plain("c2"), { id: "x", type: "effect", flags: {} }] });
    expect(endsOnHealingTargets(a).map((i) => i.id)).toEqual(["e1", "c1"]);
  });
  it("only a CONDITION item carries the flag: a flagged non-condition item (a stray flag on an effect or a weapon) is not a target", () => {
    const strayEffect = { id: "s1", type: "effect", flags: { [MODULE_ID]: { endsOnHealing: true } } };
    const strayWeapon = { id: "s2", type: "weapon", flags: { [MODULE_ID]: { endsOnHealing: true } } };
    expect(endsOnHealingTargets(actorOf({ conditions: [strayEffect, strayWeapon] }))).toEqual([]);
  });
  it("reads a Collection-like items list and an unreadable actor as none", () => {
    expect(endsOnHealingTargets(actorOf({ conditions: [flagged("c1")] })).map((i) => i.id)).toEqual(["c1"]);
    expect(endsOnHealingTargets({})).toEqual([]);
    expect(endsOnHealingTargets(null)).toEqual([]);
  });
});

describe("a flagged Feed on Blood Drained ends on healing through the shared pair", () => {
  it("a heal of 1 deletes it", async () => {
    const a = actorOf({ hp: 10, conditions: [flagged("c1")] });
    expect(await heal(a, 11)).toEqual({ removed: 1 });
    expect(a.deleted).toEqual(["c1"]);
  });
  it("a larger heal deletes it too, and the stash is taken for an actor with ONLY a flagged condition (no effect item)", async () => {
    const a = actorOf({ hp: 10, conditions: [flagged("c1")] });
    const options = {};
    stashHp(a, hpChange(30), options);
    expect(options[HP_BEFORE_OPTION]).toBe(10);
    expect(await heal(actorOf({ hp: 10, conditions: [flagged("c1")] }), 30)).toEqual({ removed: 1 });
  });
  it("damage, unchanged HP, a temp-HP change and an unflagged Drained leave it", async () => {
    const a = actorOf({ hp: 10, conditions: [flagged("c1"), plain("c2")] });
    expect(await heal(a, 4)).toEqual({ removed: 0 });
    expect(await heal(a, 4)).toEqual({ removed: 0 });
    const temp = { system: { attributes: { hp: { temp: 8 } } } };
    stashHp(a, temp, {});
    expect(await handleHpRise({ actor: a, changes: temp, options: {}, deps: gm })).toEqual({ removed: 0 });
    expect(await heal(a, 9)).toEqual({ removed: 1 });
    expect(a.deleted).toEqual(["c1"]); // the unflagged c2 stays
  });
  it("the Fated Duel and Suspend Soul reverts are not healing (the one deliberate change from the #1688 path)", async () => {
    for (const key of [DUEL_REVERT, "pf2edcSuspendRevert"]) {
      const a = actorOf({ hp: 10, conditions: [flagged("c1")] });
      expect(await heal(a, 20, { [key]: true })).toEqual({ removed: 0 });
    }
  });
  it("an update with no stash heals through pf2e's damageTaken < 0 marker", async () => {
    const a = actorOf({ hp: 10, conditions: [flagged("c1")] });
    a.system.attributes.hp.value = 20;
    expect(await handleHpRise({ actor: a, changes: hpChange(20), options: { damageTaken: -10 }, deps: gm })).toEqual({ removed: 1 });
  });
  it("only the active GM acts", async () => {
    const a = actorOf({ hp: 10, conditions: [flagged("c1")] });
    const changes = hpChange(20);
    stashHp(a, changes, {});
    expect(await handleHpRise({ actor: a, changes, options: {}, deps: { isActiveGm: () => false } })).toEqual({ removed: 0 });
  });
});

describe("an actor with both kinds loses both in one heal (one delete call)", () => {
  it("the Blood Drain effect and the flagged condition go together", async () => {
    const a = actorOf({ hp: 10, effects: [effect("e1")], conditions: [flagged("c1")] });
    expect(await heal(a, 11)).toEqual({ removed: 2 });
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(a.deleted.sort()).toEqual(["c1", "e1"]);
  });
  it("the Blood Drain effect alone still ends the same way (unchanged)", async () => {
    const a = actorOf({ hp: 10, effects: [effect("e1")] });
    expect(await heal(a, 11)).toEqual({ removed: 1 });
  });
});

describe("one pair, registered once (the #1688 half is gone)", () => {
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  it("module.mjs and npc-event-history-apply.mjs no longer carry the #1688 hooks", () => {
    const mod = read("scripts/module.mjs");
    const apply = read("scripts/npc-event-history-apply.mjs");
    for (const name of ["rememberHpBeforeHealingUpdate", "handleEndsOnHealingActorUpdate", "endsOnHealingConditions"]) {
      expect(mod, name).not.toContain(name);
      expect(apply, name).not.toContain(name);
    }
    expect(mod).toContain('safeRegister("registerUntilHealedHooks"');
  });
  it("registerUntilHealedHooks registers exactly one preUpdateActor and one updateActor handler", () => {
    const on = vi.fn();
    registerUntilHealedHooks({ on });
    expect(on.mock.calls.map((c) => c[0])).toEqual(["preUpdateActor", "updateActor"]);
  });
});
