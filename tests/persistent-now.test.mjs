import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyPersistentNow, persistentAmountNow, applyPersistentAmount, LEFT_OUT } from "../scripts/persistent-now.mjs";

// #3600: persistent damage now through the system's own ConditionPF2e#onEndTurn. Live shape (pf2e 8.7.2): a condition item (slug persistent-damage,
// system.persistent = { formula, damageType, dc }, uuid, active) in actor.itemTypes.condition; onEndTurn posts a chat message whose flags.pf2e.origin.uuid
// is the condition's uuid and whose rolls[0] is the evaluated persistent roll; it applies no HP. Compendium shape: the same item with no actor and no methods.
let log;
beforeEach(() => { log = []; globalThis.game = { messages: { contents: log } }; });
afterEach(() => { delete globalThis.game; });

function bleedCondition(actor, { type = "bleed", formula = "1d6", roll = 4, uuid = `Actor.a.Item.pd-${type}`, active = true } = {}) {
  const c = {
    id: `pd-${type}`, uuid, slug: "persistent-damage", type: "condition", active,
    system: { slug: "persistent-damage", persistent: { formula, damageType: type, dc: 15 } },
    onEndTurn: vi.fn(async () => { log.push({ flags: { pf2e: { origin: { uuid } } }, rolls: [{ total: roll, options: { evaluatePersistent: true } }] }); }),
    rollRecovery: vi.fn(async () => {}),
  };
  actor.itemTypes.condition.push(c);
  return c;
}
function actorOf({ hp = 20, temp = 0, resist = 0 } = {}) {
  const actor = {
    id: "a", itemTypes: { condition: [] }, token: { id: "t1" },
    system: { attributes: { hp: { value: hp, max: 40, temp } } },
    applyDamage: vi.fn(async ({ damage }) => {
      let amount = Math.max(0, damage.total - resist);
      const fromTemp = Math.min(actor.system.attributes.hp.temp, amount);
      actor.system.attributes.hp.temp -= fromTemp;
      amount -= fromTemp;
      actor.system.attributes.hp.value = Math.max(0, actor.system.attributes.hp.value - amount);
    }),
  };
  return actor;
}

describe("applyPersistentNow", () => {
  it("one persistent bleed ticks once: the system's own onEndTurn posts it, THAT roll is applied, the HP lost is `taken`", async () => {
    const actor = actorOf({ hp: 20 });
    const c = bleedCondition(actor, { roll: 4 });
    const r = await applyPersistentNow(actor, { types: ["bleed"], token: { id: "t1" } });
    expect(c.onEndTurn).toHaveBeenCalledTimes(1);
    expect(c.onEndTurn).toHaveBeenCalledWith({ token: { id: "t1" } });
    expect(actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(actor.applyDamage.mock.calls[0][0].damage).toBe(log[0].rolls[0]);
    expect(r).toEqual({ ticks: [{ type: "bleed", formula: "1d6", taken: 4 }], total: 4 });
    expect(actor.system.attributes.hp.value).toBe(16);
  });
  it("the condition stays afterwards and no recovery check is rolled by default", async () => {
    const actor = actorOf();
    const c = bleedCondition(actor);
    await applyPersistentNow(actor, { types: ["bleed"] });
    expect(actor.itemTypes.condition).toContain(c);
    expect(c.rollRecovery).not.toHaveBeenCalled();
  });
  it("withRecovery true rolls the flat check too", async () => {
    const actor = actorOf();
    const c = bleedCondition(actor);
    await applyPersistentNow(actor, { types: ["bleed"], withRecovery: true });
    expect(c.rollRecovery).toHaveBeenCalledTimes(1);
  });
  it("a creature with no such condition (or immune: it never gets one) returns an empty result and rolls nothing", async () => {
    const actor = actorOf();
    expect(await applyPersistentNow(actor, { types: ["bleed"] })).toEqual({ ticks: [], total: 0 });
    bleedCondition(actor, { type: "fire" });
    expect(await applyPersistentNow(actor, { types: ["bleed"] })).toEqual({ ticks: [], total: 0 });
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(await applyPersistentNow(null, { types: ["bleed"] })).toEqual({ ticks: [], total: 0 });
  });
  it("only the named types tick; an inactive condition does not", async () => {
    const actor = actorOf({ hp: 30 });
    const bleed = bleedCondition(actor, { roll: 3 });
    const fire = bleedCondition(actor, { type: "fire", roll: 5 });
    const off = bleedCondition(actor, { type: "poison", roll: 2, active: false });
    const r = await applyPersistentNow(actor, { types: ["bleed", "poison"] });
    expect(r.ticks.map((t) => t.type)).toEqual(["bleed"]);
    expect(fire.onEndTurn).not.toHaveBeenCalled();
    expect(off.onEndTurn).not.toHaveBeenCalled();
    expect(bleed.onEndTurn).toHaveBeenCalledTimes(1);
  });
  it("resistance reduces `taken`; temporary Hit Points absorb first and still count as taken", async () => {
    const resisted = actorOf({ hp: 20, resist: 3 });
    bleedCondition(resisted, { roll: 5 });
    expect((await applyPersistentNow(resisted, { types: ["bleed"] })).total).toBe(2);
    const temped = actorOf({ hp: 20, temp: 3 });
    bleedCondition(temped, { roll: 5 });
    const r = await applyPersistentNow(temped, { types: ["bleed"] });
    expect(r.total).toBe(5);
    expect(temped.system.attributes.hp).toMatchObject({ value: 18, temp: 0 });
  });
  it("a world whose tick card applies itself: only the HP change is read, nothing is applied twice", async () => {
    const actor = actorOf({ hp: 20 });
    const c = bleedCondition(actor);
    c.onEndTurn = vi.fn(async () => { actor.system.attributes.hp.value -= 6; });
    const r = await applyPersistentNow(actor, { types: ["bleed"], deps: { autoApplied: true } });
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(r.total).toBe(6);
  });
  it("a thrown onEndTurn, or a tick that was never posted, does not throw; what was taken so far is kept", async () => {
    const actor = actorOf({ hp: 30 });
    bleedCondition(actor, { roll: 4 });
    const bad = bleedCondition(actor, { type: "fire" });
    bad.onEndTurn = vi.fn(async () => { throw new Error("no card"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await applyPersistentNow(actor, { types: ["bleed", "fire"] });
    expect(r.ticks).toEqual([{ type: "bleed", formula: "1d6", taken: 4 }]);
    expect(r.failed).toEqual(["fire"]);
    const silent = actorOf();
    const c = bleedCondition(silent); // the log already holds an OLDER tick of this same condition: it must not be reused
    c.onEndTurn = vi.fn(async () => {});
    expect((await applyPersistentNow(silent, { types: ["bleed"] })).failed).toEqual(["bleed"]);
    expect(silent.applyDamage).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it("finds the tick by the condition's own uuid: another creature's newer tick is not applied", async () => {
    const actor = actorOf({ hp: 20 });
    const c = bleedCondition(actor, { roll: 4 });
    const post = c.onEndTurn;
    c.onEndTurn = vi.fn(async () => { await post(); log.push({ flags: { pf2e: { origin: { uuid: "Actor.other.Item.x" } } }, rolls: [{ total: 99 }] }); });
    expect((await applyPersistentNow(actor, { types: ["bleed"] })).total).toBe(4);
  });
});

describe("persistentAmountNow", () => {
  it("rolls the active condition's formula without applying it; 0 when there is none", () => {
    const actor = actorOf();
    bleedCondition(actor, { formula: "2d6+1" });
    const roll = vi.fn(() => 9);
    expect(persistentAmountNow(actor, "bleed", { rollDice: roll })).toBe(9);
    expect(roll).toHaveBeenCalledWith("2d6+1");
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(persistentAmountNow(actor, "fire", { rollDice: roll })).toBe(0);
    expect(persistentAmountNow(null, "bleed")).toBe(0);
  });
  it("the default dice stay inside the formula's range", () => {
    const actor = actorOf();
    bleedCondition(actor, { formula: "1d6+2" });
    for (let i = 0; i < 50; i += 1) { const n = persistentAmountNow(actor, "bleed"); expect(n).toBeGreaterThanOrEqual(3); expect(n).toBeLessThanOrEqual(8); }
  });
});

describe("applyPersistentAmount", () => {
  class FakeRoll {
    constructor(formula, data, options) { this.formula = formula; this.options = options; this.total = Number(/\((\d+)\)/.exec(formula)?.[1]); }
    async evaluate() { return this; }
    async alter(m) { const r = new FakeRoll(this.formula, {}, this.options); r.total = Math.floor(this.total * m); return r; }
    async toMessage(d) { this.posted = d; }
  }
  it("rolls the fixed amount as an evaluated persistent roll, scales it by the multiplier, applies it and reports the HP lost", async () => {
    const actor = actorOf({ hp: 20 });
    const r = await applyPersistentAmount(actor, { type: "bleed", amount: 6, multiplier: 2, DamageRoll: FakeRoll, flavor: "x" });
    const applied = actor.applyDamage.mock.calls[0][0].damage;
    expect(applied.formula).toBe("(6)[persistent,bleed]");
    expect(applied.options).toEqual({ evaluatePersistent: true });
    expect(applied.total).toBe(12);
    expect(r).toEqual({ taken: 12 });
    expect(actor.system.attributes.hp.value).toBe(8);
  });
  it("a multiplier of 1 keeps the roll; a zero amount or multiplier does nothing", async () => {
    const actor = actorOf({ hp: 20 });
    expect(await applyPersistentAmount(actor, { type: "bleed", amount: 5, DamageRoll: FakeRoll })).toEqual({ taken: 5 });
    expect(await applyPersistentAmount(actor, { type: "bleed", amount: 0, DamageRoll: FakeRoll })).toEqual({ taken: 0 });
    expect(await applyPersistentAmount(actor, { type: "bleed", amount: 5, multiplier: 0, DamageRoll: FakeRoll })).toEqual({ taken: 0 });
    expect(actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("resistance reduces what is taken", async () => {
    const actor = actorOf({ hp: 20, resist: 2 });
    expect(await applyPersistentAmount(actor, { type: "bleed", amount: 5, DamageRoll: FakeRoll })).toEqual({ taken: 3 });
  });
});

describe("the audit", () => {
  it("names the abilities left out, each with a reason", () => {
    expect(Object.keys(LEFT_OUT).sort()).toEqual(["Achaekek's Clutch", "Administer First Aid", "Come In From the Wilderness", "Dig Quickly", "Dousing Spell", "Snuff", "Take its Course"]);
    for (const reason of Object.values(LEFT_OUT)) expect(reason.length).toBeGreaterThan(5);
  });
});
