// #2169: end to end from the vocabulary to the applied damage with LIVE-SHAPED data: the configs as read live (range `{ increment, max,
// label }`, damageTypes `[{ value, label, icon, selected }]`), the target's resistances as an Array of class instances with `type`
// (the live IWR shape, `damageTypeStanding` in #2494), and a multi-instance DamageRoll (read live 2026-12-20: `new DamageRoll("(4)[fire],(5)[cold]")`
// parses to an InstancePool with a typed instance each, formula "4 fire + 5 cold"). UNVERIFIED LIVE: evaluating that roll, the damage seam's
// per-instance resistance on it, and the attack/damage of a combined blast (no real two-element blast has run).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";
import { blastItem } from "./helpers/elemental-blast-fixture.mjs";
import { blastVocabulary } from "../scripts/two-element-blast.mjs";
import { twoElementActor, fireLive, waterLive } from "./helpers/two-element-fixture.mjs";

class Resistance { constructor(type, value) { this.type = type; this.value = value; this.exceptions = []; this.definition = null; this.source = null; this.doubleVs = []; } }
class Weakness { constructor(type, value) { this.type = type; this.value = value; this.exceptions = []; } }
class Targets extends Set { first() { return [...this].at(0) ?? null; } }
const tokenObject = (id) => ({ id, setTarget: vi.fn(function (state, opts = {}) { const t = game.user.targets; if (opts.releaseOthers) t.clear(); state ? t.add(this) : t.delete(this); }) });
class DamageRoll {
  constructor(formula) { this.formula = formula; this.instances = [...String(formula).matchAll(/\((\d+)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: Number(m[1]) })); }
  async evaluate() { this.total = this.instances.reduce((s, i) => s + i.total, 0); return this; }
}
/** The system's applyDamage in miniature: each instance takes its own resistance (a Resistance class instance, by `type`) and weakness. */
const applyPerInstance = (actor) => async ({ damage }) => {
  const dealt = damage.instances.map((i) => {
    const res = actor.attributes.resistances.find((r) => r.type === i.type)?.value ?? 0;
    const weak = actor.attributes.weaknesses.find((w) => w.type === i.type)?.value ?? 0;
    return { type: i.type, total: Math.max(0, i.total - res) + (i.total > 0 ? weak : 0) };
  });
  actor.dealt = dealt;
};

function setup({ total = 10, outcome = "success", resistances = [new Resistance("fire", 3)], weaknesses = [] } = {}) {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
  game.user.targets = new Targets([tokenObject("prior")]);
  game.pf2e = { ElementalBlast: class {
    constructor(actor) { this.actor = actor; this.item = blastItem(); this.configs = [fireLive(), waterLive()]; }
    async attack() { game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { degreeOfSuccess: 2 }; }
    async damage() { return { total, instances: [{ type: "cold" }] }; }
  } };
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(makeWeapon({ id: "w", slug: "fist" }))] });
  attacker.initiative = 17;
  const base = twoElementActor({ live: true });
  Object.assign(attacker.actor, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level: 6, getActiveTokens: () => [{}], getFlag: () => undefined, setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}) });
  Object.assign(attacker.actor.itemTypes, { feat: base.itemTypes.feat, action: base.itemTypes.action, effect: base.itemTypes.effect });
  const foeC = makeCombatant({ id: "opp", gx: 4, gy: 0, disposition: 1 });
  Object.assign(foeC.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  foeC.actor.attributes = { immunities: [], weaknesses, resistances, hp: { value: 40, max: 40 } };
  foeC.token.object = tokenObject("foe-tok");
  foeC.actor.applyDamage = vi.fn(applyPerInstance(foeC.actor));
  const picks = [
    { type: "feat", slug: "two-element-infusion", targetId: null, rationale: "r" },
    { type: "feat", slug: "two-element-blast-fire-water-fire-cold-ranged-1-h0", targetId: "opp", rationale: "r" },
    { type: "feat", slug: "two-element-blast-fire-water-fire-cold-ranged-1-h1", targetId: "opp", rationale: "r" },
  ];
  const combat = makeCombat(attacker, [foeC], { picks });
  combat.turns = [attacker, foeC];
  for (const c of [attacker, foeC]) c.parent = combat;
  attacker.actor.combat = combat;
  return { combat, foeC };
}
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => { vi.restoreAllMocks(); delete globalThis.CONFIG; });

describe("a two-element kineticist against a target resistant to fire only", () => {
  const run = async (s, id) => {
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:tei1", "r");
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", id, "r");
  };
  it("the pair blast is offered with the higher part to the element the target is not resistant to first, and applies two instances: fire reduced, cold not", async () => {
    const s = setup({ total: 10 });
    const offered = (await getPendingAgentTurn(s.combat)).candidates; // before the infusion only the free action leads to pair blasts
    expect(offered.some((c) => c.id === "feat:tei1")).toBe(true);
    await run(s, "feat:eb1:opp:two-element-blast-fire-water-fire-cold-ranged-1-h1");
    const dealt = s.foeC.actor.dealt;
    expect(dealt).toEqual([{ type: "fire", total: 2 }, { type: "cold", total: 5 }]); // 5 fire - 3 resistance, 5 cold untouched
    expect(turnState(s.combat)).toMatchObject({ actionsRemaining: 2, pendingInfusion: null });
  });
  it("the vocabulary orders the odd-total choice by the target's standing (Resistance class instances): cold's part higher first when fire is resisted", () => {
    const actor = twoElementActor({ live: true });
    const foe = { id: "opp", hasLineOfSight: true, distanceSquares: 4, distanceFeet: 20, actor: { attributes: { weaknesses: [], resistances: [new Resistance("fire", 3)], immunities: [] } } };
    const v = blastVocabulary(actor, [foe], { actionsRemaining: 1, pendingInfusion: { slug: "two-element-infusion", setAtAction: 1 } }, 5, { makeBlast: () => ({ item: blastItem(), configs: [fireLive(), waterLive()] }) });
    expect(v.twoElementBlastEntries.map((e) => e.oddHigher)).toEqual([1, 0]);
  });
  it("an odd total: the chosen element's part is the higher; the resisted part drops below it", async () => {
    const s = setup({ total: 9 });
    await run(s, "feat:eb1:opp:two-element-blast-fire-water-fire-cold-ranged-1-h1");
    expect(s.foeC.actor.dealt).toEqual([{ type: "fire", total: 1 }, { type: "cold", total: 5 }]); // 4 fire - 3, 5 cold
  });
  it("a critical hit: each part doubles after the split, then resistance applies per instance", async () => {
    const s = setup({ total: 9, outcome: "criticalSuccess" });
    await run(s, "feat:eb1:opp:two-element-blast-fire-water-fire-cold-ranged-1-h1");
    expect(s.foeC.actor.dealt).toEqual([{ type: "fire", total: 5 }, { type: "cold", total: 10 }]); // 8 fire - 3, 10 cold
  });
  it("a weakness to cold adds to the cold instance only", async () => {
    const s = setup({ total: 10, resistances: [], weaknesses: [new Weakness("cold", 4)] });
    await run(s, "feat:eb1:opp:two-element-blast-fire-water-fire-cold-ranged-1-h1");
    expect(s.foeC.actor.dealt).toEqual([{ type: "fire", total: 5 }, { type: "cold", total: 9 }]);
  });
  it("a one-point blast deals one instance (the zero part is dropped)", async () => {
    const s = setup({ total: 1, resistances: [] });
    await run(s, "feat:eb1:opp:two-element-blast-fire-water-fire-cold-ranged-1-h0");
    expect(s.foeC.actor.dealt).toEqual([{ type: "fire", total: 1 }]);
  });
});
