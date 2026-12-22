// #1876: Risky Reload, Final Shot and Scatter Blast, with the real pf2e 8.7.2 feat text
// (tests/fixtures/magus-gunslinger-feat-audit.json) and real compendium weapons. The misfire rule ships pinned
// (the owner's text), so the feats are on; an injected unpinned rule turns each off.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat, damagePartsFromFormula, finalShotAftermathSource, strikeUsable } from "../scripts/dungeon-combat.mjs";
import { firearmFacts, firearmFunctional, isFlaggedBroken, isJammed, setMisfireRule } from "../scripts/firearm-state.mjs";
import { buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, SLICE, turnState } from "./helpers/firearm-fixture.mjs";

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
const real = (slug) => {
  const e = AUDIT.find((x) => x.slug === slug);
  return {
    id: `id-${slug}`, slug, name: e.name, type: e.type,
    system: { description: { value: e.description }, actionType: { value: e.actionType }, actions: { value: e.actions }, traits: { value: [...e.traits] } },
  };
};

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  globalThis.CONFIG.Dice.rolls = [
    class DamageRoll {
      constructor(formula) { this.formula = formula; }
      async evaluate() { this.total = 8; return this; }
      async alter(multiplier) { return { total: this.total * multiplier, scaled: multiplier }; }
      async toMessage() {}
    },
  ];
});
afterEach(() => {
  setMisfireRule(null);
  vi.restoreAllMocks();
});

const PISTOL_ROUNDS = "rounds-flintlock-pistol";
const BLUNDERBUSS_ROUNDS = "rounds-blunderbuss";
const G = 100;
const UNPINNED = { pinned: false, text: "", reviewer: null, flatCheckDc: null, effect: "jam" };

/** The weapon's Strike with scripted outcomes; like the system, a ranged Strike spends a round through consumeAmmo. */
function scripted(weapon, outcomes, formula = "1d8 piercing") {
  const strike = firearmStrike(weapon);
  const queue = [...outcomes];
  strike.variants.forEach((v, i) => {
    v.index = i;
    v.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: queue.shift() ?? "failure" } } }, rolls: [{}] });
      if (weapon.system.range) await weapon.consumeAmmo();
    });
  });
  const base = strike.damage;
  strike.damage = vi.fn(async (args) => (args?.getFormula ? formula : base?.(args)));
  strike.critical = vi.fn(async () => ({ total: 16, alter: async () => ({ total: 16 }) }));
  return strike;
}

const dose = (quantity) => {
  const item = { id: `dose${quantity}`, slug: "black-powder-dose", quantity };
  item.update = vi.fn(async (changes) => { item.quantity = changes["system.quantity"]; });
  item.delete = vi.fn(async () => { item.quantity = 0; });
  return item;
};

/** A foe with a scripted basic Reflex save. */
function foeAt(id, gx, { disposition = 1, outcome = "failure", defeated = false } = {}) {
  const c = makeCombatant({ id, gx, gy: 0, disposition });
  c.isDefeated = defeated;
  c.actor.saves = {
    reflex: {
      roll: vi.fn(async () => {
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
      }),
    },
  };
  return c;
}
const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / G), distanceFeet: Math.abs(c.token.x / G) * 5, token: c.token, actor: c.actor });

function setup({ weapon, outcomes = ["success"], feat, stack, doses = [], foes = [foeAt("orc", 1)], actions = 3, formula, filter = () => true }) {
  const strike = scripted(weapon, outcomes, formula);
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons: [weapon], stack: stack ?? [ammoItem(weapon.system.ammo.baseType, 5)], foes, picks: [], actionsRemaining: actions, feats: [real(feat)], strikes: [strike],
  });
  actor.itemTypes.consumable = doses;
  actor.items = [...actor.items, ...doses];
  actor.level = 8;
  actor.classDC = { dc: { value: 24 } };
  actor.createEmbeddedDocuments = vi.fn(async () => []);
  combat.combatants = Object.assign([gunslinger, ...foes], { get: (id) => [gunslinger, ...foes].find((c) => c.id === id) });
  const entries = () => computeGunslingerVocabularyEntries(actor, foes.map(asFoe), actions, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false });
  const entry = entries().find(filter);
  if (entry) turnState(combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const id = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  const candidate = entry ? { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost } : null;
  return { gunslinger, combat, actor, entry, entries, id, candidate, weapon, strike, foes };
}

const direct = (s, over = {}) => executeGunslingerFeat(s.combat, s.gunslinger, { ...s.candidate, ...over });
const pistol = (over = {}) => liveWeapon("flintlock-pistol", over);

describe("the pins match the real pf2e 8.7.2 text", () => {
  it.each(["risky-reload", "final-shot", "scatter-blast"])("%s is found in the table", async (slug) => {
    const { findGunslingerFeat } = await import("../scripts/firearm-state.mjs");
    expect(findGunslingerFeat(real(slug))).toBeTruthy();
  });
});

describe("Risky Reload", () => {
  const rr = (over = {}) => setup({ weapon: pistol(), feat: "risky-reload", ...over });

  it("is offered with a reloadable firearm and a foe in range; not with a full, ammo-less or broken firearm", () => {
    expect(rr().entry).toMatchObject({ gunslingerKind: "riskyReload", cost: 1 });
    expect(setup({ weapon: pistol({ rounds: 1 }), feat: "risky-reload" }).entry).toBeUndefined();
    expect(setup({ weapon: pistol(), feat: "risky-reload", stack: [] }).entry).toBeUndefined();
    expect(setup({ weapon: pistol({ broken: true }), feat: "risky-reload" }).entry).toBeUndefined();
  });
  it("with an unpinned rule it is not offered and an executor called anyway spends nothing", async () => {
    const s = rr();
    setMisfireRule(UNPINNED);
    expect(s.entries()).toEqual([]);
    expect(await direct(s)).toEqual({ performed: false });
    expect(s.weapon.attach).not.toHaveBeenCalled();
    expect(s.strike.variants[0].roll).not.toHaveBeenCalled();
  });
  it("reloads, then Strikes; a success does not misfire", async () => {
    const s = rr({ outcomes: ["success"] });
    const result = await direct(s);
    expect(s.weapon.attach).toHaveBeenCalledTimes(1);
    expect(s.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ performed: true, attacks: 1, strikeRecords: [{ outcome: "success" }] });
    expect(isJammed(s.weapon)).toBe(false);
  });
  it("a critical success does not misfire either", async () => {
    const s = rr({ outcomes: ["criticalSuccess"] });
    await direct(s);
    expect(isJammed(s.weapon)).toBe(false);
  });
  it.each(["failure", "criticalFailure"])("a %s misfires: the firearm jams and the attack is a critical failure; it is not broken", async (outcome) => {
    const s = rr({ outcomes: [outcome] });
    const result = await direct(s);
    expect(isJammed(s.weapon)).toBe(true);
    expect(s.weapon.isBroken).toBe(false);
    expect(result.strikeRecords[0].outcome).toBe("criticalFailure");
    expect(result.results[0].text).toContain("jams");
  });
  it("a jammed firearm is no longer offered Risky Reload", async () => {
    const s = rr({ outcomes: ["failure"] });
    await direct(s);
    expect(s.entries()).toEqual([]);
  });
  it("runs through the agent decision at the turn's MAP and spends the action", async () => {
    const s = rr({ outcomes: ["success"] });
    turnState(s.combat).mapIncrement = 1;
    await applyAgentDecision(s.combat, "gs", s.id, "r");
    expect(s.strike.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
  });
});

describe("Final Shot", () => {
  const fs = (over = {}) => setup({ weapon: pistol(), feat: "final-shot", doses: [dose(3)], ...over });

  it("is offered only for an unloaded firearm with 3+ black powder doses and a foe in the first increment", () => {
    expect(fs().entry).toMatchObject({ gunslingerKind: "finalShot", cost: 3 });
    expect(fs({ doses: [dose(2)] }).entry).toBeUndefined();
    expect(fs({ doses: [dose(1), dose(2)] }).entry).toBeTruthy();
    expect(setup({ weapon: pistol({ rounds: 1 }), feat: "final-shot", doses: [dose(3)] }).entry).toBeUndefined();
    expect(fs({ foes: [foeAt("orc", 9)] }).entry).toBeUndefined(); // 45 ft: past the pistol's 40 ft increment
    expect(fs({ actions: 2 }).entry).toBeUndefined();
  });
  it("with an unpinned rule it is off and spends nothing", async () => {
    const s = fs();
    setMisfireRule(UNPINNED);
    expect(s.entries()).toEqual([]);
    expect(await direct(s)).toEqual({ performed: false });
    expect(s.weapon.attach).not.toHaveBeenCalled();
    expect(s.actor.itemTypes.consumable[0].quantity).toBe(3);
  });
  it("spends the normal reload plus exactly three doses; a success becomes a critical success", async () => {
    const s = fs({ outcomes: ["success"] });
    const result = await direct(s);
    expect(s.weapon.attach).toHaveBeenCalledTimes(1);
    expect(s.actor.itemTypes.consumable[0].quantity).toBe(0);
    expect(result.strikeRecords[0].outcome).toBe("criticalSuccess");
    expect(s.strike.critical).toHaveBeenCalled(); // the damage is rolled as a critical hit
    expect(isJammed(s.weapon)).toBe(false);
  });
  it("spends three doses across stacks and leaves the rest", async () => {
    const a = dose(2);
    const b = dose(4);
    const s = fs({ doses: [a, b] });
    await direct(s);
    expect(a.quantity).toBe(0);
    expect(b.quantity).toBe(3);
  });
  it("a critical success stays a critical success; a failure misfires", async () => {
    const crit = fs({ outcomes: ["criticalSuccess"] });
    expect((await direct(crit)).strikeRecords[0].outcome).toBe("criticalSuccess");
    const miss = fs({ outcomes: ["failure"] });
    const result = await direct(miss);
    expect(isJammed(miss.weapon)).toBe(true);
    expect(result.strikeRecords[0].outcome).toBe("criticalFailure");
  });
  it.each(["success", "failure", "criticalFailure"])("Off-Guard and Stunned 1 land after a %s", async (outcome) => {
    const s = fs({ outcomes: [outcome] });
    await direct(s);
    expect(s.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [source]] = s.actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Item");
    expect(source.system.duration).toMatchObject({ unit: "rounds", expiry: "turn-start" });
    const granted = source.system.rules.map((r) => r.uuid);
    expect(granted).toEqual(["Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg", "Compendium.pf2e.conditionitems.Item.dfCMdR4wnpbYNTix"]);
    expect(source.system.rules[1].alterations[0]).toMatchObject({ property: "badge-value", value: 1 });
    expect(source.flags["pf2e-dungeon-crawl"].agentSelfEffect).toBe(true);
  });
  it("the aftermath counts its expiry from the shooter's initiative", () => {
    const withInit = finalShotAftermathSource({ initiative: 17 }, { name: "Final Shot" });
    expect(withInit.system.start.initiative).toBe(17);
    expect(finalShotAftermathSource({ initiative: null }, { name: "Final Shot" }).system).not.toHaveProperty("start");
  });
  it("is not offered without ammunition to reload with", () => {
    expect(fs({ stack: [] }).entry).toBeUndefined();
  });
});

describe("shared behaviour of the three feats (#1876)", () => {
  const all = () => [
    setup({ weapon: pistol(), feat: "risky-reload" }),
    setup({ weapon: pistol(), feat: "final-shot", doses: [dose(3)] }),
    setup({ weapon: liveWeapon("blunderbuss", { rounds: 1, handsHeld: 2 }), feat: "scatter-blast" }),
  ];
  it("all three make a Strike, so a finisher bars them", () => {
    for (const s of all()) {
      expect(s.entry).toBeTruthy();
      expect(buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: { finisherUsed: false } })).toHaveLength(1);
      expect(buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: { finisherUsed: true } })).toEqual([]);
    }
  });
  it("a changed pinned text disables each entry", () => {
    for (const s of all()) {
      const item = s.actor.itemTypes.feat[0];
      item.system.description.value = item.system.description.value.replace(/misfires/g, "stalls");
      expect(s.entries()).toEqual([]);
    }
  });
  it("a jammed firearm is offered none of the three", async () => {
    for (const s of all()) {
      await s.weapon.setFlag("pf2e-dungeon-crawl", "jammed", true);
      expect(s.entries()).toEqual([]);
    }
  });
});

describe("Scatter Blast", () => {
  const blunderbuss = (over = {}) => liveWeapon("blunderbuss", { rounds: 1, handsHeld: 2, sys: { hp: { value: 12, max: 12, brokenThreshold: 6 } }, ...over });
  const sb = (over = {}) => setup({ weapon: blunderbuss(), feat: "scatter-blast", stack: [ammoItem(BLUNDERBUSS_ROUNDS, 3)], ...over });

  it("is offered only for a loaded firearm with the scatter trait and a foe in the first increment", () => {
    expect(sb().entry).toMatchObject({ gunslingerKind: "scatterBlast", cost: 2 });
    expect(setup({ weapon: liveWeapon("blunderbuss", { rounds: 0, handsHeld: 2 }), feat: "scatter-blast" }).entry).toBeUndefined();
    expect(setup({ weapon: pistol({ rounds: 1 }), feat: "scatter-blast" }).entry).toBeUndefined(); // no scatter trait
    expect(sb({ foes: [foeAt("orc", 9)] }).entry).toBeUndefined();
    expect(sb({ actions: 1 }).entry).toBeUndefined();
  });
  it("with an unpinned rule it is off and spends nothing", async () => {
    const s = sb();
    setMisfireRule(UNPINNED);
    expect(s.entries()).toEqual([]);
    expect(await direct(s)).toEqual({ performed: false });
    expect(s.strike.variants[0].roll).not.toHaveBeenCalled();
  });
  it("a success and a critical success do not misfire", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const s = sb({ outcomes: [outcome] });
      await direct(s);
      expect(isJammed(s.weapon)).toBe(false);
      expect(s.weapon.isBroken).toBe(false);
    }
  });
  it("a plain failure misfires and jams but does not explode", async () => {
    const near = foeAt("near", 2, { outcome: "failure" });
    const s = sb({ outcomes: ["failure"], foes: [foeAt("orc", 1), near] });
    const result = await direct(s);
    expect(isJammed(s.weapon)).toBe(true);
    expect(s.weapon.isBroken).toBe(false);
    expect(near.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(result.results[0].text).not.toContain("explodes");
  });
  it("a critical failure misfires, breaks the firearm and explodes: everyone within 20 ft, the shooter included, save for basic Reflex", async () => {
    const orc = foeAt("orc", 1, { outcome: "failure" });
    const ally = foeAt("ally", 3, { disposition: -1, outcome: "success" }); // 15 ft away
    const far = foeAt("far", 5, { outcome: "failure" }); // 25 ft away
    const down = foeAt("down", 2, { outcome: "failure", defeated: true });
    const s = sb({ outcomes: ["criticalFailure"], foes: [orc, ally, far, down] });
    s.gunslinger.actor.saves = { reflex: { roll: vi.fn(async () => globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "criticalFailure" } } } })) } };
    const result = await direct(s);
    expect(isJammed(s.weapon)).toBe(true);
    expect(s.weapon.isBroken).toBe(true);
    expect(orc.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(ally.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(s.gunslinger.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(far.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(down.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(orc.actor.saves.reflex.roll.mock.calls[0][0].dc.value).toBe(24); // the class DC
    expect(orc.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect([...orc.actor.applyDamage.mock.calls[0][0].rollOptions], "#3385: the explosion is a burst, so area damage").toEqual(["area-damage"]);
    expect(ally.actor.applyDamage.mock.calls[0][0].damage.scaled).toBe(0.5); // a success on a basic save halves it
    expect(result.results[0].text).toContain("explodes");
    expect(result.strikeRecords[0].outcome).toBe("criticalFailure");
  });
  it("reads the explosion's damage from the Strike's own formula, rolled once", async () => {
    const orc = foeAt("orc", 1, { outcome: "failure" });
    const s = sb({ outcomes: ["criticalFailure"], foes: [orc], formula: "1d8 piercing + 1d6 fire" });
    await direct(s);
    expect(s.strike.damage).toHaveBeenCalledWith({ getFormula: true });
  });
  // #2341: the live Blunderbuss has no hit points (hp {value 0, max 0, brokenThreshold 0}, hardness 0), so
  // pf2e's own broken state (hp.value <= brokenThreshold with max > 0) never applies: the module flags it broken.
  it("a firearm with no hit points is marked broken by the module flag, rolls the live formula, and is unusable", async () => {
    const orc = foeAt("orc", 1, { outcome: "failure" });
    const weapon = liveWeapon("blunderbuss", { rounds: 1, handsHeld: 2, sys: { hp: { value: 0, max: 0, brokenThreshold: 0 }, hardness: 0 } });
    const s = setup({ weapon, feat: "scatter-blast", stack: [ammoItem(BLUNDERBUSS_ROUNDS, 3)], outcomes: ["criticalFailure"], foes: [orc], formula: "(2d8 + 2) piercing + 1d6 fire" });
    const result = await direct(s);
    expect(weapon.isBroken).toBe(false); // pf2e's own state cannot represent it
    expect(isFlaggedBroken(weapon)).toBe(true);
    expect(firearmFunctional(weapon)).toBe(false);
    expect(strikeUsable({ type: "strike", ready: true, item: weapon })).toBe(false);
    expect(orc.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(result.gmNote ?? "").not.toContain("damage could not be read");
    expect(result.gmNote ?? "").not.toContain("could not be broken automatically");
    expect(result.gmNote ?? "").toContain("firearmBroken");
  });
  it("a firearm with hit points is still broken through them, not the flag", async () => {
    const s = sb({ outcomes: ["criticalFailure"], foes: [foeAt("orc", 1, { outcome: "failure" })] });
    await direct(s);
    expect(s.weapon.isBroken).toBe(true);
    expect(isFlaggedBroken(s.weapon)).toBe(false);
  });
  it("when the damage formula cannot be read, the firearm still breaks and a GM note asks for a hand roll", async () => {
    const orc = foeAt("orc", 1, { outcome: "failure" });
    const s = sb({ outcomes: ["criticalFailure"], foes: [orc], formula: "" });
    const result = await direct(s);
    expect(s.weapon.isBroken).toBe(true);
    expect(orc.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(result.gmNote).toContain("roll its normal damage by hand");
  });
  it("records that the +20 ft radius is not modelled", async () => {
    const s = sb({ outcomes: ["success"] });
    expect((await direct(s)).gmNote).toContain("not modelled");
  });
});

describe("damagePartsFromFormula", () => {
  it("reads one or several parts and refuses what it cannot read", () => {
    expect(damagePartsFromFormula("1d6 bludgeoning")).toEqual([{ formula: "1d6", type: "bludgeoning" }]);
    expect(damagePartsFromFormula("2d8+4 piercing + 1d6 fire")).toEqual([{ formula: "2d8+4", type: "piercing" }, { formula: "1d6", type: "fire" }]);
    for (const bad of ["", null, undefined, "garbage", "1d6"]) expect(damagePartsFromFormula(bad)).toBeNull();
  });
  // #2341: the live formulas for the compendium Blunderbuss (+1 striking flaming) are parenthesised.
  it("reads a parenthesised modifier and a rune chunk (live shapes)", () => {
    expect(damagePartsFromFormula("(2d8 + 2) piercing + 1d6 fire")).toEqual([{ formula: "2d8 + 2", type: "piercing" }, { formula: "1d6", type: "fire" }]);
    expect(damagePartsFromFormula("(1d8 + 2) piercing")).toEqual([{ formula: "1d8 + 2", type: "piercing" }]);
    expect(damagePartsFromFormula("1d8 piercing")).toEqual([{ formula: "1d8", type: "piercing" }]);
  });
  it("reads the real compendium Blunderbuss die as a formula", () => {
    const sys = SLICE.weapons.blunderbuss.system.damage;
    expect(damagePartsFromFormula(`${sys.dice}${sys.die} ${sys.damageType}`)).toEqual([{ formula: "1d8", type: "piercing" }]);
  });
  it("refuses a persistent chunk or an untyped chunk rather than guess (GM-note fallback)", () => {
    expect(damagePartsFromFormula("1d8 piercing + 1d4 persistent fire")).toBeNull();
    expect(damagePartsFromFormula("(1d8 + 2) piercing + 1d6")).toBeNull();
    expect(damagePartsFromFormula("(1d8 + 2 piercing")).toBeNull();
  });
});
