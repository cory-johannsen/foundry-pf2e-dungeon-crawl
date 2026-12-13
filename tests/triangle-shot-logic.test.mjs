import { describe, it, expect, vi } from "vitest";
import {
  TRIANGLE_SHOT_SLUG, TRIANGLE_SHOT_OPTION, STANCE_SLUG, isTriangleShotMessage, inMonasticArcherStance, pickBowStrike,
  triangleShotVariant, allThreeHit, hasTriangleShot, isStanding, applyBleedWith, BLEED_DAMAGE_FORMULA, bleedCondition, stunTriggers, wouldDefeatHeld,
} from "../scripts/triangle-shot-logic.mjs";
import { wouldDefeatHeld as wouldDefeatHeldFlurry, wouldDefeatTarget } from "../scripts/flurry-of-blows-logic.mjs";

// #1754. The card: pf2e's origin data for a feat card (Array rollOptions holding
// origin:item:slug:<slug>; the prepared item's slug is sluggify(name) because the pack item's system.slug is null).
const card = (slug, type = "feat", extra = {}) => ({ flags: { pf2e: { origin: { type, rollOptions: [`origin:item:slug:${slug}`] }, ...extra } } });

describe("constants", () => {
  it("names the feat, its roll option and the stance effect", () => {
    expect(TRIANGLE_SHOT_SLUG).toBe("triangle-shot");
    expect(TRIANGLE_SHOT_OPTION).toBe("triangle-shot");
    expect(STANCE_SLUG).toBe("stance-monastic-archer-stance");
  });
});

describe("isTriangleShotMessage", () => {
  it("is true for the feat card", () => expect(isTriangleShotMessage(card("triangle-shot"))).toBe(true));
  it("is false for a non-feat origin, Flurry's card, a roll with a context and junk", () => {
    expect(isTriangleShotMessage(card("triangle-shot", "action"))).toBe(false);
    expect(isTriangleShotMessage(card("flurry-of-blows"))).toBe(false);
    expect(isTriangleShotMessage(card("triangle-shot", "feat", { context: { type: "attack-roll" } }))).toBe(false);
    expect(isTriangleShotMessage({})).toBe(false);
    expect(isTriangleShotMessage(null)).toBe(false);
  });
  it("is false when rollOptions is not an Array (a Set is not what a chat message flag holds)", () => {
    expect(isTriangleShotMessage({ flags: { pf2e: { origin: { type: "feat", rollOptions: new Set(["origin:item:slug:triangle-shot"]) } } } })).toBe(false);
  });
});

describe("inMonasticArcherStance", () => {
  // pf2e: the pack effect "Stance: Monastic Archer Stance" has system.slug null, so a live item's slug is sluggify(name).
  class LiveEffect { constructor(name, slug) { this.name = name; this.type = "effect"; this.slug = slug; } }
  const stanceByName = { name: "Stance: Monastic Archer Stance", slug: null };
  it("is true from an effects Array whose slug is null (name is read)", () => {
    expect(inMonasticArcherStance({ itemTypes: { effect: [stanceByName] } })).toBe(true);
  });
  it("is true from the derived slug", () => {
    expect(inMonasticArcherStance({ itemTypes: { effect: [{ slug: STANCE_SLUG, name: "x" }] } })).toBe(true);
  });
  it("is true from a Set / Map-values collection of live items (iterables, not only Arrays)", () => {
    expect(inMonasticArcherStance({ itemTypes: { effect: new Set([new LiveEffect("Stance: Monastic Archer Stance", STANCE_SLUG)]) } })).toBe(true);
    expect(inMonasticArcherStance({ itemTypes: { effect: new Map([["a", new LiveEffect("Stance: Monastic Archer Stance", null)]]).values() } })).toBe(true);
  });
  it("is false with no stance, another stance, or nothing", () => {
    expect(inMonasticArcherStance({ itemTypes: { effect: [] } })).toBe(false);
    expect(inMonasticArcherStance({ itemTypes: { effect: [{ slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade" }] } })).toBe(false);
    expect(inMonasticArcherStance({})).toBe(false);
    expect(inMonasticArcherStance(null)).toBe(false);
  });
});

describe("pickBowStrike", () => {
  // StrikeData: type "strike", ready, totalModifier; item.isRanged is a getter on the live weapon, item.system.group a string.
  class LiveWeapon { constructor(group, ranged) { this._g = group; this._r = ranged; this.system = { group }; } get isRanged() { return this._r; } }
  const mk = (slug, group, mod, over = {}, ranged = true) => ({ type: "strike", slug, ready: true, totalModifier: mod, item: new LiveWeapon(group, ranged), ...over });
  const reachOf = () => 12;
  const pick = (actions, d = 6) => pickBowStrike(actions, d, { reachOf });
  it("picks the best ready bow Strike", () => {
    expect(pick([mk("short", "bow", 20), mk("long", "bow", 22)]).slug).toBe("long");
  });
  it("accepts a plain-object item too", () => {
    expect(pick([{ type: "strike", ready: true, totalModifier: 5, slug: "p", item: { isRanged: true, system: { group: "bow" } } }]).slug).toBe("p");
  });
  it.each([
    ["melee", mk("fist", "brawling", 30, {}, false)],
    ["a crossbow", mk("xbow", "crossbow", 30)],
    ["not ready", mk("nr", "bow", 30, { ready: false })],
    ["a non-strike action", mk("na", "bow", 30, { type: "blast" })],
  ])("ignores %s", (_n, a) => expect(pick([a, mk("ok", "bow", 1)]).slug).toBe("ok"));
  it("ignores a bow out of range and returns null with nothing usable", () => {
    expect(pick([mk("far", "bow", 9)], 13)).toBeNull();
    expect(pick([], 1)).toBeNull();
    expect(pick(undefined, 1)).toBeNull();
  });
});

describe("triangleShotVariant", () => {
  const atk = (over = {}) => ({ msgId: "a", isMapRelevant: true, type: "action", ...over });
  it("is the current MAP step, the same for every Strike", () => {
    expect(triangleShotVariant([])).toBe(0);
    expect(triangleShotVariant([atk()])).toBe(1);
    expect(triangleShotVariant([atk(), atk(), atk()])).toBe(2);
  });
});

describe("allThreeHit", () => {
  it.each([
    [["success", "success", "success"], true],
    [["criticalSuccess", "success", "criticalSuccess"], true],
    [["success", "success", "failure"], false],
    [["success", "criticalFailure", "success"], false],
    [["success", "success"], false],
    [[], false],
    [undefined, false],
    [["success", "success", null], false],
  ])("%j -> %s", (o, r) => expect(allThreeHit(o)).toBe(r));
});

describe("bleedCondition", () => {
  it("is 3d6 persistent bleed whatever the outcomes (a critical is not doubled)", () => {
    const c = bleedCondition();
    expect(c).toEqual({ slug: "persistent-damage", damageType: "bleed", formula: "3d6", doubledOnCritical: false });
    expect(bleedCondition(["criticalSuccess", "criticalSuccess", "criticalSuccess"])).toEqual(c);
  });
});

describe("stunTriggers", () => {
  it("fires when any Strike hit and damage got through", () => {
    expect(stunTriggers(["failure", "success", "failure"], 7)).toBe(true);
    expect(stunTriggers(["criticalSuccess"], 1)).toBe(true);
  });
  it("does not fire with no hit or no applied damage", () => {
    expect(stunTriggers(["failure", "criticalFailure"], 9)).toBe(false);
    expect(stunTriggers(["success", "success", "success"], 0)).toBe(false);
    expect(stunTriggers([], 5)).toBe(false);
  });
});

describe("wouldDefeatHeld", () => {
  const actor = (hp, temp = 0, extra = {}) => ({ attributes: { hp: { value: hp, temp }, resistances: [], immunities: [], ...extra } });
  const roll = (total) => ({ total });
  it("sums the held rolls against hit points plus temporary hit points", () => {
    expect(wouldDefeatHeld(actor(20), [roll(9)])).toBe(false);
    expect(wouldDefeatHeld(actor(20), [roll(9), roll(11)])).toBe(true);
    expect(wouldDefeatHeld(actor(20), [roll(5), roll(6), roll(9)])).toBe(true);
    expect(wouldDefeatHeld(actor(10, 10), [roll(10), roll(9)])).toBe(false);
    expect(wouldDefeatHeld(actor(10, 10), [roll(10), roll(10)])).toBe(true);
  });
  it("is false with resistances or immunities, no hp or no rolls", () => {
    expect(wouldDefeatHeld(actor(5, 0, { resistances: [{ type: "fire", value: 2 }] }), [roll(50)])).toBe(false);
    expect(wouldDefeatHeld(actor(5, 0, { immunities: [{ type: "poison" }] }), [roll(50)])).toBe(false);
    expect(wouldDefeatHeld({ attributes: {} }, [roll(50)])).toBe(false);
    expect(wouldDefeatHeld(actor(5), [])).toBe(false);
    expect(wouldDefeatHeld(actor(5), undefined)).toBe(false);
  });
  it("agrees with wouldDefeatTarget for one roll and is the same function from both modules", () => {
    expect(wouldDefeatHeld(actor(8), [roll(8)])).toBe(wouldDefeatTarget(actor(8), roll(8)));
    expect(wouldDefeatHeldFlurry).toBe(wouldDefeatHeld);
  });
});

describe("hasTriangleShot (#1754)", () => {
  // actor.items is an EmbeddedCollection (a Map subclass of items; `contents` is an Array); the pack feat has slug null.
  class LiveItems extends Map { get contents() { return [...this.values()]; } }
  it("reads an Array, a collection of items, and a null slug by name", () => {
    expect(hasTriangleShot({ items: [{ slug: "triangle-shot", type: "feat" }] })).toBe(true);
    expect(hasTriangleShot({ items: new LiveItems([["a", { slug: "triangle-shot", type: "feat" }]]) })).toBe(true);
    expect(hasTriangleShot({ items: [{ slug: null, name: "Triangle Shot", type: "feat" }] })).toBe(true);
  });
  it("is false for another feat, a non-feat item or nothing", () => {
    expect(hasTriangleShot({ items: [{ slug: "stunning-blows", type: "feat" }] })).toBe(false);
    expect(hasTriangleShot({ items: [{ slug: "triangle-shot", type: "effect" }] })).toBe(false);
    expect(hasTriangleShot({})).toBe(false);
    expect(hasTriangleShot(null)).toBe(false);
  });
});

describe("isStanding / applyBleedWith (#1754)", () => {
  const t = (over = {}, hp = 10) => ({ isDefeated: false, token: { id: "t" }, actor: { system: { attributes: { hp: { value: hp } } }, applyDamage: vi.fn(async () => {}) }, ...over });
  class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { return this; } }
  it("isStanding: alive with hit points, false defeated / at 0 / missing", () => {
    expect(isStanding(t())).toBe(true);
    expect(isStanding(t({ isDefeated: true }))).toBe(false);
    expect(isStanding(t({}, 0))).toBe(false);
    expect(isStanding(null)).toBe(false);
    expect(isStanding({ actor: {} })).toBe(true); // unreadable hit points do not block (the system decides)
  });
  it("applyBleedWith rolls the persistent bleed and applies it as a plain success", async () => {
    const target = t();
    expect(await applyBleedWith(target, DamageRoll)).toBe(true);
    const arg = target.actor.applyDamage.mock.calls[0][0];
    expect(arg.damage.formula).toBe(BLEED_DAMAGE_FORMULA);
    expect(arg.outcome).toBe("success");
    expect(arg.token).toBe(target.token);
  });
  it("applyBleedWith does nothing for a defeated target", async () => {
    const target = t({ isDefeated: true });
    expect(await applyBleedWith(target, DamageRoll)).toBe(false);
    expect(target.actor.applyDamage).not.toHaveBeenCalled();
  });
});
