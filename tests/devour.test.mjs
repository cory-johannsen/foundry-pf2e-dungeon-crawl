import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyLastStrikeFollowup, devourBonusFor, devourModifiers, devourEffectSource } from "../scripts/last-strike-followups.mjs";
import { runManeuverCheck } from "../scripts/combat-leaves.mjs";
import { entryNamed, item, user, victim, deps } from "./helpers/last-strike-deps.mjs";

// #2794: Gau Cho Rong, Devour: "The target takes 1d6 persistent bleed damage. ... for 1 minute, ... +2 circumstance bonus to Intimidation checks to Demoralize that creature."
const MODULE = "pf2e-dungeon-crawl";
const entry = entryNamed("Devour");
const devour = (combatant, target, d) => applyLastStrikeFollowup({ combatant, item: item("Devour"), entry, target }, d);

describe("Devour executor", () => {
  it("1d6 persistent bleed through the damage pipeline and a flagged 1-minute effect on the user naming the target", async () => {
    const d = deps();
    const gau = user();
    const r = await devour(gau, victim("live", ["human"]), d);
    expect(d.log.slice(0, 2)).toEqual([["roll", "1d6", "persistent,bleed"], ["damage", "1d6", "persistent,bleed", "pc", 1]]);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "pc" } });
    expect(r.text).toMatch(/Hero takes 1d6 persistent bleed damage.*languages Hero knows.*\+2 circumstance to Demoralize Hero for 1 minute/);
    const [fx] = gau.actor.itemTypes.effect;
    expect(fx.flags[MODULE].devoured).toEqual({ targetId: "pc", expiresAtWorldTime: 1060, value: 2 });
    expect(fx.system.duration).toEqual({ value: 1, unit: "minutes", expiry: null, sustained: false });
    expect(d.rollSaveFor).not.toHaveBeenCalled();
  });
  it("the effect is made even for a bleed-immune target (the text's second sentence does not depend on the damage)", async () => {
    const d = deps({ applyDamage: async () => ({ dealt: 0 }) });
    const gau = user();
    const r = await devour(gau, victim("compendium", ["construct"]), d);
    expect(gau.actor.itemTypes.effect).toHaveLength(1);
    expect(r.tone).toBe("success");
    expect(r.text).toMatch(/takes no persistent bleed damage \(immune\)/);
  });
  it("a failing effect creation is a GM note naming the +2 and the minute; the damage still stands", async () => {
    const d = deps({ createEffect: async () => { throw new Error("denied"); } });
    const r = await devour(user(), victim("live"), d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/effect could not be created.*\+2 circumstance to Demoralize Hero for 1 minute by hand/);
    expect(d.log[1][0]).toBe("damage");
  });
});

describe("devourBonusFor: only that creature, only for 1 minute", () => {
  const fx = (targetId, expires, value = 2) => ({ flags: { [MODULE]: { devoured: { targetId, expiresAtWorldTime: expires, value } } } });
  it("+2 against the named target while unexpired", () => {
    expect(devourBonusFor({ itemTypes: { effect: [fx("pc", 1060)] } }, "pc", 1000)).toBe(2);
    expect(devourBonusFor({ itemTypes: { effect: [fx("pc", 1060)] } }, "pc", 1059)).toBe(2);
  });
  it("0 against another creature, at and after expiry, with no effect and with bad input", () => {
    const actor = { itemTypes: { effect: [fx("pc", 1060)] } };
    expect(devourBonusFor(actor, "other", 1000)).toBe(0);
    expect(devourBonusFor(actor, "pc", 1060)).toBe(0);
    expect(devourBonusFor(actor, "pc", 5000)).toBe(0);
    expect(devourBonusFor({ itemTypes: { effect: [] } }, "pc", 1000)).toBe(0);
    expect(devourBonusFor(null, "pc", 1000)).toBe(0);
    expect(devourBonusFor(actor, null, 1000)).toBe(0);
    expect(devourBonusFor(actor, "pc", undefined)).toBe(0);
    expect(devourBonusFor({ itemTypes: { effect: [{ flags: { [MODULE]: { devoured: { targetId: "pc" } } } }] } }, "pc", 1000)).toBe(0);
  });
  it("reads an Array (itemTypes.effect), a Collection (items Map) and an items Array alike; circumstance bonuses do not stack", () => {
    expect(devourBonusFor({ items: new Map([["a", fx("pc", 1060)]]) }, "pc", 1000)).toBe(2);
    expect(devourBonusFor({ items: [fx("pc", 1060)] }, "pc", 1000)).toBe(2);
    expect(devourBonusFor({ itemTypes: { effect: [fx("pc", 1060), fx("pc", 1100)] } }, "pc", 1000)).toBe(2);
  });
  it("devourModifiers builds one +2 circumstance modifier, or none without the Modifier class or the bonus", () => {
    const made = [];
    const makeModifier = (o) => { made.push(o); return o; };
    const actor = { itemTypes: { effect: [fx("pc", 1060)] } };
    expect(devourModifiers(actor, { id: "pc" }, { now: 1000, makeModifier })).toHaveLength(1);
    expect(made[0]).toMatchObject({ modifier: 2, type: "circumstance" });
    expect(devourModifiers(actor, { id: "other" }, { now: 1000, makeModifier })).toEqual([]);
    expect(devourModifiers(actor, { id: "pc" }, { now: 1000, makeModifier: null })).toEqual([]);
    expect(devourModifiers(actor, { id: "pc" }, { now: 2000, makeModifier })).toEqual([]);
  });
  it("the effect source carries the flag the reader reads", () => {
    const s = devourEffectSource({ name: "Gau", abilityName: "Devour", targetId: "pc", targetName: "Hero", now: 10, bonus: { value: 2, seconds: 60 } });
    expect(devourBonusFor({ itemTypes: { effect: [s] } }, "pc", 11)).toBe(2);
    expect(devourBonusFor({ itemTypes: { effect: [s] } }, "pc", 70)).toBe(0);
  });
});

describe("the Demoralize check itself (the real runManeuverCheck) carries the Devour bonus", () => {
  let seen;
  beforeEach(() => {
    seen = [];
    globalThis.game = { time: { worldTime: 1000 }, pf2e: { Modifier: class { constructor(o) { Object.assign(this, o); } }, actions: { demoralize: (o) => { seen.push(o); o.callback({ outcome: "success" }); }, grapple: (o) => { seen.push(o); o.callback({ outcome: "success" }); } } } };
  });
  const fx = { flags: { [MODULE]: { devoured: { targetId: "pc", expiresAtWorldTime: 1060, value: 2 } } } };
  const gau = () => ({ id: "gau", actor: { itemTypes: { effect: [fx] } } });
  const tgt = (id) => ({ id, actor: { getStatistic: () => ({ dc: { value: 15 } }) }, token: {} });
  it("Demoralize of the devoured creature gets +2 circumstance; of another creature, none; a Grapple, none", async () => {
    await runManeuverCheck("demoralize", gau(), tgt("pc"), {});
    await runManeuverCheck("demoralize", gau(), tgt("other"), {});
    await runManeuverCheck("grapple", gau(), tgt("pc"), {});
    expect(seen[0].modifiers).toHaveLength(1);
    expect(seen[0].modifiers[0]).toMatchObject({ modifier: 2, type: "circumstance" });
    expect(seen[1].modifiers).toBeUndefined();
    expect(seen[2].modifiers).toBeUndefined();
  });
  it("after the minute the bonus is gone, and a caller's own modifiers are kept", async () => {
    globalThis.game.time.worldTime = 1060;
    await runManeuverCheck("demoralize", gau(), tgt("pc"), {});
    expect(seen[0].modifiers).toBeUndefined();
    globalThis.game.time.worldTime = 1000;
    const own = { modifier: -5, type: "untyped" };
    await runManeuverCheck("demoralize", gau(), tgt("pc"), { modifiers: [own] });
    expect(seen[1].modifiers).toHaveLength(2);
    expect(seen[1].modifiers).toContain(own);
  });
});
