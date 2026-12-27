import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, computeTargetedActionVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { sequenceWeaponMatches } from "../scripts/combat-leaves-2.mjs";
import { validateSequence, summarizeSequence, sequenceRequirementsHold } from "../scripts/feat-action-sequences.mjs";
import { FEAT_ACTION_OVERRIDES, findFeatActionOverride } from "../scripts/feat-action-overrides.mjs";
import { pickStrikeAction, sequenceStrikeFields, twoWeaponsOneLoaded, failedStrikeSetsUpFinish, heldWeaponPair } from "../scripts/sequence-strike-fields.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, turnState } from "./helpers/feat-execution-fixture.mjs";
import { liveWeapon } from "./helpers/firearm-fixture.mjs";

// #3163: Triggerbrand Salvo, Stab and Blast, Break Them Down, Two-Weapon Fusillade and Finish the Job through the new `strike` step
// fields. Feat texts are the REAL pf2e 8.7.2 pack items; weapons are live-shaped (Set `traits`, a combination weapon's melee mode an
// altUsage clone that keeps the weapon's id and carries `flags.pf2e.comboMeleeUsage`, rounds as `subitems`).
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const FEATS = {
  "triggerbrand-salvo": ["feats", "class", "gunslinger", "level-6", "triggerbrand-salvo.json"],
  "stab-and-blast": ["feats", "class", "gunslinger", "level-8", "stab-and-blast.json"],
  "two-weapon-fusillade": ["feats", "class", "gunslinger", "level-14", "two-weapon-fusillade.json"],
  "finish-the-job": ["actions", "class", "gunslinger", "finish-the-job.json"],
  "break-them-down": ["actions", "class", "gunslinger", "break-them-down.json"],
};
const featItem = (slug) => {
  const json = pack(...FEATS[slug]);
  return { id: `i-${slug}`, slug, name: json.name, uuid: `Actor.atk.Item.i-${slug}`, type: json.type, img: "x.webp", system: { ...json.system, slug, frequency: null }, flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
};

describe("the new strike step fields validate at load (#3163)", () => {
  const ok = (step, extra = {}) => validateSequence({ steps: [{ kind: "strike", onHit: [] }, { kind: "strike", onHit: [], ...step }], ...extra }, { slug: "t" });
  it("accepts each field with a valid value", () => {
    expect(ok({ hand: "off", onlyIfPreviousHit: true, attackBonus: 2, mapDeferred: true, bothHitNote: "x" }).ok).toBe(true);
    expect(ok({ mapFromLast: true }).ok).toBe(true);
    expect(ok({ weaponRequirement: { ranged: true, combination: true } }).ok).toBe(true);
    expect(ok({ weaponRequirement: { melee: true, oneHanded: true } }).ok).toBe(true);
  });
  it("rejects a bad hand, a non-integer or zero bonus, a non-boolean flag, an empty note, and a first step with a previous-Strike field", () => {
    for (const bad of [{ hand: "left" }, { attackBonus: 1.5 }, { attackBonus: 0 }, { onlyIfPreviousHit: "yes" }, { mapDeferred: 1 }, { mapFromLast: "x" }, { bothHitNote: "  " }, { mapDeferred: true, mapFromLast: true }, { weaponRequirement: { melee: true, ranged: true } }, { weaponRequirement: { combination: "y" } }]) {
      expect(ok(bad).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(validateSequence({ steps: [{ kind: "strike", onlyIfPreviousHit: true, onHit: [] }] }).ok).toBe(false);
    expect(validateSequence({ steps: [{ kind: "strike", attackBonus: 2, onHit: [] }] }).ok).toBe(false);
  });
  it("accepts the two new requires predicates and rejects malformed ones", () => {
    const steps = [{ kind: "strike", onHit: [] }];
    expect(validateSequence({ steps, requires: [{ type: "lastStrikeFailed", weapon: "firearm" }, { type: "twoWeapons", oneLoaded: true }] }).ok).toBe(true);
    expect(validateSequence({ steps, requires: [{ type: "lastStrikeFailed" }] }).ok).toBe(false);
    expect(validateSequence({ steps, requires: [{ type: "twoWeapons" }] }).ok).toBe(false);
  });
  it("the vocabulary summary names what the fields do", () => {
    const text = summarizeSequence(FEAT_ACTION_OVERRIDES.get("triggerbrand-salvo").params, "Orc");
    expect(text).toContain("melee Strike Orc");
    expect(text).toContain("only if the previous Strike hit");
    expect(text).toContain("+2");
    expect(text).toContain("no multiple attack penalty until the group is done");
    expect(summarizeSequence(FEAT_ACTION_OVERRIDES.get("finish-the-job").params, "Orc")).toContain("last Strike's multiple attack penalty");
    expect(summarizeSequence(FEAT_ACTION_OVERRIDES.get("two-weapon-fusillade").params, "Orc")).toContain("main-hand");
  });
});

describe("the five override rows are valid and pinned to the real pack text (#3163)", () => {
  it.each(Object.keys(FEATS))("%s validates and its pins match the pack item", (slug) => {
    const entry = FEAT_ACTION_OVERRIDES.get(slug);
    expect(entry.shape).toBe("sequence");
    expect(validateSequence(entry.params, { slug }).ok).toBe(true);
    expect(findFeatActionOverride(featItem(slug)), slug).toBe(entry);
  });
});

// --- live-shaped weapons ------------------------------------------------------------------------------------------------------------

let outcomes = [];
const script = (strike) => {
  strike.totalModifier = 10;
  strike.variants.forEach((v, i) => {
    v.index = i;
    v.roll = vi.fn(async () => {
      game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes.shift() ?? "failure" } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
      if (strike.item.system.range && strike.item.consumeAmmo) await strike.item.consumeAmmo();
    });
  });
  strike.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 7 }) }));
  strike.critical = vi.fn(async () => ({ total: 14, alter: async () => ({ total: 14 }) }));
  return strike;
};
const strikeOf = (weapon) => script(Object.assign(makeStrike(weapon), { type: "strike" }));
/** A held combination weapon: the ranged top-level Strike, its melee mode an altUsage (same id, comboMeleeUsage, no range). */
function comboWeapon({ rounds = 1 } = {}) {
  const w = liveWeapon("hand-crossbow", { handsHeld: 1, rounds, sys: { traits: { value: ["combination"] } } });
  w.traits = new Set(["combination"]);
  const ranged = strikeOf(w);
  const clone = { ...w, flags: { pf2e: { comboMeleeUsage: true } }, system: { ...structuredClone(w.system), range: null, traits: { value: ["finesse"] } }, traits: new Set(["finesse"]) };
  const melee = strikeOf(clone);
  ranged.altUsages = [melee];
  return { weapon: w, ranged, melee };
}

function setup({ slug, actions, items, foeHp = 40 }) {
  const item = featItem(slug);
  const foe = makeCombatant({ id: "opp", gx: 1, gy: 1, disposition: 1 });
  foe.actor.armorClass = { value: 18 };
  foe.actor.size = "med";
  foe.actor.isImmuneTo = vi.fn(() => false);
  foe.actor.conditions = [];
  foe.actor.getCondition = vi.fn(() => null);
  foe.toggleDefeated = vi.fn(async () => {});
  void foeHp;
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1, type: "character", feat: item.type === "feat" ? [item] : [], action: item.type === "action" ? [item] : [], actions });
  attacker.actor.level = 8;
  attacker.actor.getActiveTokens = () => [{}];
  attacker.actor.items = items;
  attacker.actor.itemTypes.weapon = items.filter((i) => i.type === "weapon");
  const combat = makeCombat(attacker, [foe], { picks: [{ type: "feat", slug, targetId: foe.id, rationale: "r" }] });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  return { attacker, foe, combat, item };
}
const foeAt = (id, distanceSquares) => ({ id, name: id, hasLineOfSight: true, distanceSquares, distanceFeet: distanceSquares * 5, tokenUuid: `Scene.s.Token.${id}`, actor: { conditions: [] } });
const vocab = (actor, lastAction = null) => computeTargetedActionVocabularyEntries(actor, [foeAt("a", 1)], { actionsRemaining: 3, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false, lastAction });
const run = (t, slug) => applyAgentDecision(t.combat, "atk", `feat:i-${slug}:opp`, "r");
const rolls = (s) => s.variants.map((v) => v.roll.mock.calls.length);
const bonusOf = (s) => s.variants.flatMap((v) => v.roll.mock.calls.map((c) => (c[0]?.modifiers ?? []).map((m) => `${m.slug}:${m.modifier}`))).flat();

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.game.pf2e = { Modifier: class { constructor(o) { Object.assign(this, o); } } };
  globalThis.fromUuid = vi.fn(async () => null);
  outcomes = [];
});

describe.each(["triggerbrand-salvo", "stab-and-blast"])("%s with a loaded combination weapon (#3163)", (slug) => {
  const make = (rounds = 1) => {
    const c = comboWeapon({ rounds });
    return { c, t: setup({ slug, actions: [c.ranged], items: [c.weapon] }) };
  };
  it("is offered with a loaded combination weapon and not with an unloaded one or no weapon", () => {
    const { t } = make();
    expect(vocab(t.attacker.actor).map((e) => [e.slug, e.cost, e.attack])).toEqual([[slug, 1, true]]);
    const unloaded = make(0);
    expect(vocab(unloaded.t.attacker.actor)).toEqual([]);
    const bare = setup({ slug, actions: [], items: [] });
    expect(vocab(bare.attacker.actor)).toEqual([]);
  });
  it("a melee hit gives the ranged Strike at +2, both at the turn's MAP, and two attacks count afterwards", async () => {
    const { c, t } = make();
    outcomes = ["success", "success"];
    await run(t, slug);
    expect(rolls(c.melee)).toEqual([1, 0, 0]);
    expect(rolls(c.ranged)).toEqual([1, 0, 0]); // the ranged Strike did not take the MAP the melee Strike would add
    expect(bonusOf(c.melee)).toEqual([]);
    expect(bonusOf(c.ranged)).toEqual(["sequence-strike-2:2"]);
    expect(turnState(t.combat).mapIncrement).toBe(2);
  });
  it("a melee miss skips the ranged Strike: one attack, no bonus, the feat still spent", async () => {
    const { c, t } = make();
    outcomes = ["failure"];
    await run(t, slug);
    expect(rolls(c.melee)).toEqual([1, 0, 0]);
    expect(rolls(c.ranged)).toEqual([0, 0, 0]);
    expect(turnState(t.combat).mapIncrement).toBe(1);
    expect(turnState(t.combat).actionsRemaining).toBe(2);
  });
  it("an unloaded weapon makes no Strike and spends nothing", async () => {
    const { c, t } = make(0);
    await run(t, slug);
    expect(rolls(c.melee)).toEqual([0, 0, 0]);
    expect(turnState(t.combat).actionsRemaining).toBe(3);
  });
  it("starts at a turn's existing MAP and holds it for both Strikes", async () => {
    const { c, t } = make();
    turnState(t.combat).mapIncrement = 1;
    outcomes = ["success", "success"];
    await run(t, slug);
    expect(rolls(c.melee)).toEqual([0, 1, 0]);
    expect(rolls(c.ranged)).toEqual([0, 1, 0]);
    expect(turnState(t.combat).mapIncrement).toBe(3);
  });
});

describe("Break Them Down (#3163)", () => {
  const slug = "break-them-down";
  const make = () => {
    const c = comboWeapon();
    return { c, t: setup({ slug, actions: [c.ranged], items: [c.weapon] }) };
  };
  it("is a 2-action feat", () => {
    expect(vocab(make().t.attacker.actor).map((e) => e.cost)).toEqual([2]);
  });
  it("both Strikes hit: the ranged one has +1 and the GM is told the bleed and Dazzled are by hand", async () => {
    const { c, t } = make();
    outcomes = ["success", "success"];
    await run(t, slug);
    expect(bonusOf(c.ranged)).toEqual(["sequence-strike-1:1"]);
    expect(turnState(t.combat).mapIncrement).toBe(2);
    const notes = JSON.stringify(globalThis.ChatMessage.create.mock.calls);
    expect(notes).toContain("2d6 persistent bleed");
  });
  it("a melee miss still makes the ranged Strike, at no bonus and no note", async () => {
    const { c, t } = make();
    outcomes = ["failure", "success"];
    await run(t, slug);
    expect(rolls(c.ranged)).toEqual([1, 0, 0]);
    expect(bonusOf(c.ranged)).toEqual([]);
    expect(JSON.stringify(globalThis.ChatMessage.create.mock.calls)).not.toContain("2d6 persistent bleed");
  });
  it("a ranged miss after a melee hit gets the +1 but no note", async () => {
    const { c, t } = make();
    outcomes = ["success", "failure"];
    await run(t, slug);
    expect(bonusOf(c.ranged)).toEqual(["sequence-strike-1:1"]);
    expect(JSON.stringify(globalThis.ChatMessage.create.mock.calls)).not.toContain("2d6 persistent bleed");
  });
});

describe("Two-Weapon Fusillade (#3163)", () => {
  const slug = "two-weapon-fusillade";
  const make = ({ pistolRounds = 1, swordHeld = true } = {}) => {
    const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: pistolRounds });
    const sword = liveWeapon("longsword", { handsHeld: 1, carryType: swordHeld ? "held" : "stowed" });
    const sp = strikeOf(pistol);
    const ss = strikeOf(sword);
    return { pistol, sword, sp, ss, t: setup({ slug, actions: [sp, ss], items: [pistol, sword] }) };
  };
  it("is offered with a loaded firearm in one hand and a weapon in the other, not with an unloaded one or one held weapon", () => {
    expect(vocab(make().t.attacker.actor).map((e) => e.slug)).toEqual([slug]);
    expect(vocab(make({ pistolRounds: 0 }).t.attacker.actor)).toEqual([]);
    expect(vocab(make({ swordHeld: false }).t.attacker.actor)).toEqual([]);
  });
  it("Strikes once with each weapon, the second at the next MAP step", async () => {
    const s = make();
    outcomes = ["success", "success"];
    await run(s.t, slug);
    expect(rolls(s.sp)).toEqual([1, 0, 0]);
    expect(rolls(s.ss)).toEqual([0, 1, 0]);
    expect(turnState(s.t.combat).mapIncrement).toBe(2);
  });
  it("a miss with the first weapon does not stop the second", async () => {
    const s = make();
    outcomes = ["failure", "success"];
    await run(s.t, slug);
    expect(rolls(s.ss)).toEqual([0, 1, 0]);
  });
});

describe("Finish the Job (#3163)", () => {
  const slug = "finish-the-job";
  const last = (degree, limb = "flintlock-pistol") => ({ type: "strike", index: 0, strike: { limb, targetId: "opp", hit: false, degree, dealtDamage: false, damageTypes: [] } });
  const make = ({ otherHand = "sword" } = {}) => {
    const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 });
    const items = [pistol];
    const strikes = [strikeOf(pistol)];
    let ss = null;
    if (otherHand === "sword") {
      const sword = liveWeapon("longsword", { handsHeld: 1 });
      items.push(sword);
      ss = strikeOf(sword);
      strikes.push(ss);
    } else if (otherHand === "shield") {
      items.push({ id: "sh", type: "shield", system: { equipped: { carryType: "held", handsHeld: 1 } } });
    }
    const fist = strikeOf({ id: "fist", slug: "fist", type: "weapon", system: { category: "unarmed", range: null, traits: { value: [] }, equipped: { carryType: "held", handsHeld: 0 } } });
    strikes.push(fist);
    return { pistol, strikes, sp: strikes[0], ss, fist, t: setup({ slug, actions: strikes, items }) };
  };
  it("is offered only after a failed (not critically failed) Strike with a one-handed firearm", () => {
    const s = make();
    expect(vocab(s.t.attacker.actor, last("failure")).map((e) => e.slug)).toEqual([slug]);
    expect(vocab(s.t.attacker.actor, last("criticalFailure"))).toEqual([]);
    expect(vocab(s.t.attacker.actor, last("success"))).toEqual([]);
    expect(vocab(s.t.attacker.actor, null)).toEqual([]);
    expect(vocab(s.t.attacker.actor, last("failure", "longsword"))).toEqual([]); // the failed Strike was the sword's, not a firearm's
  });
  it("is not offered when the other hand holds a shield", () => {
    expect(vocab(make({ otherHand: "shield" }).t.attacker.actor, last("failure"))).toEqual([]); // "your other hand is either wielding a melee weapon or empty"
  });
  it("Strikes with the other hand's melee weapon at the failed Strike's MAP, then the penalty increases normally", async () => {
    const s = make();
    turnState(s.t.combat).mapIncrement = 1; // the failed Strike was the first attack: MAP step 0
    turnState(s.t.combat).lastAction = last("failure");
    outcomes = ["success"];
    await run(s.t, slug);
    expect(rolls(s.ss)).toEqual([1, 0, 0]);
    expect(rolls(s.sp)).toEqual([0, 0, 0]);
    expect(turnState(s.t.combat).mapIncrement).toBe(2);
  });
  it("with the other hand empty it Strikes unarmed", async () => {
    const s = make({ otherHand: "empty" });
    turnState(s.t.combat).mapIncrement = 2;
    turnState(s.t.combat).lastAction = last("failure");
    outcomes = ["success"];
    await run(s.t, slug);
    expect(rolls(s.fist)).toEqual([0, 1, 0]);
  });
});

describe("weapon and hand rules the offer and the pick enforce (#3163)", () => {
  it("Salvo is not offered when the ranged mode is not ready even though the melee mode is (every strike step needs a Strike)", () => {
    const c = comboWeapon();
    c.ranged.ready = false;
    const t = setup({ slug: "triggerbrand-salvo", actions: [c.ranged], items: [c.weapon] });
    expect(vocab(t.attacker.actor)).toEqual([]);
  });
  it("Fusillade needs a firearm or crossbow: two melee weapons do not offer it", () => {
    const a = liveWeapon("longsword", { handsHeld: 1 });
    const b = liveWeapon("dagger", { handsHeld: 1 });
    const t = setup({ slug: "two-weapon-fusillade", actions: [strikeOf(a), strikeOf(b)], items: [a, b] });
    expect(twoWeaponsOneLoaded(t.attacker.actor)).toBe(false);
    expect(vocab(t.attacker.actor)).toEqual([]);
  });
  it("a loaded crossbow counts as the loaded weapon", () => {
    const x = liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 });
    const d = liveWeapon("dagger", { handsHeld: 1 });
    const t = setup({ slug: "two-weapon-fusillade", actions: [strikeOf(x), strikeOf(d)], items: [x, d] });
    expect(twoWeaponsOneLoaded(t.attacker.actor)).toBe(true);
  });
  it("the combination requirement matches only a held combination weapon", () => {
    const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    expect(sequenceWeaponMatches({ system: { actions: [strikeOf(pistol)] } }, { type: "weapon", combination: true })).toBe(false);
    expect(sequenceWeaponMatches({ system: { actions: [comboWeapon().ranged] } }, { type: "weapon", combination: true })).toBe(true);
  });
  it("a combination weapon that is not held is never picked", () => {
    const c = comboWeapon();
    c.weapon.system.equipped = { carryType: "stowed", handsHeld: 0 };
    c.melee.item.system.equipped = { carryType: "stowed", handsHeld: 0 };
    expect(pickStrikeAction({ kind: "strike", weaponRequirement: { melee: true, combination: true } }, { actor: { system: { actions: [c.ranged] } } })).toBeNull();
  });
  it("a one-handed requirement skips a weapon held in two hands", () => {
    const two = liveWeapon("longsword", { handsHeld: 2 });
    const one = liveWeapon("dagger", { handsHeld: 1 });
    const s2 = strikeOf(two);
    const s1 = strikeOf(one);
    s2.totalModifier = 20;
    const step = { kind: "strike", weaponRequirement: { melee: true, oneHanded: true } };
    expect(pickStrikeAction(step, { actor: { system: { actions: [s2, s1] } } })).toBe(s1);
  });
  it("Finish the Job never reuses the failed weapon: a one-handed crossbow with a melee mode is not struck with again, the empty hand is", async () => {
    const c = comboWeapon();
    const fist = strikeOf({ id: "fist", slug: "fist", type: "weapon", system: { category: "unarmed", range: null, traits: { value: [] }, equipped: { carryType: "held", handsHeld: 0 } } });
    fist.totalModifier = 1;
    const t = setup({ slug: "finish-the-job", actions: [c.ranged, fist], items: [c.weapon] });
    turnState(t.combat).mapIncrement = 1;
    turnState(t.combat).lastAction = { type: "strike", index: 0, strike: { limb: c.ranged.slug, targetId: "opp", hit: false, degree: "failure", dealtDamage: false, damageTypes: [] } };
    outcomes = ["success"];
    await run(t, "finish-the-job");
    expect(rolls(c.melee)).toEqual([0, 0, 0]);
    expect(rolls(fist)).toEqual([1, 0, 0]);
  });
  it("a later step that can no longer be made aborts the sequence instead of falling back to another weapon", async () => {
    const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    const off = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    const sp = strikeOf(pistol);
    const so = strikeOf(off);
    const roll = sp.variants[0].roll;
    sp.variants[0].roll = vi.fn(async (...a) => { await roll(...a); off.subitems.length = 0; }); // the off-hand pistol is emptied meanwhile
    const t = setup({ slug: "two-weapon-fusillade", actions: [sp, so], items: [pistol, off] });
    outcomes = ["success", "success"];
    await run(t, "two-weapon-fusillade");
    expect(rolls(sp)).toEqual([1, 0, 0]);
    expect(rolls(so)).toEqual([0, 0, 0]);
    expect(turnState(t.combat).mapIncrement).toBe(1);
  });
});

describe("the leaf's pure helpers (#3163)", () => {
  it("a plain strike step is returned untouched", () => {
    const r = sequenceStrikeFields({ kind: "strike", onHit: [] }, { actor: {}, state: {}, steps: [], index: 0, turn: {} });
    expect(r).toMatchObject({ skip: null, abort: null, action: null, extras: null, mapAdjust: 0 });
  });
  it("a corrupt actor aborts the step or returns null without throwing", () => {
    expect(pickStrikeAction({ kind: "strike", weaponRequirement: { combination: true } }, { actor: null })).toBeNull();
    expect(sequenceStrikeFields({ kind: "strike", hand: "main" }, { actor: { get system() { throw new Error("boom"); } } })).toMatchObject({ abort: expect.any(String), action: null });
    expect(twoWeaponsOneLoaded(null)).toBe(false);
    expect(failedStrikeSetsUpFinish(null, "x")).toBe(false);
    expect(heldWeaponPair({})).toBeNull();
  });
  it("sequenceRequirementsHold routes the new predicates to the weapon matcher and checks the failure degree", () => {
    const requires = [{ type: "lastStrikeFailed", weapon: "firearm" }];
    const lastAction = (degree) => ({ type: "strike", strike: { degree, limb: "pistol" } });
    const seen = [];
    const weaponMatches = (p) => { seen.push(p); return true; };
    expect(sequenceRequirementsHold({ requires, lastAction: lastAction("failure"), weaponMatches })).toBe(true);
    expect(seen[0].limb).toBe("pistol");
    expect(sequenceRequirementsHold({ requires, lastAction: lastAction("criticalFailure"), weaponMatches })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastAction: lastAction("failure"), weaponMatches: () => false })).toBe(false);
    expect(sequenceRequirementsHold({ requires: [{ type: "twoWeapons", oneLoaded: true }], weaponMatches: () => true })).toBe(true);
    expect(sequenceRequirementsHold({ requires: [{ type: "twoWeapons", oneLoaded: true }] })).toBe(false);
  });
});
