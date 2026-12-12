import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, computeSpellstrikeVocabularyEntries, rechargeSpellstrikeFromConflux, executeSpellstrikeSupport } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";

// #1389: Recharge Spellstrike, conflux recharge, Rapid Recharge, Spell Swipe, Cascading Ray,
// Lunging and Distracting Spellstrike -- each against the real pf2e 8.7.2 item text.

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => installGlobals());

const asFoe = (c, d) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: d, distanceFeet: d * 5, token: c.token, actor: c.actor });
const stateOf = (c) => ({ ...c, getFlag: c.getFlag });

/** Finds the vocabulary entry for `baseSlug` and points the pending picks at it. */
function pick(base, baseSlug, foes, { lastSpellstrike = null, charged = true, actions = 3, filter = () => true } = {}) {
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, foes.map(([c, d]) => asFoe(c, d)), actions, {
    featureCtx: { spellstrikeCharged: charged, lastAction: null, lastSpellstrike },
    gridDistanceFt: 5,
    adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === baseSlug && filter(e));
  const ts = base.combat.getFlag(MODULE, "agentTurnState");
  ts.maneuverPicks = entry ? [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }] : [];
  const itemId = entry?.itemId;
  return { entry, id: entry ? `feat:${itemId}${entry.targetId ? `:${entry.targetId}` : ""}:${entry.slug}` : null };
}

describe("Recharge Spellstrike", () => {
  it("spends one action and sets the charge", async () => {
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spellDoc("ray-of-frost", { rank: 0 })], foes: [targetFixture({ id: "orc", gx: 1, gy: 0 })], picks: [], charged: false });
    const { entry, id } = pick(base, "recharge-spellstrike", [], { charged: false });
    expect(entry).toBeTruthy();
    expect(isSpellstrikeCharged(base.combat, "mag")).toBe(false);
    await applyAgentDecision(base.combat, "mag", id, "r");
    expect(isSpellstrikeCharged(base.combat, "mag")).toBe(true);
    expect(turnState(base.combat).actionsRemaining).toBe(2);
    expect(turnState(base.combat).mapIncrement).toBe(0);
  });

  it("does nothing when the Spellstrike is already charged (stale pick)", async () => {
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spellDoc("ray-of-frost", { rank: 0 })], foes: [targetFixture({ id: "orc", gx: 1, gy: 0 })], picks: [] });
    const result = await executeSpellstrikeSupport(base.combat, base.magus, { type: "feat", kind: "spellstrikeRecharge", slug: "recharge-spellstrike", itemId: "id-spellstrike", cost: 1 });
    expect(result.performed).toBe(false);
  });
});

describe("Rapid Recharge", () => {
  const withRapid = (value = 1) => {
    const rapid = real("rapid-recharge");
    rapid.system.frequency = { max: 1, per: "day", value };
    rapid.update = vi.fn(async () => {});
    rapid.toMessage = vi.fn(async () => {});
    return rapid;
  };

  it("recharges for free and spends its daily use", async () => {
    const rapid = withRapid();
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spellDoc("ray-of-frost", { rank: 0 })], foes: [targetFixture({ id: "orc", gx: 1, gy: 0 })], picks: [], charged: false, feats: [rapid] });
    const { entry, id } = pick(base, "spellstrike:rapid-recharge", [], { charged: false });
    expect(entry.cost).toBe(0);
    await applyAgentDecision(base.combat, "mag", id, "r");
    expect(isSpellstrikeCharged(base.combat, "mag")).toBe(true);
    expect(rapid.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(turnState(base.combat).actionsRemaining).toBe(3);
  });

  it("is refused with no daily use left", async () => {
    const rapid = withRapid(0);
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spellDoc("ray-of-frost", { rank: 0 })], foes: [targetFixture({ id: "orc", gx: 1, gy: 0 })], picks: [], charged: false, feats: [rapid] });
    const result = await executeSpellstrikeSupport(base.combat, base.magus, { type: "feat", kind: "spellstrikeRecharge", slug: "spellstrike:rapid-recharge", itemId: rapid.id, cost: 0 });
    expect(result.performed).toBe(false);
    expect(isSpellstrikeCharged(base.combat, "mag")).toBe(false);
  });
});

describe("conflux recharge at the cast seam", () => {
  const seam = async ({ spell, cost, charged = false, result = {} }) => {
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spell], foes: [targetFixture({ id: "orc", gx: 1, gy: 0 })], picks: [], charged });
    const candidate = { type: "castAttack", cost, spellId: spell.id, entryId: "e1" };
    await rechargeSpellstrikeFromConflux(base.combat, base.magus, candidate, result);
    return isSpellstrikeCharged(base.combat, "mag");
  };
  const confluxSpell = () => spellDoc("hasted-assault", { rank: 0, over: {} });

  it("a conflux spell of 1 or more actions recharges", async () => {
    expect(await seam({ spell: confluxSpell(), cost: 1, result: true })).toBe(true);
  });
  it("a reaction-cost conflux spell does not", async () => {
    expect(await seam({ spell: confluxSpell(), cost: 0, result: true })).toBe(false);
  });
  it("another class's focus spell and a plain cantrip do not", async () => {
    expect(await seam({ spell: spellDoc("fire-ray", { rank: 1 }), cost: 2, result: "success" })).toBe(false);
    expect(await seam({ spell: spellDoc("daze", { rank: 0 }), cost: 2, result: "success" })).toBe(false);
  });
  it("a cast that never happened does not", async () => {
    expect(await seam({ spell: confluxSpell(), cost: 1, result: null })).toBe(false);
  });
});

describe("Spell Swipe", () => {
  const swipe = (opts = {}) => {
    const strike = scriptedStrike("longsword", opts.outcomes ?? ["success", "failure"]);
    const a = targetFixture({ id: "a", gx: 1, gy: 0, saveOutcome: opts.saveOutcome });
    const b = targetFixture({ id: "b", gx: 1, gy: 1 });
    const spell = opts.spell ?? spellDoc("ray-of-frost", { rank: 0 });
    const base = magusSetup({ strikes: [strike], spells: [spell], foes: [a, b], picks: [], feats: [real("spell-swipe")], mapIncrement: opts.map ?? 0 });
    const p = pick(base, "spellstrike:spell-swipe", [[a, 1], [b, 1]], { filter: (e) => e.targetId === "a" });
    return { ...base, ...p, strike, spell, a, b };
  };

  it("makes two Strikes at the same MAP variant, increases MAP by two only after both", async () => {
    const { combat, id, strike, entry } = swipe({ map: 1 });
    expect(entry.secondTargetId).toBe("b");
    await applyAgentDecision(combat, "mag", id, "r");
    expect(strike.variants[1].roll).toHaveBeenCalledTimes(2);
    expect(strike.variants[2].roll).not.toHaveBeenCalled();
    expect(turnState(combat).mapIncrement).toBe(3);
    expect(turnState(combat).actionsRemaining).toBe(0);
  });

  it("casts once, spends the charge, and applies a single-target spell to the first foe hit", async () => {
    const { combat, id, magus, spell, a, b } = swipe({ outcomes: ["failure", "success"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(combat, "mag")).toBe(false);
    expect(spell.rollDamage).toHaveBeenCalledTimes(1);
    expect(b.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(a.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("records every foe the Strikes hit as damaged", async () => {
    const { combat, id } = swipe({ outcomes: ["success", "success"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(turnState(combat).lastAction.spellstrike.targetIds.sort()).toEqual(["a", "b"]);
  });

  it("is refused when the two foes are no longer adjacent", async () => {
    const { combat, entry, magus, b } = swipe();
    b.token.y = 3 * 100;
    const candidate = { type: "feat", kind: "spellstrike", slug: "spellstrike:spell-swipe", itemId: entry.itemId, cost: 3, targetId: "a", secondTargetId: "b", weaponSlug: "longsword", spellId: entry.spellId, entryId: "e1", spellRank: entry.spellRank };
    const { executeSpellstrike } = await import("../scripts/dungeon-combat.mjs");
    expect((await executeSpellstrike(combat, magus, candidate)).performed).toBe(false);
  });
});

describe("Lunging Spellstrike", () => {
  it("reaches 5 ft x the spell's rank with a staff: a foe two squares away at rank 1", async () => {
    const staff = scriptedStrike("staff", ["success"], { baseItem: "staff" });
    const orc = targetFixture({ id: "orc", gx: 2, gy: 0 });
    const spell = spellDoc("ray-of-frost", { rank: 1 });
    const staffFeat = real("lunging-spellstrike");
    const base = magusSetup({ strikes: [staff], spells: [spell], foes: [orc], picks: [], feats: [staffFeat] });
    base.magus.actor.items = [{ name: "Staff", system: { equipped: { carryType: "held", handsHeld: 2 } } }];
    const { entry, id } = pick(base, "spellstrike:lunging-spellstrike", [[orc, 2]]);
    expect(entry).toBeTruthy();
    await applyAgentDecision(base.combat, "mag", id, "r");
    expect(staff.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(turnState(base.combat).mapIncrement).toBe(2);
    expect(staff.traits).toEqual([]); // nothing was mutated to extend the reach
  });

  it("a foe beyond the extended reach is refused at execution", async () => {
    const staff = scriptedStrike("staff", ["success"], { baseItem: "staff" });
    const orc = targetFixture({ id: "orc", gx: 2, gy: 0 });
    const spell = spellDoc("ray-of-frost", { rank: 1 });
    const base = magusSetup({ strikes: [staff], spells: [spell], foes: [orc], picks: [], feats: [real("lunging-spellstrike")] });
    base.magus.actor.items = [{ name: "Staff", system: { equipped: { carryType: "held", handsHeld: 2 } } }];
    const { entry } = pick(base, "spellstrike:lunging-spellstrike", [[orc, 2]]);
    orc.token.x = 4 * 100;
    const { executeSpellstrike } = await import("../scripts/dungeon-combat.mjs");
    const candidate = { type: "feat", kind: "spellstrike", slug: "spellstrike:lunging-spellstrike", itemId: entry.itemId, cost: 2, targetId: "orc", weaponSlug: "staff", spellId: entry.spellId, entryId: "e1", spellRank: 1 };
    expect((await executeSpellstrike(base.combat, base.magus, candidate)).performed).toBe(false);
  });
});

describe("Distracting Spellstrike", () => {
  it("Feints the target immediately before the Strike, and Spellstrikes whatever the Feint's result", async () => {
    const strike = scriptedStrike("longsword", ["success"]);
    const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
    orc.actor.getStatistic = () => ({ dc: { value: 15 } });
    const spell = spellDoc("ray-of-frost", { rank: 0 });
    const base = magusSetup({ strikes: [strike], spells: [spell], foes: [orc], picks: [], feats: [real("distracting-spellstrike")] });
    base.magus.actor.skills = { deception: { mod: 5 } };
    const feint = vi.fn(({ callback }) => callback({ outcome: "criticalFailure" }));
    globalThis.game.pf2e = { actions: { feint } };
    const { id, entry } = pick(base, "spellstrike:distracting-spellstrike", [[orc, 1]]);
    expect(entry).toBeTruthy();
    await applyAgentDecision(base.combat, "mag", id, "r");
    expect(feint).toHaveBeenCalledTimes(1);
    expect(feint.mock.invocationCallOrder[0]).toBeLessThan(strike.variants[0].roll.mock.invocationCallOrder[0]);
    expect(strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(spell.rollDamage).toHaveBeenCalledTimes(1);
    expect(turnState(base.combat).mapIncrement).toBe(2);
  });
});

describe("Distracting Spellstrike Feint effect (#1860)", () => {
  it("a Feint success puts the melee-only Off-Guard on the target and the Spellstrike's Strike ends it", async () => {
    const strike = scriptedStrike("longsword", ["success"]);
    const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
    orc.actor.getStatistic = () => ({ dc: { value: 15 } });
    orc.actor.items = [];
    orc.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => {
      orc.actor.items.push(...docs.map((d, i) => ({ ...d, id: `fx${i}` })));
      return docs;
    });
    orc.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
      orc.actor.items = orc.actor.items.filter((i) => !ids.includes(i.id));
    });
    const spell = spellDoc("ray-of-frost", { rank: 0 });
    const base = magusSetup({ strikes: [strike], spells: [spell], foes: [orc], picks: [], feats: [real("distracting-spellstrike")] });
    base.magus.actor.skills = { deception: { mod: 5 } };
    let during = null;
    const roll = strike.variants[0].roll;
    strike.variants[0].roll = vi.fn(async (...a) => {
      during = orc.actor.items.length;
      return roll(...a);
    });
    globalThis.game.pf2e = { actions: { feint: vi.fn(({ callback }) => callback({ outcome: "success" })) } };
    const { id } = pick(base, "spellstrike:distracting-spellstrike", [[orc, 1]]);
    await applyAgentDecision(base.combat, "mag", id, "r");
    expect(orc.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(during).toBe(1);
    expect(orc.actor.items).toHaveLength(0);
  });
});

describe("Cascading Ray", () => {
  const ray = ({ spellstrike, outcome = "success", rank = 2, fromSlot = true, damageTypes = ["fire"], foeAt = 6 } = {}) => {
    const rolls = [];
    globalThis.CONFIG.Dice.rolls = [class DamageRoll {
      constructor(formula) { this.formula = formula; rolls.push(this); }
      async evaluate() { this.total = 7; return this; }
      async alter(m) { this.mult = m; return this; }
    }];
    const spell = spellDoc("ray-of-frost", { rank, attackOutcome: outcome });
    const hit = targetFixture({ id: "hit", gx: 1, gy: 0 });
    const far = targetFixture({ id: "far", gx: foeAt, gy: 0 });
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spell], foes: [hit, far], picks: [], feats: [real("cascading-ray")] });
    const last = spellstrike ?? { hit: true, spellRank: rank, fromSlot, damageTypes, targetIds: ["hit"], spellId: spell.id, entryId: "e1", mapVariant: 1 };
    const ts = base.combat.getFlag(MODULE, "agentTurnState");
    ts.lastAction = { type: "spellstrike", index: 0, strike: null, spellstrike: last };
    ts.mapIncrement = 3;
    ts.actionsRemaining = 1;
    const p = pick(base, "spellstrike:cascading-ray", [[hit, 1], [far, foeAt]], { lastSpellstrike: last, actions: 1 });
    return { ...base, ...p, spell, hit, far, rolls, last };
  };

  it("rays a creature the Spellstrike did not damage, at the Strike's MAP, 1d8 per rank from a slot", async () => {
    const { combat, id, entry, spell, far, hit, rolls } = ray();
    expect(entry.targetId).toBe("far");
    await applyAgentDecision(combat, "mag", id, "r");
    expect(spell.rollAttack).toHaveBeenCalledTimes(1);
    expect(spell.rollAttack.mock.calls[0][1]).toBe(2); // the Strike's own penalty step (variant 1 -> attack #2)
    expect(spell.rollAttack.mock.calls[0][2].target).toBe(far.actor);
    expect(rolls[0].formula).toBe("2d8[fire]");
    expect(far.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(hit.actor.applyDamage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(0);
  });

  it("1d4 per rank when the spell was not cast from a slot; doubled on a critical hit", async () => {
    const free = ray({ fromSlot: false, rank: 3, outcome: "criticalSuccess" });
    await applyAgentDecision(free.combat, "mag", free.id, "r");
    expect(free.rolls[0].formula).toBe("3d4[fire]");
    expect(free.rolls[0].mult).toBe(2);
  });

  it("a miss deals nothing", async () => {
    const m = ray({ outcome: "failure" });
    await applyAgentDecision(m.combat, "mag", m.id, "r");
    expect(m.far.actor.applyDamage).not.toHaveBeenCalled();
    expect(m.rolls).toHaveLength(0);
  });

  it("is not offered after a missed Spellstrike, a non-energy spell, or out to beyond 120 ft", () => {
    const missed = ray({ spellstrike: { hit: false, spellRank: 2, fromSlot: true, damageTypes: ["fire"], targetIds: [] } });
    expect(missed.entry).toBeUndefined();
    const mental = ray({ damageTypes: ["mental"] });
    expect(mental.entry).toBeUndefined();
    const distant = ray({ foeAt: 30 });
    expect(distant.entry).toBeUndefined();
  });

  it("is refused at execution when the last action is no longer the Spellstrike", async () => {
    const r = ray();
    r.combat.getFlag(MODULE, "agentTurnState").lastAction = { type: "stride", index: 1, strike: null };
    const result = await executeSpellstrikeSupport(r.combat, r.magus, { type: "feat", kind: "cascadingRay", slug: "spellstrike:cascading-ray", itemId: r.entry.itemId, cost: 1, targetId: "far" });
    expect(result.performed).toBe(false);
  });
});
