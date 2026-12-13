import { describe, it, expect } from "vitest";
import {
  FLURRY_SLUG, isFlurryMessage, eligibleFlurryTargets, defaultFlurryPicks, groupHitsByTarget, pickUnarmedStrike, flurryVariants,
  flourishAlreadyUsed, combineHits, applyResistancesOnce, isUnarmedMeleeStrike, damageFormulaFor,
  damageInstancesOf, wouldDefeatTarget, buildCombinedDamageRoll, keepPrecisionOnce, choosePrecisionHit,
} from "../scripts/flurry-of-blows-logic.mjs";

describe("isFlurryMessage", () => {
  const feat = (slug, type = "feat") => ({ flags: { pf2e: { origin: { type, rollOptions: [`origin:item:slug:${slug}`] } } } });
  it("is true for the feat card (feat or action origin)", () => {
    expect(FLURRY_SLUG).toBe("flurry-of-blows");
    expect(isFlurryMessage(feat("flurry-of-blows"))).toBe(true);
    expect(isFlurryMessage(feat("flurry-of-blows", "action"))).toBe(true);
  });
  it("is false for a strike roll, another feat, or nothing", () => {
    expect(isFlurryMessage({ flags: { pf2e: { context: { type: "attack-roll" }, origin: { type: "feat", rollOptions: ["origin:item:slug:flurry-of-blows"] } } } })).toBe(false);
    expect(isFlurryMessage(feat("defensive-advance"))).toBe(false);
    expect(isFlurryMessage({})).toBe(false);
    expect(isFlurryMessage(null)).toBe(false);
  });
});

// #1720: shapes. Plain: a Set of { id, document: { id } } and an object with find/get.
// Live: game.user.targets is a UserTargets (a Set subclass) of Token objects whose
// id is a getter on the TokenDocument; combat.combatants is an EmbeddedCollection
// (a Map subclass of Combatant documents with find/get/contents).
class LiveToken { constructor(id) { this.document = { id }; } get id() { return this.document.id; } }
class LiveUserTargets extends Set {}
class LiveCollection extends Map {
  find(fn) { for (const v of this.values()) if (fn(v)) return v; return undefined; }
  get contents() { return [...this.values()]; }
}
const COMBATANTS = [
  { id: "c2", tokenId: "t2", isDefeated: false }, { id: "c3", tokenId: "t3", isDefeated: true },
  { id: "c4", tokenId: "t4", isDefeated: false }, { id: "c5", tokenId: "t5", isDefeated: false },
  { id: "c6", tokenId: "t6", isDefeated: false },
];
const plainCombat = { combatants: { find: (fn) => COMBATANTS.find(fn), get: (id) => COMBATANTS.find((c) => c.id === id) } };
const liveCombat = { combatants: new LiveCollection(COMBATANTS.map((c) => [c.id, c])) };
const plainTok = (id) => ({ id, document: { id } });
const SHAPES = [
  ["plain Set", (ids) => new Set(ids.map(plainTok)), plainCombat],
  ["live UserTargets of Tokens", (ids) => new LiveUserTargets(ids.map((i) => new LiveToken(i))), liveCombat],
];

describe.each(SHAPES)("eligibleFlurryTargets (%s)", (_n, mk, combat) => {
  const run = (ids, over = {}) => eligibleFlurryTargets({
    targets: mk(ids), actorTokenId: "t1", combat, isHostile: () => true, ...over,
  });
  it("one eligible target gives its token and combatant", () => {
    const r = run(["t2"]);
    expect(r).toHaveLength(1);
    expect(r[0].token.id).toBe("t2");
    expect(r[0].combatant.id).toBe("c2");
  });
  it("keeps set order for three eligible targets", () => {
    expect(run(["t5", "t2", "t4"]).map((e) => e.combatant.id)).toEqual(["c5", "c2", "c4"]);
  });
  it.each([
    ["the Monk's own token", ["t1"], {}],
    ["a token with no combatant", ["t9"], {}],
    ["a defeated enemy", ["t3"], {}],
    ["a non-hostile", ["t2"], { isHostile: () => false }],
    ["nothing targeted", [], {}],
  ])("drops %s", (_m, ids, over) => {
    expect(run(ids, over)).toEqual([]);
  });
  it("ignores an ally next to two enemies", () => {
    const r = run(["t2", "t4", "t5"], { isHostile: (c) => c.id !== "c5" });
    expect(r.map((e) => e.combatant.id)).toEqual(["c2", "c4"]);
  });
  it("accepts an Array too", () => {
    expect(eligibleFlurryTargets({ targets: [...mk(["t2", "t4"])], actorTokenId: "t1", combat, isHostile: () => true })).toHaveLength(2);
  });
});

describe("defaultFlurryPicks", () => {
  const e = (id) => ({ id });
  const dist = { a: 4, b: 1, c: 2 };
  const distanceOf = (x) => dist[x.id];
  it("picks the two nearest, nearest first", () => {
    expect(defaultFlurryPicks([e("a"), e("b"), e("c")], distanceOf)).toEqual({ first: e("b"), second: e("c") });
  });
  it("uses the one entry for both Strikes", () => {
    expect(defaultFlurryPicks([e("a")], distanceOf)).toEqual({ first: e("a"), second: e("a") });
  });
  it("keeps set order on equal distance", () => {
    const r = defaultFlurryPicks([e("x"), e("y"), e("z")], () => 3);
    expect(r.first.id).toBe("x");
    expect(r.second.id).toBe("y");
  });
});

describe("groupHitsByTarget", () => {
  const h = (n) => ({ roll: n, outcome: "success" });
  it("groups two hits at one creature", () => {
    expect(groupHitsByTarget([{ combatantId: "A", hit: h(1) }, { combatantId: "A", hit: h(2) }]))
      .toEqual([{ combatantId: "A", hits: [h(1), h(2)] }]);
  });
  it("keeps two creatures apart, first Strike's first", () => {
    expect(groupHitsByTarget([{ combatantId: "A", hit: h(1) }, { combatantId: "B", hit: h(2) }]))
      .toEqual([{ combatantId: "A", hits: [h(1)] }, { combatantId: "B", hits: [h(2)] }]);
  });
  it("drops misses", () => {
    expect(groupHitsByTarget([{ combatantId: "A", hit: null }, { combatantId: "B", hit: h(2) }]))
      .toEqual([{ combatantId: "B", hits: [h(2)] }]);
    expect(groupHitsByTarget([{ combatantId: "A", hit: h(1) }, { combatantId: "A", hit: null }]))
      .toEqual([{ combatantId: "A", hits: [h(1)] }]);
    expect(groupHitsByTarget([{ combatantId: "A", hit: null }, { combatantId: "B", hit: null }])).toEqual([]);
  });
});

describe("pickUnarmedStrike", () => {
  const strike = (name, mod, cat = "unarmed", over = {}) => ({ type: "strike", label: name, totalModifier: mod, ready: true, item: { system: { category: cat }, isMelee: true }, ...over });
  const opts = { reachOf: () => 1, isUnarmedMelee: isUnarmedMeleeStrike };
  it("picks the highest-modifier ready unarmed melee Strike in reach", () => {
    const a = strike("fist", 5), b = strike("kick", 7);
    expect(pickUnarmedStrike([a, b], 1, opts)).toBe(b);
  });
  it("ignores armed, unready, and out-of-reach Strikes", () => {
    expect(pickUnarmedStrike([strike("sword", 9, "martial")], 1, opts)).toBeNull();
    expect(pickUnarmedStrike([strike("fist", 5, "unarmed", { ready: false })], 1, opts)).toBeNull();
    expect(pickUnarmedStrike([strike("fist", 5)], 3, opts)).toBeNull();
    expect(pickUnarmedStrike(undefined, 1, opts)).toBeNull();
  });
});

describe("isUnarmedMeleeStrike", () => {
  it("needs an unarmed-category melee weapon", () => {
    expect(isUnarmedMeleeStrike({ item: { system: { category: "unarmed" }, isMelee: true } })).toBe(true);
    expect(isUnarmedMeleeStrike({ item: { system: { category: "unarmed" }, isMelee: false } })).toBe(false);
    expect(isUnarmedMeleeStrike({ item: { system: { category: "simple" }, isMelee: true } })).toBe(false);
  });
});

describe("flurryVariants", () => {
  const atk = (n) => Array.from({ length: n }, (_, i) => ({ msgId: `a${i}`, isMapRelevant: true, type: "attack" }));
  it("is [0,1] fresh, [1,2] after one attack, [2,3] after two", () => {
    expect(flurryVariants([])).toEqual([0, 1]);
    expect(flurryVariants(atk(1))).toEqual([1, 2]);
    expect(flurryVariants(atk(2))).toEqual([2, 3]);
  });
});

describe("flourishAlreadyUsed", () => {
  const log = [{ msgId: "f1" }, { msgId: "cur" }, { msgId: "x" }];
  it("is true when another flourish entry is in the log", () => {
    expect(flourishAlreadyUsed(log, { excludeMsgId: "cur", isFlourish: (id) => id === "f1" })).toBe(true);
  });
  it("ignores the current card and non-flourish entries", () => {
    expect(flourishAlreadyUsed(log, { excludeMsgId: "cur", isFlourish: (id) => id === "cur" })).toBe(false);
    expect(flourishAlreadyUsed([], { isFlourish: () => true })).toBe(false);
  });
});

describe("combineHits / applyResistancesOnce", () => {
  const hit = [{ type: "slashing", total: 6 }];
  it("sums same-type instances across two hits", () => {
    expect(combineHits([hit, hit])).toEqual([{ type: "slashing", total: 12, precision: 0, splash: 0, persistent: false }]);
  });
  it("keeps different types and persistent damage separate", () => {
    const out = combineHits([[{ type: "slashing", total: 6 }, { type: "fire", total: 2 }], [{ type: "slashing", total: 4 }, { type: "fire", total: 3, persistent: true }]]);
    expect(out).toHaveLength(3);
    expect(out.find((i) => i.type === "slashing").total).toBe(10);
  });
  it("applies resistance 5 to physical once: two 6s is 12 - 5 = 7, not 2", () => {
    const combined = combineHits([hit, hit]);
    expect(applyResistancesOnce(combined, { resistances: [{ type: "physical", value: 5 }], weaknesses: [] })).toBe(7);
  });
  it("applies a type-specific weakness once on the total", () => {
    const combined = combineHits([[{ type: "fire", total: 3 }], [{ type: "fire", total: 3 }]]);
    expect(applyResistancesOnce(combined, { resistances: [], weaknesses: [{ type: "fire", value: 5 }] })).toBe(11);
  });
  it("never goes below zero", () => {
    expect(applyResistancesOnce(combineHits([hit]), { resistances: [{ type: "slashing", value: 99 }], weaknesses: [] })).toBe(0);
  });
});

describe("damageInstancesOf / wouldDefeatTarget / buildCombinedDamageRoll", () => {
  const inst = (type, total, extra = {}) => ({ type, total, componentTotal: (k) => extra[k] ?? 0, ...extra });
  const rollOf = (...instances) => ({ instances, total: instances.reduce((s, i) => s + i.total, 0), options: { bypass: "B" } });
  class FakeDamageRoll {
    constructor(formula, data, options) { this.formula = formula; this.options = options; }
    async evaluate() { return this; }
  }

  it("reads type, total, precision, splash and persistence; crit-immune uses critImmuneTotal", () => {
    const r = rollOf(inst("slashing", 12, { precision: 3, critImmuneTotal: 6 }));
    expect(damageInstancesOf(r)).toEqual([{ type: "slashing", total: 12, precision: 3, splash: 0, persistent: false }]);
    expect(damageInstancesOf(r, { critImmune: true })[0].total).toBe(6);
  });

  it("wouldDefeatTarget only for a plain target the first hit surely kills", () => {
    const hp = { value: 5, temp: 2 };
    expect(wouldDefeatTarget({ attributes: { hp, resistances: [], immunities: [] } }, { total: 7 })).toBe(true);
    expect(wouldDefeatTarget({ attributes: { hp, resistances: [], immunities: [] } }, { total: 6 })).toBe(false);
    expect(wouldDefeatTarget({ attributes: { hp, resistances: [{ type: "physical", value: 5 }], immunities: [] } }, { total: 99 })).toBe(false);
    expect(wouldDefeatTarget({ attributes: { hp, resistances: [], immunities: [{ type: "fire" }] } }, { total: 99 })).toBe(false);
    expect(wouldDefeatTarget({}, { total: 99 })).toBe(false);
  });

  it("builds ONE roll with one instance per type for two hits, carrying bypass", async () => {
    const hits = [{ roll: rollOf(inst("slashing", 6)), outcome: "success" }, { roll: rollOf(inst("slashing", 6)), outcome: "success" }];
    const roll = await buildCombinedDamageRoll(hits, { DamageRoll: FakeDamageRoll, targetActor: {}, userId: "u1" });
    expect(roll.formula).toBe("{12[slashing]}");
    expect(roll.options).toMatchObject({ rollerId: "u1", bypass: "B", degreeOfSuccess: 2 });
  });

  it("returns a single hit's own roll untouched", async () => {
    const r = rollOf(inst("slashing", 6));
    expect(await buildCombinedDamageRoll([{ roll: r, outcome: "success" }], { DamageRoll: FakeDamageRoll })).toBe(r);
  });
});

describe("damageFormulaFor", () => {
  it("builds one pool term per type with precision/splash inside the one instance", () => {
    const f = damageFormulaFor(combineHits([[{ type: "slashing", total: 8, precision: 3 }], [{ type: "slashing", total: 6 }]]));
    expect(f).toBe("{(11 + 3[precision])[slashing]}");
  });
  it("plain terms and persistent", () => {
    expect(damageFormulaFor([{ type: "bludgeoning", total: 12, precision: 0, splash: 0, persistent: false }])).toBe("{12[bludgeoning]}");
    expect(damageFormulaFor([{ type: "fire", total: 3, precision: 0, splash: 0, persistent: true }])).toBe("{3[persistent,fire]}");
  });
});

// #2276 (Paired Shots): "You add any precision damage, only once, to the attack of your choice."
describe("keepPrecisionOnce / choosePrecisionHit / buildCombinedDamageRoll with a precision hit", () => {
  const hitA = () => [{ type: "piercing", total: 11, precision: 3, splash: 0, persistent: false }, { type: "fire", total: 4, precision: 0, splash: 0, persistent: false }];
  const hitB = () => [{ type: "piercing", total: 9, precision: 3, splash: 0, persistent: false }];

  it("keeps the chosen hit untouched and strips the other hit's precision from its total", () => {
    const [a, b] = keepPrecisionOnce([hitA(), hitB()], 0);
    expect(a).toEqual(hitA());
    expect(b).toEqual([{ type: "piercing", total: 6, precision: 0, splash: 0, persistent: false }]);
    const [a2, b2] = keepPrecisionOnce([hitA(), hitB()], 1);
    expect(a2).toEqual([{ type: "piercing", total: 8, precision: 0, splash: 0, persistent: false }, { type: "fire", total: 4, precision: 0, splash: 0, persistent: false }]);
    expect(b2).toEqual(hitB());
  });
  it("does not mutate its input, and the combined precision is one weapon's, not two", () => {
    const input = [hitA(), hitB()];
    const snapshot = structuredClone(input);
    const out = keepPrecisionOnce(input, 1);
    expect(input).toEqual(snapshot);
    const combined = combineHits(out);
    expect(combined.find((i) => i.type === "piercing")).toMatchObject({ total: 17, precision: 3 }); // 8 + 9, precision 3 once
    expect(combineHits(input).find((i) => i.type === "piercing")).toMatchObject({ total: 20, precision: 6 }); // the unfixed sum counts it twice
  });
  it("never goes below zero and ignores persistent instances' (absent) precision", () => {
    expect(keepPrecisionOnce([[{ type: "fire", total: 2, precision: 5 }], [{ type: "fire", total: 3, precision: 0 }]], 1)[0][0].total).toBe(0);
    expect(keepPrecisionOnce([[{ type: "bleed", total: 4, precision: 0, persistent: true }], hitB()], 1)[0][0]).toMatchObject({ total: 4, persistent: true });
  });
  it("returns the hits unchanged for a single hit or a chosen index out of range", () => {
    expect(keepPrecisionOnce([hitA()], 0)).toEqual([hitA()]);
    expect(keepPrecisionOnce(null, 0)).toEqual([]);
  });

  it("chooses the critical hit when exactly one is critical, the first critical when both are, else the first Strike", () => {
    expect(choosePrecisionHit(["success", "criticalSuccess"])).toBe(1);
    expect(choosePrecisionHit(["criticalSuccess", "success"])).toBe(0);
    expect(choosePrecisionHit(["criticalSuccess", "criticalSuccess"])).toBe(0);
    expect(choosePrecisionHit(["success", "success"])).toBe(0);
    expect(choosePrecisionHit([])).toBe(0);
  });

  // live shape: pf2e 8.7.2 DamageInstance.componentTotal(flavor) throws unless evaluated and already includes a critical roll's
  // doubling; a plain instance has no componentTotal at all (precision then reads as 0).
  const live = (type, total, precision, { crit = false } = {}) => ({
    type, total, _evaluated: true, persistent: false,
    componentTotal(flavor) { if (!this._evaluated) throw new Error("not evaluated"); return flavor === "precision" ? precision * (crit ? 2 : 1) : 0; },
  });
  const plain = (type, total) => ({ type, total });
  const rollOf = (...instances) => ({ instances, total: instances.reduce((s, i) => s + i.total, 0), options: { bypass: "B" } });
  class FakeDamageRoll {
    constructor(formula, data, options) { this.formula = formula; this.options = options; }
    async evaluate() { return this; }
  }
  it("builds the combined roll with precision once, from live-shaped rolls (componentTotal a function)", async () => {
    const hits = [{ roll: rollOf(live("piercing", 11, 3)), outcome: "success" }, { roll: rollOf(live("piercing", 9, 3)), outcome: "success" }];
    const once = await buildCombinedDamageRoll(hits, { DamageRoll: FakeDamageRoll, targetActor: {}, userId: "u", precisionIndex: 0 });
    expect(once.formula).toBe("{(14 + 3[precision])[piercing]}"); // total 17 = 11 + (9 - 3), of which precision 3
    const twice = await buildCombinedDamageRoll(hits, { DamageRoll: FakeDamageRoll, targetActor: {}, userId: "u" });
    expect(twice.formula).toBe("{(14 + 6[precision])[piercing]}"); // unchanged behaviour without the option (Flurry)
  });
  it("a critical roll's precision is already doubled in its held instance and is not doubled again", async () => {
    const hits = [{ roll: rollOf(live("piercing", 20, 3, { crit: true })), outcome: "criticalSuccess" }, { roll: rollOf(live("piercing", 9, 3)), outcome: "success" }];
    const roll = await buildCombinedDamageRoll(hits, { DamageRoll: FakeDamageRoll, targetActor: {}, userId: "u", precisionIndex: 0 });
    expect(roll.formula).toBe("{(20 + 6[precision])[piercing]}"); // total 26 = 20 + (9 - 3), precision 6 (the critical hit's doubled 3) once
    expect(roll.options.degreeOfSuccess).toBe(2);
  });
  it("plain-shaped rolls (no componentTotal) carry no precision, so the option changes nothing", async () => {
    const hits = [{ roll: rollOf(plain("piercing", 11)), outcome: "success" }, { roll: rollOf(plain("piercing", 9)), outcome: "success" }];
    const roll = await buildCombinedDamageRoll(hits, { DamageRoll: FakeDamageRoll, targetActor: {}, userId: "u", precisionIndex: 1 });
    expect(roll.formula).toBe("{20[piercing]}");
  });
});
