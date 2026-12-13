// #1754: the AI Monk's Triangle Shot executor (scripts/combat-three-ranged-strikes.mjs), driven through
// injected collaborators (the module never imports dungeon-combat.mjs, #2388).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeThreeRangedStrikes } from "../scripts/combat-three-ranged-strikes.mjs";

const DESCRIPTOR = { shape: "threeRangedStrikes", params: { count: 3, penalty: -2, bleed: "3d6" }, requirements: { weapon: null, stance: "monastic-archer-stance" }, cost: 2 };

class DamageRoll {
  constructor(formula, data, options) { this.formula = formula; this.options = options; this.total = 0; }
  async evaluate() { return this; }
}
// A held damage roll as pf2e hands it over: instances with a type and total (componentTotal for precision/splash).
const heldRoll = (total) => ({ total, instances: [{ type: "piercing", total, componentTotal: () => 0 }], options: {} });

// The stance effect in both shapes: the pack item has system.slug null (the live slug is derived from the name).
const STANCE_BY_NAME = { slug: null, name: "Stance: Monastic Archer Stance" };
const STANCE_BY_SLUG = { slug: "stance-monastic-archer-stance", name: "Stance: Monastic Archer Stance" };

function setup({ outcomes = ["success", "success", "success"], stance = STANCE_BY_NAME, bow = { slug: "shortbow" }, los = true, hp = 40, resistances = [], mapIncrement = 1, damage = 6 } = {}) {
  const combatant = { id: "monk", isDefeated: false, token: { id: "t1" }, actor: { itemTypes: { effect: stance ? [stance] : [] }, items: [{ slug: "stunning-blows", type: "feat" }] } };
  const target = { id: "foe", isDefeated: false, name: "Ogre", token: { id: "t2" }, actor: { attributes: { hp: { value: hp, temp: 0 }, resistances, immunities: [] }, system: { attributes: { hp: { value: hp, temp: 0 } } } } };
  const combat = { id: "k1", scene: { grid: { size: 100, distance: 5 } } };
  const item = { name: "Triangle Shot", slug: "triangle-shot" };
  const order = [];
  let n = 0;
  const deps = {
    hasLineOfSight: vi.fn(() => los),
    chebyshevSquares: vi.fn(() => 4),
    bowStrikeActionFor: vi.fn(() => (bow ? { ...bow, item: { slug: bow.slug } } : null)),
    spendTargetedFeatUse: vi.fn(async () => { order.push("spend"); }),
    getAgentTurnState: vi.fn(() => ({ mapIncrement })),
    rollAndApplyStrikeAtVariant: vi.fn(async (_c, _m, _t, _slug, _variant, extras) => {
      const outcome = outcomes[n++] ?? null;
      if (outcome === "success" || outcome === "criticalSuccess") await extras.onDamage(heldRoll(damage), outcome);
      return outcome;
    }),
    resolveShieldBlockForHit: vi.fn(async () => false),
    resolveAllyProtection: vi.fn(async () => null),
    applyDamageWithProtection: vi.fn(async (actor, args) => { order.push("damage"); actor.system.attributes.hp.value -= Number(/\d+/.exec(args.damage.formula)?.[0] ?? 0); }),
    applyDefeatIfReducedToZero: vi.fn(async () => {}),
    strikeResultText: vi.fn((o) => o.join(", ")),
    strikeTone: vi.fn(() => "success"),
    applyBleed: vi.fn(async () => { order.push("bleed"); return true; }),
    resolveStunning: vi.fn(async () => { order.push("stun"); return { fired: true, text: "stunned" }; }),
  };
  return { combat, combatant, target, item, deps, order };
}
const run = (s) => executeThreeRangedStrikes({ combat: s.combat, combatant: s.combatant, item: s.item, descriptor: DESCRIPTOR, target: s.target }, s.deps);

beforeEach(() => {
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
  globalThis.game = { userId: "u1" };
});
afterEach(() => { delete globalThis.CONFIG; delete globalThis.game; });

describe("executeThreeRangedStrikes", () => {
  it.each([["a null slug (name)", STANCE_BY_NAME], ["the derived slug", STANCE_BY_SLUG]])("rolls three Strikes at ONE mapIncrement with the triangle-shot option (stance by %s)", async (_n, stance) => {
    const s = setup({ stance, mapIncrement: 1 });
    await run(s);
    const calls = s.deps.rollAndApplyStrikeAtVariant.mock.calls;
    expect(calls).toHaveLength(3);
    for (const c of calls) {
      expect(c[3]).toBe("shortbow");
      expect(c[4]).toBe(1);
      expect(c[5].rollOptions).toEqual(["triangle-shot"]);
    }
  });

  it("combines the damage once, adds the bleed on three hits, calls Stunning Blows once and counts two attacks", async () => {
    const s = setup();
    const r = await run(s);
    expect(s.deps.applyDamageWithProtection).toHaveBeenCalledTimes(1);
    const dmg = s.deps.applyDamageWithProtection.mock.calls[0][1].damage;
    expect(dmg.formula).toBe("{18[piercing]}");
    expect(s.deps.applyBleed).toHaveBeenCalledTimes(1);
    expect(s.order).toEqual(["spend", "damage", "bleed", "stun"]);
    expect(s.deps.resolveStunning).toHaveBeenCalledTimes(1);
    const args = s.deps.resolveStunning.mock.calls[0][0];
    expect(args.outcomes).toEqual(["success", "success", "success"]);
    expect(args.appliedDamage).toBe(18);
    expect(args.agentControlled).toBe(true);
    expect(r).toMatchObject({ performed: true, attacks: 2, strikeOutcomes: ["success", "success", "success"], tone: "success" });
    expect(r.text).toContain("stunned");
    expect(r.text).toContain("3d6 persistent bleed");
  });

  it("two hits and a miss: combined damage of two, no bleed", async () => {
    const s = setup({ outcomes: ["success", "failure", "criticalSuccess"] });
    const r = await run(s);
    expect(s.deps.applyDamageWithProtection.mock.calls[0][1].damage.formula).toBe("{12[piercing]}");
    expect(s.deps.applyBleed).not.toHaveBeenCalled();
    expect(r.attacks).toBe(2);
  });

  it("a critical hit does not change the bleed call (the bleed is one plain roll)", async () => {
    const s = setup({ outcomes: ["criticalSuccess", "criticalSuccess", "criticalSuccess"] });
    await run(s);
    expect(s.deps.applyBleed).toHaveBeenCalledTimes(1);
    expect(s.deps.applyDamageWithProtection.mock.calls[0][1].outcome).toBe("criticalSuccess");
  });

  it("three misses: no damage, no bleed, no save, still two attacks", async () => {
    const s = setup({ outcomes: ["failure", "criticalFailure", "failure"] });
    const r = await run(s);
    expect(s.deps.applyDamageWithProtection).not.toHaveBeenCalled();
    expect(s.deps.applyBleed).not.toHaveBeenCalled();
    expect(s.deps.resolveStunning).not.toHaveBeenCalled();
    expect(r.attacks).toBe(2);
  });

  it("stops early when the held damage would defeat the target, with no bleed", async () => {
    const s = setup({ hp: 10, damage: 6 });
    const r = await run(s);
    expect(s.deps.rollAndApplyStrikeAtVariant).toHaveBeenCalledTimes(2); // 6, then 12 >= 10
    expect(s.deps.applyBleed).not.toHaveBeenCalled();
    expect(r.attacks).toBe(2);
  });

  it("does not stop early against a resistant target", async () => {
    const s = setup({ hp: 10, damage: 6, resistances: [{ type: "piercing", value: 2 }] });
    await run(s);
    expect(s.deps.rollAndApplyStrikeAtVariant).toHaveBeenCalledTimes(3);
  });

  it("no bleed when the target is defeated by the combined damage", async () => {
    const s = setup();
    s.deps.applyDefeatIfReducedToZero.mockImplementation(async (t) => { t.isDefeated = true; });
    await run(s);
    expect(s.deps.applyBleed).not.toHaveBeenCalled();
  });

  it("a bleed failure is reported to the GM and the rest still resolves", async () => {
    const s = setup();
    s.deps.applyBleed.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await run(s);
    expect(r.gmNote).toContain("bleed");
    expect(s.deps.resolveStunning).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no stance", { stance: null }],
    ["a stance effect with other slugs", { stance: { slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade" } }],
    ["no bow in range", { bow: null }],
    ["no line of sight", { los: false }],
  ])("spends nothing and rolls nothing with %s", async (_n, over) => {
    const s = setup(over);
    const r = await run(s);
    expect(r).toEqual({ performed: false });
    expect(s.deps.spendTargetedFeatUse).not.toHaveBeenCalled();
    expect(s.deps.rollAndApplyStrikeAtVariant).not.toHaveBeenCalled();
  });

  it("a thrown combined-damage error is reported and Stunning Blows is skipped", async () => {
    const s = setup();
    s.deps.applyDamageWithProtection.mockRejectedValue(new Error("nope"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await run(s);
    expect(r.gmNote).toContain("combined damage could not be applied");
    expect(s.deps.resolveStunning).not.toHaveBeenCalled();
    expect(s.deps.applyBleed).not.toHaveBeenCalled();
  });
});
