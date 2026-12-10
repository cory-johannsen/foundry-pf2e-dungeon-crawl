import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat, getDemoralizeImmunityUntil } from "../scripts/dungeon-combat.mjs";
import { firearmFacts } from "../scripts/firearm-state.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";

// #1390: the four reviewed Gunslinger feats, executed. Feat items are the real pf2e 8.7.2 text
// (tests/fixtures/magus-gunslinger-feat-audit.json); the weapons are real compendium data in the live shape (the
// system's own Strike roll spends its round through weapon.consumeAmmo, which the scripted Strike below mimics).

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
  globalThis.CONFIG.Dice.rolls = [
    class DamageRoll {
      constructor(formula) {
        this.formula = formula;
      }
      async evaluate() {
        this.total = Number(String(this.formula).match(/^\d+/)[0]);
        return this;
      }
    },
  ];
});
afterEach(() => vi.restoreAllMocks());

const PISTOL_ROUNDS = "rounds-flintlock-pistol";
const G = 100;

/** The weapon's Strike with scripted outcomes; like the system, a ranged Strike spends a round through consumeAmmo. */
function scripted(weapon, outcomes) {
  const strike = firearmStrike(weapon);
  const queue = [...outcomes];
  strike.variants.forEach((v, i) => {
    v.index = i;
    v.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: queue.shift() ?? "failure" } } }, rolls: [{}] });
      if (weapon.system.range) await weapon.consumeAmmo();
    });
  });
  return strike;
}

const fistStrike = (outcomes = ["success"]) => {
  const fist = { id: "fist", slug: "fist", type: "weapon", system: { category: "unarmed", range: null, traits: { value: [] }, equipped: { carryType: "held", handsHeld: 0 } } };
  return scripted(fist, outcomes);
};

const foeAt = (id, gx, gy = 0) => makeCombatant({ id, gx, gy, disposition: 1 });
const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / G), distanceFeet: Math.abs(c.token.x / G) * 5, token: c.token, actor: c.actor });

/**
 * A gunslinger at (0,0) with `weapons`, the given `strikes` (default: each weapon's own scripted Strike), `feats`
 * (slugs of the real items), `foes`, and the pick for the first vocabulary entry matching `filter`.
 */
function setup({ weapons, strikes = null, feats, stack = [ammoItem(PISTOL_ROUNDS, 5)], foes = [foeAt("orc", 1)], actions = 3, map = 0, level = 6, filter = () => true, speed = 30 }) {
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons, stack, foes, picks: [], actionsRemaining: actions, feats: feats.map(real),
    strikes: strikes ?? weapons.map((w) => scripted(w, ["success"])),
  });
  actor.level = level;
  actor.system.movement.speeds.land.value = speed;
  turnState(combat).mapIncrement = map;
  const ctx = () => ({ featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false });
  const entries = () => computeGunslingerVocabularyEntries(actor, foes.map(asFoe), actions, ctx());
  const entry = entries().find(filter);
  if (entry) {
    const ts = turnState(combat);
    ts.maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  }
  const id = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  const candidate = entry ? { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost } : null;
  return { gunslinger, combat, actor, entry, id, candidate, foes, entries };
}

const decide = (s) => applyAgentDecision(s.combat, "gs", s.id, "r");
const direct = (s, over = {}) => executeGunslingerFeat(s.combat, s.gunslinger, { ...s.candidate, ...over });
const ROUND = () => ammoItem(PISTOL_ROUNDS, 1);

describe("Reloading Strike", () => {
  const rs = (over = {}) => {
    const pistol = liveWeapon("flintlock-pistol");
    const sword = liveWeapon("longsword");
    const weapons = [pistol, sword];
    const strikes = [firearmStrike(pistol), scripted(sword, over.outcomes ?? ["success"])];
    const s = setup({ weapons, strikes, feats: ["reloading-strike"], ...over });
    return { ...s, pistol, sword, strikes };
  };

  it("Strikes with the melee weapon at the turn's MAP, then reloads the firearm with no free hand", async () => {
    const s = rs({ map: 1 });
    expect(s.entry).toBeTruthy();
    await decide(s);
    expect(s.strikes[1].variants[1].roll).toHaveBeenCalledTimes(1);
    expect(s.strikes[1].variants[0].roll).not.toHaveBeenCalled();
    expect(s.pistol.attach).toHaveBeenCalledTimes(1);
    const ts = turnState(s.combat);
    expect(ts.actionsRemaining).toBe(2);
    expect(ts.mapIncrement).toBe(2); // the Strike is one attack; the reload is not
    expect(ts.lastAction.strike).toMatchObject({ targetId: "orc", limb: "longsword" });
  });
  it.each(["failure", "criticalFailure"])("a %s Strike still reloads", async (outcome) => {
    const s = rs({ outcomes: [outcome] });
    const result = await direct(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(s.pistol.attach).toHaveBeenCalledTimes(1);
  });
  it("with the other hand empty it makes an unarmed Strike", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const fist = fistStrike();
    const s = setup({ weapons: [pistol], strikes: [firearmStrike(pistol), fist], feats: ["reloading-strike"] });
    expect(s.entry.weaponSlug).toBe("fist");
    const result = await direct(s);
    expect(result.performed).toBe(true);
    expect(fist.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(pistol.attach).toHaveBeenCalledTimes(1);
  });
  it("reports the Strike for the multiple attack penalty and the turn's Strike log", async () => {
    const s = rs();
    const result = await direct(s);
    expect(result.strikeRecords).toEqual([{ slug: "longsword", targetId: "orc", outcome: "success" }]);
  });
  it("is stale, and spends nothing, when the firearm was loaded since the offer", async () => {
    const s = rs();
    s.pistol.subitems.push(ROUND());
    expect(await direct(s)).toEqual({ performed: false });
    expect(s.strikes[1].variants[0].roll).not.toHaveBeenCalled();
    expect(s.pistol.attach).not.toHaveBeenCalled();
  });
  it("is stale when the ammunition is gone, the firearm is no longer held, or the foe moved out of reach", async () => {
    const a = rs();
    a.actor.itemTypes.ammo[0].quantity = 0;
    expect((await direct(a)).performed).toBe(false);
    const b = rs();
    b.pistol.system.equipped = { carryType: "stowed", handsHeld: 0 };
    expect((await direct(b)).performed).toBe(false);
    const c = rs();
    c.foes[0].token.x = 3 * G;
    expect((await direct(c)).performed).toBe(false);
    for (const s of [a, b, c]) expect(s.strikes[1].variants[0].roll).not.toHaveBeenCalled();
  });
  it("is stale when the feat's text drifted", async () => {
    const s = rs();
    s.actor.itemTypes.feat[0].system.description.value = s.actor.itemTypes.feat[0].system.description.value.replace("does not trigger reactions", "triggers reactions");
    expect((await direct(s)).performed).toBe(false);
    expect(s.strikes[1].variants[0].roll).not.toHaveBeenCalled();
  });
  it("ends the turn's feat picks (the loaded weapon changes what is offered)", async () => {
    const s = rs();
    await decide(s);
    expect(turnState(s.combat).maneuverPicks).toBeNull();
  });
});

describe("Running Reload", () => {
  const rr = (over = {}) => {
    const pistol = liveWeapon("flintlock-pistol");
    const s = setup({ weapons: [pistol], feats: ["running-reload"], foes: [foeAt("orc", 7)], ...over });
    return { ...s, pistol };
  };
  it("Strides toward the foe, then reloads: one action, no multiple attack penalty", async () => {
    const s = rr();
    const foe = s.foes[0];
    expect(s.entry).toBeTruthy();
    await decide(s);
    expect(s.gunslinger.token.x).toBeGreaterThan(0);
    expect(s.gunslinger.token.x).toBeLessThanOrEqual(6 * G); // 30 ft speed, stops short of the foe
    expect(foe.token.x).toBe(7 * G);
    expect(s.pistol.attach).toHaveBeenCalledTimes(1);
    const ts = turnState(s.combat);
    expect(ts.actionsRemaining).toBe(2);
    expect(ts.mapIncrement).toBe(0);
  });
  it("cannot move, so nothing happens and no action is spent", async () => {
    const s = rr({ speed: 0 });
    const result = await direct(s);
    expect(result.performed).toBe(false);
    expect(s.pistol.attach).not.toHaveBeenCalled();
    expect(s.gunslinger.token.x).toBe(0);
  });
  it("is stale when the weapon was loaded since the offer: no movement, no reload", async () => {
    const s = rr();
    s.pistol.subitems.push(ROUND());
    expect((await direct(s)).performed).toBe(false);
    expect(s.gunslinger.token.x).toBe(0);
  });
  it("is stale when the weapon is no longer held or the ammunition is gone", async () => {
    const a = rr();
    a.pistol.system.equipped = { carryType: "worn", handsHeld: 0 };
    expect((await direct(a)).performed).toBe(false);
    const b = rr();
    b.actor.itemTypes.ammo[0].quantity = 0;
    expect((await direct(b)).performed).toBe(false);
    expect(a.gunslinger.token.x).toBe(0);
    expect(b.gunslinger.token.x).toBe(0);
  });
  it("is stale when the foe is already in reach (there is nothing to Stride toward)", async () => {
    const s = rr();
    s.foes[0].token.x = 1 * G;
    expect((await direct(s)).performed).toBe(false);
    expect(s.pistol.attach).not.toHaveBeenCalled();
  });
});

describe("Phalanx Breaker", () => {
  const pb = (over = {}) => {
    const weapon = over.weapon ?? liveWeapon("arquebus", { handsHeld: 2, rounds: 1 });
    const strike = scripted(weapon, over.outcomes ?? ["success"]);
    const s = setup({ weapons: [weapon], strikes: [strike], feats: ["phalanx-breaker"], stack: [], foes: over.foes ?? [foeAt("orc", 4)], ...over });
    return { ...s, weapon, strike };
  };
  const damageOf = (s) => s.foes[0].actor.applyDamage.mock.calls.map(([arg]) => arg.damage?.formula);

  it("a ranged Strike at the turn's MAP: 2 actions, one attack, one round spent (by the Strike, not twice)", async () => {
    const s = pb({ map: 1 });
    await decide(s);
    expect(s.strike.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(s.weapon.consumeAmmo).toHaveBeenCalledTimes(1);
    const ts = turnState(s.combat);
    expect(ts.actionsRemaining).toBe(1);
    expect(ts.mapIncrement).toBe(2);
    expect(turnState(s.combat).maneuverPicks).toBeNull();
  });
  it("a hit pushes the target 10 feet directly back", async () => {
    const s = pb();
    const result = await direct(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(s.foes[0].token.x).toBe(6 * G);
    expect(damageOf(s)).toEqual([]);
  });
  it("a critical hit pushes it 20 feet", async () => {
    const s = pb({ outcomes: ["criticalSuccess"] });
    await direct(s);
    expect(s.foes[0].token.x).toBe(8 * G);
  });
  it("a miss pushes nothing", async () => {
    const s = pb({ outcomes: ["failure"] });
    const result = await direct(s);
    expect(result.performed).toBe(true);
    expect(s.foes[0].token.x).toBe(4 * G);
  });
  it("a push into an obstacle stops there and deals bludgeoning damage of half the shooter's level", async () => {
    const wall = foeAt("guard", 6);
    const s = pb({ foes: [foeAt("orc", 4), wall], level: 7 });
    await direct(s);
    expect(s.foes[0].token.x).toBe(5 * G); // one square, then the guard
    expect(damageOf(s)).toEqual(["3[bludgeoning]"]); // floor(7 / 2)
  });
  it("a critical push blocked part-way also takes the damage", async () => {
    const wall = foeAt("guard", 7);
    const s = pb({ foes: [foeAt("orc", 4), wall], level: 6, outcomes: ["criticalSuccess"] });
    await direct(s);
    expect(s.foes[0].token.x).toBe(6 * G);
    expect(damageOf(s)).toEqual(["3[bludgeoning]"]);
  });
  it("a push that is not blocked deals no damage, and half a level-1 shooter's level is nothing", async () => {
    const clear = pb({ level: 9 });
    await direct(clear);
    expect(damageOf(clear)).toEqual([]);
    const wall = foeAt("guard", 5);
    const low = pb({ foes: [foeAt("orc", 4), wall], level: 1 });
    await direct(low);
    expect(damageOf(low)).toEqual([]);
  });
  it("is stale, and spends nothing, when the weapon was emptied or the foe left the first range increment", async () => {
    const a = pb();
    a.weapon.subitems[0].quantity = 0;
    expect((await direct(a)).performed).toBe(false);
    expect(a.strike.variants[0].roll).not.toHaveBeenCalled();
    const b = pb();
    b.foes[0].token.x = 31 * G; // 155 ft, past the arquebus's 150 ft increment
    expect((await direct(b)).performed).toBe(false);
    expect(b.strike.variants[0].roll).not.toHaveBeenCalled();
    expect(b.weapon.consumeAmmo).not.toHaveBeenCalled();
  });
  it("is stale when the weapon is no longer held in two hands", async () => {
    const s = pb();
    s.weapon.system.equipped = { carryType: "held", handsHeld: 1 };
    expect((await direct(s)).performed).toBe(false);
    expect(s.strike.variants[0].roll).not.toHaveBeenCalled();
  });
});

describe("Warning Shot", () => {
  const ws = (over = {}) => {
    const weapon = liveWeapon("flintlock-pistol", { rounds: 2 });
    const foes = over.foes ?? [foeAt("orc", 40)]; // 200 ft: past the 30 ft Demoralize range, inside the pistol's 240 ft maximum
    const s = setup({ weapons: [weapon], strikes: [scripted(weapon, [])], feats: ["warning-shot"], stack: [], foes, ...over });
    const demoralize = vi.fn(({ callback }) => callback({ outcome: over.outcome === undefined ? "success" : over.outcome }));
    globalThis.game.pf2e = { actions: { demoralize } };
    return { ...s, weapon, demoralize };
  };

  it("Demoralizes at the firearm's maximum range, spends exactly one round, and is one action with no attack penalty", async () => {
    const s = ws();
    await decide(s);
    expect(s.demoralize).toHaveBeenCalledTimes(1);
    const options = s.demoralize.mock.calls[0][0];
    expect(options.actors).toEqual([s.actor]);
    expect(options.target().actor).toBe(s.foes[0].actor);
    expect(JSON.stringify(options)).not.toMatch(/unintelligible/); // the macro's -4 needs that roll option, never set here
    expect(options.modifiers).toBeUndefined();
    expect(s.weapon.consumeAmmo).toHaveBeenCalledTimes(1);
    expect(s.foes[0].actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 1 });
    const ts = turnState(s.combat);
    expect(ts.actionsRemaining).toBe(2);
    expect(ts.mapIncrement).toBe(0);
    expect(ts.maneuverPicks).toBeNull();
  });
  it("a critical success frightens 2, and the target is then immune to Demoralize for 10 minutes", async () => {
    const s = ws({ outcome: "criticalSuccess" });
    await direct(s);
    expect(s.foes[0].actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 2 });
    expect(getDemoralizeImmunityUntil(s.combat, "gs", "orc")).toBeGreaterThan(1000);
  });
  it("a failure frightens nobody but still spends the round", async () => {
    const s = ws({ outcome: "failure" });
    const result = await direct(s);
    expect(result.performed).toBe(true);
    expect(s.foes[0].actor.increaseCondition).not.toHaveBeenCalled();
    expect(s.weapon.consumeAmmo).toHaveBeenCalledTimes(1);
  });
  it("a check that gave no result still spent the round and tells the GM", async () => {
    const s = ws({ outcome: null });
    const result = await direct(s);
    expect(result.performed).toBe(true);
    expect(result.gmNote).toBeTruthy();
    expect(s.weapon.consumeAmmo).toHaveBeenCalledTimes(1);
  });
  it("is stale, and fires nothing, when the firearm was emptied since the offer", async () => {
    const s = ws();
    s.weapon.subitems[0].quantity = 0;
    expect((await direct(s)).performed).toBe(false);
    expect(s.demoralize).not.toHaveBeenCalled();
    expect(s.weapon.consumeAmmo).not.toHaveBeenCalled();
  });
  it("is stale when the foe is out of the maximum range, or already immune to Demoralize", async () => {
    const far = ws();
    far.foes[0].token.x = 49 * G; // 245 ft
    expect((await direct(far)).performed).toBe(false);
    const immune = ws();
    await immune.combat.setFlag("pf2e-dungeon-crawl", "demoralizeImmunity", { gs: { orc: 999999 } });
    expect((await direct(immune)).performed).toBe(false);
    for (const s of [far, immune]) {
      expect(s.demoralize).not.toHaveBeenCalled();
      expect(s.weapon.consumeAmmo).not.toHaveBeenCalled();
    }
  });
  it("is stale when the shooter is no longer wielding the firearm", async () => {
    const s = ws();
    s.weapon.system.equipped = { carryType: "stowed", handsHeld: 0 };
    expect((await direct(s)).performed).toBe(false);
    expect(s.demoralize).not.toHaveBeenCalled();
  });
});

describe("dispatch", () => {
  it("an unknown Gunslinger kind or a candidate whose feat is gone performs nothing", async () => {
    const weapon = liveWeapon("flintlock-pistol", { rounds: 1 });
    const s = setup({ weapons: [weapon], feats: ["warning-shot"], stack: [], foes: [foeAt("orc", 4)] });
    expect(await direct(s, { gunslingerKind: "nonsense" })).toEqual({ performed: false });
    expect(await direct(s, { itemId: "missing" })).toEqual({ performed: false });
    expect(await direct(s, { slug: "gunslinger:running-reload" })).toEqual({ performed: false });
    expect(await direct(s, { cost: 2 })).toEqual({ performed: false });
  });
});
