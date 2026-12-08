import { describe, it, expect } from "vitest";
import {
  FLURRY_SLUG, isFlurryMessage, validateFlurryTarget, pickUnarmedStrike, flurryVariants,
  flourishAlreadyUsed, combineHits, applyResistancesOnce, isUnarmedMeleeStrike, damageFormulaFor,
  damageInstancesOf, wouldDefeatTarget, buildCombinedDamageRoll,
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

describe("validateFlurryTarget", () => {
  const combat = { combatants: { find: (fn) => [{ id: "c2", tokenId: "t2", isDefeated: false }, { id: "c3", tokenId: "t3", isDefeated: true }].find(fn) } };
  const tok = (id) => ({ id, document: { id } });
  const run = (targets, over = {}) => validateFlurryTarget({ targets, actorTokenId: "t1", combat, hostile: true, ...over });
  it("accepts one hostile live combatant", () => {
    const r = run(new Set([tok("t2")]));
    expect(r.ok).toBe(true);
    expect(r.token.id).toBe("t2");
  });
  it.each([
    ["none", new Set(), {}],
    ["multiple", new Set([tok("t2"), tok("t3")]), {}],
    ["self", new Set([tok("t1")]), {}],
    ["notHostile", new Set([tok("t2")]), { hostile: false }],
    ["notInCombat", new Set([tok("t9")]), {}],
    ["defeated", new Set([tok("t3")]), {}],
  ])("rejects %s", (reason, targets, over) => {
    expect(run(targets, over)).toEqual({ ok: false, reason });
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
