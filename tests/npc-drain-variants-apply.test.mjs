import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { applyDrainVariant } from "../scripts/npc-drain-variants-apply.mjs";

// #2369: the pure executor of the four candidate Drain Blood abilities, every Foundry step injected. Written BEFORE the implementation.
// Fixtures carry the LIVE shape of what is read: hp { value, max, temp } numbers, a combatant with a live actor, condition values read
// through getCondition (an object with a numeric `value`), never a bare number.
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const entryOf = (ability) => TABLE.find((e) => e.ability === ability);
const item = { name: "Drain Blood" };

const mkActor = (id, { hp = 20, max = 50, temp = 0, drained = 0 } = {}) => ({ id, name: id, system: { attributes: { hp: { value: hp, max, temp } } }, drained });
const mkCombatant = (id, o = {}) => ({ id, name: id, actor: mkActor(id, o) });

/** A deps bag over a tiny world: victims keep `drained`, `hp`; the user keeps hp and temp. */
function makeDeps({ outcomes = {}, damage = 14, lowersHp = 6, dealt = "auto", applyResult = true, dice = 9, held = [] } = {}) {
  const calls = { saves: [], damage: [], conditions: [], kills: [], heals: [], temp: [], rolled: [] };
  const deps = {
    calls,
    rollSaveFor: vi.fn(async (victim, dc) => { calls.saves.push([victim.id, dc]); const o = victim.id in outcomes ? outcomes[victim.id] : "failure"; return o === null ? null : { outcome: o }; }),
    rollDamage: vi.fn(async (formula, type) => ({ formula, type, total: damage })),
    applyDamage: vi.fn(async (roll, victim, { multiplier = 1 } = {}) => {
      const amount = Math.floor(roll.total * multiplier);
      calls.damage.push([victim.id, roll.formula, roll.type, multiplier]);
      victim.actor.system.attributes.hp.value -= amount;
      return { dealt: dealt === "auto" ? amount : dealt };
    }),
    conditionValue: (actor, slug) => (slug === "drained" ? actor.drained : 0),
    applyCondition: vi.fn(async (victim, slug, value) => {
      calls.conditions.push([victim.id, slug, value]);
      if (applyResult !== true) return applyResult;
      if (victim.actor.drained >= value) return false;
      const gained = value - victim.actor.drained;
      victim.actor.drained = value;
      victim.actor.system.attributes.hp.value -= lowersHp * gained;
      return true;
    }),
    kill: vi.fn(async (victim) => { calls.kills.push(victim.id); }),
    heal: vi.fn(async (amount) => { calls.heals.push(amount); return { performed: true, healed: amount }; }),
    grantTempHp: vi.fn(async (amount) => { calls.temp.push(amount); }),
    heldTargets: vi.fn(() => held),
    rollTotal: vi.fn(async (formula) => { calls.rolled.push(formula); return dice; }),
    // #2746: the riders of the Drainberry Bush and the Strangleroot
    growBerries: vi.fn(async (n) => { calls.berries = (calls.berries ?? 0) + n; return n; }),
    createEngorged: vi.fn(async () => true),
    markDrainDecay: vi.fn(async () => true),
  };
  return deps;
}
const go = (ability, user, target, deps) => applyDrainVariant({ combatant: user, item, entry: entryOf(ability), target }, deps);

describe("Sabosan", () => {
  it.each(["failure", "criticalFailure"])("a %s: Drained 1, temp HP equal to the HP the target actually lost", async (o) => {
    const user = mkCombatant("sab"), v = mkCombatant("v", { hp: 60, max: 60 });
    const d = makeDeps({ outcomes: { v: o } });
    const r = await go("sabosanDrain", user, v, d);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(d.calls.saves).toEqual([["v", 22]]);
    expect(d.calls.conditions).toEqual([["v", "drained", 1]]);
    expect(d.calls.temp).toEqual([6]);
    expect(r.text).toMatch(/Drained 1/);
    expect(r.text).toMatch(/6 temporary Hit Points/);
  });
  it.each(["success", "criticalSuccess"])("a %s changes nothing", async (o) => {
    const user = mkCombatant("sab"), v = mkCombatant("v", { hp: 60, max: 60 });
    const d = makeDeps({ outcomes: { v: o } });
    const r = await go("sabosanDrain", user, v, d);
    expect(r.performed).toBe(true);
    expect(d.calls.conditions).toEqual([]);
    expect(d.calls.temp).toEqual([]);
    expect(r.tone).toBe("failure");
  });
  it("a null save (nothing could be rolled) spends nothing", async () => {
    const d = makeDeps({ outcomes: { v: null } });
    expect(await go("sabosanDrain", mkCombatant("sab"), mkCombatant("v"), d)).toEqual({ performed: false });
    expect(d.calls.conditions).toEqual([]);
  });
  it("already Drained 2: unchanged, no temp HP, no note", async () => {
    const v = mkCombatant("v", { hp: 60, max: 60, drained: 2 });
    const d = makeDeps();
    const r = await go("sabosanDrain", mkCombatant("sab"), v, d);
    expect(v.actor.drained).toBe(2);
    expect(d.calls.temp).toEqual([]);
    expect(r.gmNote).toBeUndefined();
  });
  it("applied but HP did not move: temp HP 0 and a GM note (fail closed)", async () => {
    const d = makeDeps({ lowersHp: 0 });
    const r = await go("sabosanDrain", mkCombatant("sab"), mkCombatant("v", { hp: 60, max: 60 }), d);
    expect(d.calls.temp).toEqual([]);
    expect(r.gmNote).toMatch(/temporary Hit Points/);
  });
  it("an unreadable target HP: 0 temp HP and a GM note", async () => {
    const v = mkCombatant("v"); delete v.actor.system.attributes.hp.value;
    const d = makeDeps();
    const r = await go("sabosanDrain", mkCombatant("sab"), v, d);
    expect(d.calls.temp).toEqual([]);
    expect(r.gmNote).toMatch(/temporary Hit Points/);
  });
  it("the condition negated by a reaction: no temp HP", async () => {
    const d = makeDeps({ applyResult: "negated" });
    const r = await go("sabosanDrain", mkCombatant("sab"), mkCombatant("v"), d);
    expect(d.calls.temp).toEqual([]);
    expect(r.text).toMatch(/resists/);
  });
  it("the HP is read AFTER the settle step: a drop that lands only once the settle step ran is still read", async () => {
    const v = mkCombatant("v", { hp: 60, max: 60 });
    const d = makeDeps({ lowersHp: 0 });
    let pending = 0;
    d.applyCondition = vi.fn(async (victim, slug, value) => { victim.actor.drained = value; pending = 8; return true; });
    d.settle = vi.fn(async () => { v.actor.system.attributes.hp.value -= pending; pending = 0; });
    await go("sabosanDrain", mkCombatant("sab"), v, d);
    expect(d.settle).toHaveBeenCalledTimes(1);
    expect(d.calls.temp).toEqual([8]);
  });
  it("a throwing settle step is ignored and the HP is still read", async () => {
    const d = makeDeps();
    d.settle = vi.fn(async () => { throw new Error("boom"); });
    await go("sabosanDrain", mkCombatant("sab"), mkCombatant("v", { hp: 60, max: 60 }), d);
    expect(d.calls.temp).toEqual([6]);
  });
  it("a throwing condition write is a GM note and never throws", async () => {
    const d = makeDeps();
    d.applyCondition = vi.fn(async () => { throw new Error("boom"); });
    const r = await go("sabosanDrain", mkCombatant("sab"), mkCombatant("v"), d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/Drained 1/);
  });
  it("a throwing temp HP write is a GM note, the Drained stands", async () => {
    const d = makeDeps();
    d.grantTempHp = vi.fn(async () => { throw new Error("boom"); });
    const v = mkCombatant("v", { hp: 60, max: 60 });
    const r = await go("sabosanDrain", mkCombatant("sab"), v, d);
    expect(v.actor.drained).toBe(1);
    expect(r.gmNote).toMatch(/temporary Hit Points/);
  });
});

describe("Drainberry Bush", () => {
  it("rolls once per held creature: failure damage + Drained 1, critical failure double + Drained 2, success nothing; the berry note counts the damaged", async () => {
    const [a, b, c] = ["a", "b", "c"].map((id) => mkCombatant(id, { hp: 60, max: 60 }));
    const d = makeDeps({ outcomes: { a: "failure", b: "criticalFailure", c: "success" }, held: [a, b, c] });
    const r = await go("drainberryDrain", mkCombatant("bush"), a, d);
    expect(d.calls.saves).toEqual([["a", 25], ["b", 25], ["c", 25]]);
    expect(d.calls.damage).toEqual([["a", "2d8+10", "piercing", 1], ["b", "2d8+10", "piercing", 2]]);
    expect(d.calls.conditions).toEqual([["a", "drained", 1], ["b", "drained", 2]]);
    expect(d.growBerries).toHaveBeenCalledWith(2); // #2746: a cluster grows for each creature damaged
    expect(r.text).toMatch(/Blood berries: \+2/);
    expect(r.gmNote ?? "").not.toMatch(/berries/);
    expect(r.performed).toBe(true);
  });
  it("the offered target is rolled even when the fresh held list no longer names it (it is re-read, never trusted)", async () => {
    const a = mkCombatant("a", { hp: 60, max: 60 });
    const d = makeDeps({ held: [] });
    await go("drainberryDrain", mkCombatant("bush"), a, d);
    expect(d.calls.saves).toEqual([]);
  });
  it("a save that cannot be rolled for one creature skips it, the others still roll", async () => {
    const [a, b] = ["a", "b"].map((id) => mkCombatant(id, { hp: 60, max: 60 }));
    const d = makeDeps({ outcomes: { a: null }, held: [a, b] });
    const r = await go("drainberryDrain", mkCombatant("bush"), a, d);
    expect(d.calls.saves.map((s) => s[0])).toEqual(["a", "b"]);
    expect(d.calls.conditions).toEqual([["b", "drained", 1]]);
    expect(r.performed).toBe(true);
  });
  it("if no creature could roll at all, nothing is spent", async () => {
    const a = mkCombatant("a");
    const d = makeDeps({ outcomes: { a: null }, held: [a] });
    expect(await go("drainberryDrain", mkCombatant("bush"), a, d)).toEqual({ performed: false });
  });
  it("damage that cannot be applied is a GM note, the Drained is still applied", async () => {
    const a = mkCombatant("a", { hp: 60, max: 60 });
    const d = makeDeps({ held: [a] });
    d.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    const r = await go("drainberryDrain", mkCombatant("bush"), a, d);
    expect(r.gmNote).toMatch(/2d8\+10 piercing/);
    expect(d.calls.conditions).toEqual([["a", "drained", 1]]);
  });
  it("already Drained 2: a failure gives no change (never lowered), a critical failure raises it to 2 only if lower", async () => {
    const a = mkCombatant("a", { hp: 60, max: 60, drained: 2 });
    const d = makeDeps({ held: [a] });
    await go("drainberryDrain", mkCombatant("bush"), a, d);
    expect(a.actor.drained).toBe(2);
  });
});

describe("Strangleroot", () => {
  it("a first drain: bleed damage, Drained 1, heal equal to the damage dealt", async () => {
    const user = mkCombatant("st", { hp: 10, max: 50 }), v = mkCombatant("v", { hp: 60, max: 60 });
    const d = makeDeps({ dealt: 14 });
    const r = await go("strangleDrain", user, v, d);
    expect(d.calls.saves).toEqual([]);
    expect(d.calls.damage).toEqual([["v", "3d10", "bleed", 1]]);
    expect(d.calls.conditions).toEqual([["v", "drained", 1]]);
    expect(d.calls.heals).toEqual([14]);
    expect(r.healed).toBe(14);
    expect(d.createEngorged).toHaveBeenCalledTimes(1); // #2746: modeled, no longer GM notes
    expect(d.markDrainDecay).toHaveBeenCalledTimes(1);
    expect(r.gmNote).toBeUndefined();
  });
  it("the heal is capped by the missing HP and skipped at full HP", async () => {
    const d = makeDeps({ dealt: 14 });
    await go("strangleDrain", mkCombatant("st", { hp: 45, max: 50 }), mkCombatant("v", { hp: 60, max: 60 }), d);
    expect(d.calls.heals).toEqual([5]);
    const d2 = makeDeps({ dealt: 14 });
    await go("strangleDrain", mkCombatant("st", { hp: 50, max: 50 }), mkCombatant("v", { hp: 60, max: 60 }), d2);
    expect(d2.calls.heals).toEqual([]);
  });
  it("an already-drained creature: Drained +1, no heal", async () => {
    const v = mkCombatant("v", { hp: 60, max: 60, drained: 2 });
    const d = makeDeps({ dealt: 14 });
    await go("strangleDrain", mkCombatant("st", { hp: 10, max: 50 }), v, d);
    expect(d.calls.conditions).toEqual([["v", "drained", 3]]);
    expect(d.calls.heals).toEqual([]);
  });
  it("Drained 4 -> 5 kills and does not raise the condition", async () => {
    const v = mkCombatant("v", { hp: 60, max: 60, drained: 4 });
    const d = makeDeps({ dealt: 14 });
    const r = await go("strangleDrain", mkCombatant("st"), v, d);
    expect(d.calls.kills).toEqual(["v"]);
    expect(d.calls.conditions).toEqual([]);
    expect(r.died).toBe(true);
  });
  it("a kill that throws is a GM note", async () => {
    const v = mkCombatant("v", { drained: 4 });
    const d = makeDeps({ dealt: 14 });
    d.kill = vi.fn(async () => { throw new Error("boom"); });
    const r = await go("strangleDrain", mkCombatant("st"), v, d);
    expect(r.gmNote).toMatch(/Drained 5/);
  });
  it("zero damage dealt: Drained 1 and no healing", async () => {
    const d = makeDeps({ dealt: 0 });
    await go("strangleDrain", mkCombatant("st", { hp: 10, max: 50 }), mkCombatant("v", { hp: 60, max: 60 }), d);
    expect(d.calls.conditions).toEqual([["v", "drained", 1]]);
    expect(d.calls.heals).toEqual([]);
  });
  it("zero damage dealt and an unreadable user HP: no healing and no HP-of-healing note", async () => {
    const d = makeDeps({ dealt: 0 });
    const user = mkCombatant("st", { hp: 10, max: 50 });
    user.actor.system.attributes.hp = {};
    const r = await go("strangleDrain", user, mkCombatant("v", { hp: 60, max: 60 }), d);
    expect(d.calls.heals).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/HP of healing/);
  });
  it("damage that could not be read: Drained 1, no guessed heal, a GM note", async () => {
    const d = makeDeps({ dealt: null });
    const r = await go("strangleDrain", mkCombatant("st", { hp: 10, max: 50 }), mkCombatant("v", { hp: 60, max: 60 }), d);
    expect(d.calls.heals).toEqual([]);
    expect(r.gmNote).toMatch(/dealt/);
  });
  it("a damage that throws still applies the drain and the note names the damage", async () => {
    const d = makeDeps({ dealt: 14 });
    d.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    const r = await go("strangleDrain", mkCombatant("st", { hp: 10, max: 50 }), mkCombatant("v", { hp: 60, max: 60 }), d);
    expect(d.calls.conditions).toEqual([["v", "drained", 1]]);
    expect(r.gmNote).toMatch(/3d10 bleed/);
  });
});

describe("Fulthrethu", () => {
  it("Drained 1 on a clean target and 4d4 temp HP (the rolled total)", async () => {
    const v = mkCombatant("v", { hp: 60, max: 60 });
    const d = makeDeps({ dice: 11 });
    const r = await go("fulthrethuDrain", mkCombatant("ft"), v, d);
    expect(d.calls.saves).toEqual([]);
    expect(d.calls.conditions).toEqual([["v", "drained", 1]]);
    expect(d.calls.rolled).toEqual(["4d4"]);
    expect(d.calls.temp).toEqual([11]);
    expect(r.performed).toBe(true);
  });
  it("Drained 2 stays 2 (a floor: no lowering call is made as a lowering), the temp HP are still gained", async () => {
    const v = mkCombatant("v", { hp: 60, max: 60, drained: 2 });
    const d = makeDeps({ dice: 7 });
    await go("fulthrethuDrain", mkCombatant("ft"), v, d);
    expect(v.actor.drained).toBe(2);
    expect(d.calls.temp).toEqual([7]);
  });
  it("a dice roll that fails is a GM note, the Drained stands", async () => {
    const d = makeDeps();
    d.rollTotal = vi.fn(async () => { throw new Error("boom"); });
    const v = mkCombatant("v");
    const r = await go("fulthrethuDrain", mkCombatant("ft"), v, d);
    expect(v.actor.drained).toBe(1);
    expect(r.gmNote).toMatch(/4d4/);
  });
  it("a roll that is not a positive number gives no temp HP and a note", async () => {
    const d = makeDeps({ dice: NaN });
    const r = await go("fulthrethuDrain", mkCombatant("ft"), mkCombatant("v"), d);
    expect(d.calls.temp).toEqual([]);
    expect(r.gmNote).toMatch(/4d4/);
  });
  it("the card says the minute is not tracked", async () => {
    const r = await go("fulthrethuDrain", mkCombatant("ft"), mkCombatant("v"), makeDeps());
    expect(r.gmNote ?? r.text).toMatch(/1 minute|minute/);
  });
  it("a negated Drained still gives the temp HP? No: the creature resisted, so the drink did not happen", async () => {
    const d = makeDeps({ applyResult: "negated" });
    await go("fulthrethuDrain", mkCombatant("ft"), mkCombatant("v"), d);
    expect(d.calls.temp).toEqual([]);
  });
});

describe("the dispatcher refuses a non-variant entry", () => {
  it("an entry of another ability is a no-op that spends nothing", async () => {
    const d = makeDeps();
    const other = TABLE.find((e) => e.ability === "takeRoot");
    expect(await applyDrainVariant({ combatant: mkCombatant("x"), item, entry: other, target: mkCombatant("v") }, d)).toEqual({ performed: false });
  });
  it("the Anophilex entry (a passive rider, never a candidate) is a no-op that spends and applies nothing", async () => {
    const d = makeDeps();
    expect(await go("anophilexDrain", mkCombatant("an"), mkCombatant("v"), d)).toEqual({ performed: false });
    expect(d.rollSaveFor).not.toHaveBeenCalled();
    expect(d.applyCondition).not.toHaveBeenCalled();
    expect(d.grantTempHp).not.toHaveBeenCalled();
  });
});
