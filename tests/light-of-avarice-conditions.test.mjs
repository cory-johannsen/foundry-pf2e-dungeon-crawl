// #2353: the conditions of Light of Avarice: one module effect per (creature, glowing item) granting Sickened 2 and Slowed 1,
// reconciled from the item's equipped state, the item arriving on or leaving an actor, and the glow's three clocks.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { reconcileActor, sweepGlows, registerLightOfAvariceHooks } from "../scripts/light-of-avarice-conditions.mjs";
import { conditionEffectSource, immunityEffectSource } from "../scripts/light-of-avarice.mjs";
import { MID, makeItem, makeActor, makeCombat, tokenFor, makeGate, loaEffects, immunityEffects, grantedValues, useSpies, FakeCollection } from "./helpers/light-of-avarice-world.mjs";

useSpies(vi.fn);
const NOW = 5000;
const glow = (over = {}) => ({ sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 60, combatId: "combat1", expiresAtRound: 13, ...over });
const sword = (over = {}) => makeItem({ name: "Longsword", type: "weapon", carryType: "held", handsHeld: 1, flag: glow(), ...over });
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("the effect and immunity sources", () => {
  it("builds one effect per item: GrantItem Sickened (badge value) and Slowed (1), in memory, tagged with the item and the source", () => {
    const src = conditionEffectSource({ item: { id: "it1", name: "Longsword" }, sourceTokenId: "demonTok", sickenedValue: 2, retchDc: 29, holderName: "Hero" });
    expect(src).toMatchObject({ type: "effect", name: expect.stringContaining("Longsword") });
    expect(src.system.rules).toHaveLength(2);
    for (const r of src.system.rules) expect(r).toMatchObject({ key: "GrantItem", inMemoryOnly: true });
    expect(src.system.rules[0].alterations).toEqual([{ mode: "override", property: "badge-value", value: 2 }]);
    expect(src.system.rules[1].alterations).toEqual([{ mode: "override", property: "badge-value", value: 1 }]);
    expect(src.flags[MID].lightOfAvariceEffect).toEqual({ itemId: "it1", sourceTokenId: "demonTok", sickenedValue: 2, retchDc: 29 });
    expect(src.system.duration).toMatchObject({ value: -1, unit: "unlimited" });
  });

  it("builds the 24-hour immunity effect flagged lightOfAvariceImmune", () => {
    const src = immunityEffectSource({ worldTime: NOW });
    expect(src).toMatchObject({ type: "effect" });
    expect(src.system.duration).toMatchObject({ value: 24, unit: "hours" });
    expect(src.system.start.value).toBe(NOW);
    expect(src.flags[MID].lightOfAvariceImmune).toBeTruthy();
    expect(src.system.rules).toEqual([]);
  });
});

describe("reconcileActor", () => {
  it("a non-demon holding a live glowing item gets one effect: Sickened 2 and Slowed 1, tagged with the item and the source", async () => {
    const item = sword();
    const actor = makeActor({ id: "hero", name: "Hero", items: [item] });
    const out = await reconcileActor(actor, NOW);
    expect(out).toMatchObject({ applied: 1, removed: 0 });
    const effects = loaEffects(actor);
    expect(effects).toHaveLength(1);
    expect(grantedValues(effects[0])).toEqual({ sickened: 2, slowed: 1 });
    expect(effects[0].flags[MID].lightOfAvariceEffect).toEqual({ itemId: item.id, sourceTokenId: "demonTok", sickenedValue: 2, retchDc: 29 });
  });

  it("a worn glowing item counts as much as a held one", async () => {
    const actor = makeActor({ items: [makeItem({ name: "Ring", carryType: "worn", flag: glow() })] });
    await reconcileActor(actor, NOW);
    expect(loaEffects(actor)).toHaveLength(1);
  });

  it("a demon is never sickened or slowed: the Set path, the Array path and both", async () => {
    for (const traits of ["set", "array", "both"]) {
      const actor = makeActor({ traitList: ["demon"], traits, items: [sword()] });
      expect(await reconcileActor(actor, NOW), traits).toMatchObject({ applied: 0 });
      expect(loaEffects(actor), traits).toEqual([]);
    }
  });

  it("a creature without the demon trait is affected on every trait shape", async () => {
    for (const traits of ["set", "array", "both"]) {
      const actor = makeActor({ traitList: ["fiend"], traits, items: [sword()] });
      await reconcileActor(actor, NOW);
      expect(loaEffects(actor), traits).toHaveLength(1);
    }
  });

  it("an immune creature (a live immunity effect) is not affected; an expired immunity does not protect", async () => {
    const immune = makeActor({ items: [sword()] });
    const eff = makeItem({ name: "Immunity", type: "effect", extraFlags: { lightOfAvariceImmune: { grantedAt: 1 } } });
    immune.addItem(eff);
    await reconcileActor(immune, NOW);
    expect(loaEffects(immune)).toEqual([]);
    const lapsed = makeActor({ items: [sword()] });
    const old = makeItem({ name: "Immunity", type: "effect", extraFlags: { lightOfAvariceImmune: { grantedAt: 1 } } });
    old.isExpired = true;
    lapsed.addItem(old);
    await reconcileActor(lapsed, NOW);
    expect(loaEffects(lapsed)).toHaveLength(1);
  });

  it("a stowed, dropped or implanted glowing item gives no condition", async () => {
    for (const carryType of ["stowed", "dropped", "implanted"]) {
      const actor = makeActor({ items: [sword({ carryType, handsHeld: 0 })] });
      await reconcileActor(actor, NOW);
      expect(loaEffects(actor), carryType).toEqual([]);
    }
  });

  it("an item that does not glow (no flag, a lapsed flag, a flag expiring exactly now) gives no condition", async () => {
    const actor = makeActor({ items: [sword({ flag: undefined }), sword({ flag: glow({ expiresAtWorldTime: NOW - 1 }) }), sword({ flag: glow({ expiresAtWorldTime: NOW }) })] });
    await reconcileActor(actor, NOW);
    expect(loaEffects(actor)).toEqual([]);
  });

  it("two glowing items give two effects, one per item", async () => {
    const a = sword({ name: "A" });
    const b = makeItem({ name: "B", type: "armor", carryType: "worn", flag: glow() });
    const actor = makeActor({ items: [a, b] });
    await reconcileActor(actor, NOW);
    expect(loaEffects(actor).map((e) => e.flags[MID].lightOfAvariceEffect.itemId).sort()).toEqual([a.id, b.id].sort());
  });

  it("is idempotent: a second pass creates nothing and removes nothing", async () => {
    const actor = makeActor({ items: [sword()] });
    await reconcileActor(actor, NOW);
    expect(await reconcileActor(actor, NOW)).toMatchObject({ applied: 0, removed: 0 });
    expect(loaEffects(actor)).toHaveLength(1);
  });

  it("two overlapping passes (the create is still in flight) still make one effect", async () => {
    const gate = makeGate();
    const actor = makeActor({ items: [sword()], createGate: gate });
    const first = reconcileActor(actor, NOW);
    const second = reconcileActor(actor, NOW);
    await tick(); await tick();
    expect(gate.pending).toHaveLength(1);
    gate.releaseAll();
    await tick();
    gate.releaseAll();
    await Promise.all([first, second]);
    expect(loaEffects(actor)).toHaveLength(1);
  });

  it("unequipping the item deletes its effect and grants no immunity", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    await reconcileActor(actor, NOW);
    item.system.equipped = { carryType: "stowed", handsHeld: 0 };
    expect(await reconcileActor(actor, NOW)).toMatchObject({ removed: 1 });
    expect(loaEffects(actor)).toEqual([]);
    expect(immunityEffects(actor)).toEqual([]);
  });

  it("deleting the item deletes its effect and grants no immunity", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    await reconcileActor(actor, NOW);
    await item.delete();
    await reconcileActor(actor, NOW);
    expect(loaEffects(actor)).toEqual([]);
    expect(immunityEffects(actor)).toEqual([]);
  });

  it("a glow that has lapsed deletes the effect (no immunity)", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    await reconcileActor(actor, NOW);
    await reconcileActor(actor, NOW + 61);
    expect(loaEffects(actor)).toEqual([]);
    expect(immunityEffects(actor)).toEqual([]);
  });

  it("a creature that has become a demon or immune loses its effects at the next pass", async () => {
    const actor = makeActor({ items: [sword()] });
    await reconcileActor(actor, NOW);
    actor.addItem(makeItem({ name: "Immunity", type: "effect", extraFlags: { lightOfAvariceImmune: { grantedAt: 1 } } }));
    await reconcileActor(actor, NOW);
    expect(loaEffects(actor)).toEqual([]);
  });

  it("a touched item (just moved onto the actor) gives the condition even stowed; it ends when the item's equipped state changes", async () => {
    const item = sword({ carryType: "stowed", handsHeld: 0 });
    const actor = makeActor({ items: [item] });
    await reconcileActor(actor, NOW, { touched: [item.id] });
    expect(loaEffects(actor)).toHaveLength(1);
    await reconcileActor(actor, NOW); // an unrelated pass keeps it
    expect(loaEffects(actor)).toHaveLength(1);
    item.system.equipped = { carryType: "stowed", handsHeld: 0 };
    await reconcileActor(actor, NOW, { reevaluate: [item.id] });
    expect(loaEffects(actor)).toEqual([]);
  });

  it("works with items as an Array and as a Collection, and on flags without getFlag", async () => {
    for (const itemsMode of ["collection", "array"]) {
      const actor = makeActor({ itemsMode, items: [sword({ plain: true })] });
      await reconcileActor(actor, NOW);
      expect(loaEffects(actor), itemsMode).toHaveLength(1);
    }
  });

  it("never throws on a missing, deleted or half-built actor", async () => {
    await expect(reconcileActor(null, NOW)).resolves.toBeTruthy();
    await expect(reconcileActor({}, NOW)).resolves.toBeTruthy();
    const actor = makeActor({ items: [sword()] });
    actor.createEmbeddedDocuments = async () => { throw new Error("actor deleted"); };
    await expect(reconcileActor(actor, NOW)).resolves.toMatchObject({ applied: 0 });
  });
});

describe("sweepGlows (the three clocks)", () => {
  const scenes = (actors) => [{ tokens: new FakeCollection(actors.map((a, i) => tokenFor(a, { id: `t${i}` }))) }];

  it("world time reaching the expiry removes the flag and the effects, with no immunity", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    await reconcileActor(actor, NOW);
    expect(await sweepGlows(scenes([actor]), NOW + 59, {})).toBe(0);
    expect(item.flags[MID].lightOfAvarice).toBeTruthy();
    expect(await sweepGlows(scenes([actor]), NOW + 60, {})).toBe(1);
    expect(item.flags[MID].lightOfAvarice).toBeUndefined();
    expect(loaEffects(actor)).toEqual([]);
    expect(immunityEffects(actor)).toEqual([]);
  });

  it("the combat's round reaching the expiry round removes them (before it, nothing)", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    await reconcileActor(actor, NOW);
    expect(await sweepGlows(scenes([actor]), NOW + 1, { round: 12, combatId: "combat1" })).toBe(0);
    expect(await sweepGlows(scenes([actor]), NOW + 1, { round: 13, combatId: "combat1" })).toBe(1);
    expect(loaEffects(actor)).toEqual([]);
    expect(immunityEffects(actor)).toEqual([]);
  });

  it("another combat's round does not expire this glow", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    expect(await sweepGlows(scenes([actor]), NOW + 1, { round: 99, combatId: "combat2" })).toBe(0);
    expect(item.flags[MID].lightOfAvarice).toBeTruthy();
  });

  it("the combat being deleted (force) removes every glow of that combat, and only that combat's", async () => {
    const mine = sword({ name: "Mine" });
    const theirs = sword({ name: "Theirs", flag: glow({ combatId: "combat9" }) });
    const handSet = sword({ name: "HandSet", flag: { sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 60 } });
    const actor = makeActor({ items: [mine, theirs, handSet] });
    await reconcileActor(actor, NOW);
    expect(await sweepGlows(scenes([actor]), NOW + 1, { combatId: "combat1", force: true })).toBe(1);
    expect(mine.flags[MID].lightOfAvarice).toBeUndefined();
    expect(theirs.flags[MID].lightOfAvarice).toBeTruthy();
    expect(handSet.flags[MID].lightOfAvarice).toBeTruthy();
    expect(loaEffects(actor).map((e) => e.flags[MID].lightOfAvariceEffect.itemId).sort()).toEqual([theirs.id, handSet.id].sort());
    expect(immunityEffects(actor)).toEqual([]);
  });

  it("an item picked up in the meantime (on a world actor) is swept too, and an unattended item on a loot token", async () => {
    const held = sword({ name: "Held" });
    const loose = makeItem({ name: "Ring", carryType: "dropped", flag: glow() });
    const worldActor = makeActor({ id: "w1", items: [held] });
    const loot = makeActor({ id: "l1", type: "loot", items: [loose] });
    expect(await sweepGlows(scenes([loot]), NOW + 60, { actors: [worldActor] })).toBe(2);
    expect(held.flags[MID].lightOfAvarice).toBeUndefined();
    expect(loose.flags[MID].lightOfAvarice).toBeUndefined();
  });

  it("a deleted item, a deleted token or a throwing actor does not stop the sweep", async () => {
    const dead = sword({ name: "Dead" });
    dead.unsetFlag.mockRejectedValue(new Error("document deleted"));
    const fine = sword({ name: "Fine" });
    const actor = makeActor({ items: [dead, fine] });
    const broken = { get items() { throw new Error("actor deleted"); } };
    const sc = [{ tokens: new FakeCollection([{ id: "x", get actor() { throw new Error("token deleted"); } }, tokenFor(actor, { id: "t1" }), tokenFor(broken, { id: "t2" })]) }];
    await expect(sweepGlows(sc, NOW + 60, {})).resolves.toBe(1);
    expect(fine.flags[MID].lightOfAvarice).toBeUndefined();
  });

  it("leaves other flags and other modules' flags alone", async () => {
    const item = sword();
    item.flags[MID].mundaneItem = { restoreAtWorldTime: NOW + 1 };
    item.flags.other = { lightOfAvarice: 1 };
    await sweepGlows([{ tokens: new FakeCollection([tokenFor(makeActor({ items: [item] }), { id: "t" })]) }], NOW + 60, {});
    expect(item.flags[MID].mundaneItem).toBeTruthy();
    expect(item.flags.other.lightOfAvarice).toBe(1);
  });
});

describe("the hooks", () => {
  function install({ gm = true, actors = [], scenesList = [] } = {}) {
    const handlers = {};
    const Hooks = { on: vi.fn((name, fn) => { handlers[name] = fn; }) };
    registerLightOfAvariceHooks(Hooks, () => gm, { scenes: () => scenesList, actors: () => actors, worldTime: () => NOW });
    return handlers;
  }

  it("registers exactly the hooks it needs", () => {
    expect(Object.keys(install()).sort()).toEqual(["createItem", "deleteCombat", "deleteItem", "updateCombat", "updateItem", "updateWorldTime"]);
  });

  it("updateItem with an equipped change reconciles the parent actor: held creates, stowed deletes", async () => {
    const item = sword({ carryType: "stowed", handsHeld: 0 });
    const actor = makeActor({ items: [item] });
    const h = install();
    item.system.equipped = { carryType: "held", handsHeld: 1 };
    await h.updateItem(item, { system: { equipped: { carryType: "held", handsHeld: 1 } } });
    expect(loaEffects(actor)).toHaveLength(1);
    item.system.equipped = { carryType: "stowed", handsHeld: 0 };
    await h.updateItem(item, { system: { equipped: { carryType: "stowed" } } });
    expect(loaEffects(actor)).toEqual([]);
    expect(immunityEffects(actor)).toEqual([]);
  });

  it("updateItem for an unrelated change does nothing; a change to the glow flag reconciles", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    const h = install();
    await h.updateItem(item, { name: "Renamed" });
    expect(loaEffects(actor)).toEqual([]);
    await h.updateItem(item, { flags: { [MID]: { lightOfAvarice: glow() } } });
    expect(loaEffects(actor)).toHaveLength(1);
  });

  it("createItem of a glowing physical item counts as touched; an effect or an unflagged item does nothing", async () => {
    const actor = makeActor({});
    const h = install();
    const arrived = sword({ carryType: "stowed", handsHeld: 0 });
    actor.addItem(arrived);
    await h.createItem(arrived);
    expect(loaEffects(actor)).toHaveLength(1);
    const plain = makeItem({ name: "Plain", carryType: "held", handsHeld: 1 });
    actor.addItem(plain);
    await h.createItem(plain);
    expect(loaEffects(actor)).toHaveLength(1);
    const eff = makeItem({ name: "Some effect", type: "effect", flag: glow() });
    actor.addItem(eff);
    await h.createItem(eff);
    expect(loaEffects(actor)).toHaveLength(1);
  });

  it("createItem of an item whose actor is missing does not throw", async () => {
    const h = install();
    await expect(h.createItem(sword())).resolves.toBeUndefined();
  });

  it("deleteItem of a physical item reconciles its actor: the effect goes, no immunity", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    await reconcileActor(actor, NOW);
    const h = install();
    await item.delete();
    await h.deleteItem(item);
    expect(loaEffects(actor)).toEqual([]);
    expect(immunityEffects(actor)).toEqual([]);
  });

  it("updateWorldTime, a round change and deleteCombat each sweep (flags and effects go); a turn change does not", async () => {
    for (const fire of [(h) => h.updateWorldTime(NOW + 60, 60), (h) => h.updateCombat({ id: "combat1", round: 13, scene: null }, { round: 13 }), (h) => h.deleteCombat({ id: "combat1", scene: null })]) {
      const item = sword();
      const actor = makeActor({ items: [item] });
      await reconcileActor(actor, NOW);
      const h = install({ actors: [actor] });
      await fire(h);
      expect(item.flags[MID].lightOfAvarice).toBeUndefined();
      expect(loaEffects(actor)).toEqual([]);
    }
    const item = sword();
    const actor = makeActor({ items: [item] });
    const h = install({ actors: [actor] });
    await h.updateCombat({ id: "combat1", round: 13 }, { turn: 2 });
    await h.updateCombat({ id: "combat1", round: 13 }, undefined);
    expect(item.flags[MID].lightOfAvarice).toBeTruthy();
  });

  it("a client that is not the active GM does nothing on any trigger", async () => {
    const item = sword();
    const actor = makeActor({ items: [item] });
    const h = install({ gm: false, actors: [actor] });
    await h.updateItem(item, { system: { equipped: { carryType: "held" } } });
    await h.createItem(item);
    await h.deleteItem(item);
    await h.updateWorldTime(NOW + 600, 600);
    await h.updateCombat({ id: "combat1" }, { round: 99 });
    await h.deleteCombat({ id: "combat1" });
    expect(loaEffects(actor)).toEqual([]);
    expect(item.flags[MID].lightOfAvarice).toBeTruthy();
  });
});

describe("module wiring (#2353)", () => {
  it("module.mjs imports and registers the Light of Avarice hooks once", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src.match(/import \{ registerLightOfAvariceHooks \} from "\.\/light-of-avarice-conditions\.mjs";/g)).toHaveLength(1);
    expect(src.match(/registerLightOfAvariceHooks\(Hooks/g)).toHaveLength(1);
  });
});
