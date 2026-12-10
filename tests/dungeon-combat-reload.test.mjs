import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, computeReloadVocabularyEntries, executeReload, spendFirearmRound, strikeUsable } from "../scripts/dungeon-combat.mjs";
import { buildFeatCandidates, buildFeatVocabulary, lastActionTypeOf } from "../scripts/agent-candidates.mjs";
import { findReloadAmmo } from "../scripts/firearm-state.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";

// #1390: ammo-aware Strikes and the Reload candidate. The weapons are the real pf2e 8.7.2 compendium data
// (tests/fixtures/gunslinger-firearm-slice.json) in the live shape: pf2e leaves a Strike's `ready` true for an
// unloaded firearm (it only checks equipped and hands), its roll then warns "no ammo" and returns null, and the
// loaded rounds are the weapon's `subitems`.

beforeEach(() => installGlobals());

const PISTOL_ROUNDS = "rounds-flintlock-pistol";
const stackOf = (quantity = 5, base = PISTOL_ROUNDS) => ammoItem(base, quantity);
const actorOf = (weapons, stack = [stackOf()]) => gunslingerSetup({ weapons, stack }).actor;
const entries = (actor, actions = 3) => computeReloadVocabularyEntries(actor, actions);

describe("strikeUsable with firearm ammunition", () => {
  const strikeOf = (weapon) => firearmStrike(weapon);
  it("is false for an unloaded firearm or crossbow and true once loaded", () => {
    expect(strikeUsable(strikeOf(liveWeapon("flintlock-pistol", { rounds: 0 })))).toBe(false);
    expect(strikeUsable(strikeOf(liveWeapon("flintlock-pistol", { rounds: 1 })))).toBe(true);
    expect(strikeUsable(strikeOf(liveWeapon("crossbow", { rounds: 0 })))).toBe(false);
    expect(strikeUsable(strikeOf(liveWeapon("crossbow", { rounds: 1 })))).toBe(true);
  });
  it("a capacity weapon with one round of five is usable; with none it is not", () => {
    expect(strikeUsable(strikeOf(liveWeapon("slide-pistol", { capacity: 5, rounds: 1 })))).toBe(true);
    expect(strikeUsable(strikeOf(liveWeapon("slide-pistol", { capacity: 5, rounds: 0 })))).toBe(false);
  });
  it("melee weapons, and weapons with no ammo model or built-in ammunition, are unchanged", () => {
    expect(strikeUsable(strikeOf(liveWeapon("longsword")))).toBe(true);
    expect(strikeUsable(strikeOf(liveWeapon("flintlock-pistol", { sys: { ammo: null } })))).toBe(true);
    expect(strikeUsable(strikeOf(liveWeapon("flintlock-pistol", { sys: { ammo: { baseType: null, builtIn: true, capacity: 1 } } })))).toBe(true);
  });
  it("an NPC melee item (no weapon group) is unchanged", () => {
    expect(strikeUsable({ type: "strike", ready: true, item: { type: "melee", slug: "jaws", system: { weaponTraits: { value: [] } } } })).toBe(true);
  });
  it("a Strike the system already marks not ready stays unusable, loaded or not", () => {
    const loaded = strikeOf(liveWeapon("flintlock-pistol", { rounds: 1 }));
    loaded.ready = false;
    expect(strikeUsable(loaded)).toBe(false);
  });
  it("is re-read each time: the round the system's Strike roll spends makes the next Strike unusable", async () => {
    const weapon = liveWeapon("flintlock-pistol", { rounds: 1 });
    const strike = strikeOf(weapon);
    expect(strikeUsable(strike)).toBe(true);
    await weapon.consumeAmmo(); // what pf2e's own check roll does after the attack
    expect(strikeUsable(strike)).toBe(false);
  });
});

describe("spendFirearmRound (for a firearm shot that is not a Strike roll)", () => {
  it("spends one round through the system's own consumeAmmo when the weapon is loaded", async () => {
    const weapon = liveWeapon("flintlock-pistol", { rounds: 2 });
    expect(await spendFirearmRound(weapon)).toBe(true);
    expect(weapon.consumeAmmo).toHaveBeenCalledTimes(1);
  });
  it("spends nothing when unloaded, and never throws", async () => {
    const empty = liveWeapon("flintlock-pistol", { rounds: 0 });
    expect(await spendFirearmRound(empty)).toBe(false);
    expect(empty.consumeAmmo).not.toHaveBeenCalled();
    const broken = liveWeapon("flintlock-pistol", { rounds: 1 });
    broken.consumeAmmo.mockRejectedValue(new Error("boom"));
    expect(await spendFirearmRound(broken)).toBe(false);
    expect(await spendFirearmRound(null)).toBe(false);
  });
});

describe("findReloadAmmo", () => {
  it("a matching, unstowed ammo stack with rounds left", () => {
    const weapon = liveWeapon("flintlock-pistol");
    const good = stackOf(3);
    const actor = { itemTypes: { ammo: [stackOf(0), ammoItem(PISTOL_ROUNDS, 4, { stowed: true }), ammoItem("bolts", 9), good], weapon: [weapon] } };
    expect(findReloadAmmo(actor, weapon)).toBe(good);
  });
  it("a spent magazine is not ammunition", () => {
    const weapon = liveWeapon("repeating-hand-crossbow");
    const spent = ammoItem("magazine-repeating-hand-crossbow", 1, { magazine: true, uses: { value: 0, max: 6 } });
    expect(findReloadAmmo({ itemTypes: { ammo: [spent], weapon: [weapon] } }, weapon)).toBeNull();
  });
  it("none when the actor carries no ammunition", () => {
    const weapon = liveWeapon("flintlock-pistol");
    expect(findReloadAmmo({ itemTypes: { ammo: [], weapon: [weapon] } }, weapon)).toBeNull();
    expect(findReloadAmmo(null, weapon)).toBeNull();
  });
});

describe("computeReloadVocabularyEntries", () => {
  it("one entry per held, unloaded, reloadable weapon: cost is the weapon's own reload", () => {
    const pistol = liveWeapon("flintlock-pistol");
    const [entry, ...rest] = entries(actorOf([pistol]));
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({ kind: "reload", itemId: pistol.id, weaponId: pistol.id, baseSlug: "reload", name: "Reload Flintlock Pistol", cost: 1 });
    expect(entry.slug).toBe("reload:flintlock-pistol");
    expect(entry.summary).toMatch(/Flintlock Pistol/);
    expect(entry.summary).toMatch(/1 action/);
  });
  it("a reload of 2 costs 2 actions and is not offered with only 1 left", () => {
    const heavy = liveWeapon("flintlock-pistol", { sys: { reload: { value: "2" } } });
    const actor = actorOf([heavy]);
    expect(entries(actor, 3)[0].cost).toBe(2);
    expect(entries(actor, 2)).toHaveLength(1);
    expect(entries(actor, 1)).toEqual([]);
    expect(entries(actor, 0)).toEqual([]);
  });
  it("a repeating weapon's magazine costs 3", () => {
    const repeater = liveWeapon("repeating-hand-crossbow");
    const actor = actorOf([repeater], [ammoItem("magazine-repeating-hand-crossbow", 2, { magazine: true })]);
    expect(entries(actor, 3)[0].cost).toBe(3);
    expect(entries(actor, 2)).toEqual([]);
  });
  it("not offered for a fully loaded weapon, a melee weapon, or a weapon that is not held", () => {
    expect(entries(actorOf([liveWeapon("flintlock-pistol", { rounds: 1 })]))).toEqual([]);
    expect(entries(actorOf([liveWeapon("longsword")]))).toEqual([]);
    expect(entries(actorOf([liveWeapon("flintlock-pistol", { carryType: "worn" })]))).toEqual([]);
    expect(entries(actorOf([liveWeapon("flintlock-pistol", { carryType: "stowed" })]))).toEqual([]);
  });
  it("not offered with no ammunition, with the wrong ammunition, or when it cannot be reloaded", () => {
    expect(entries(actorOf([liveWeapon("flintlock-pistol")], []))).toEqual([]);
    expect(entries(actorOf([liveWeapon("flintlock-pistol")], [stackOf(0)]))).toEqual([]);
    expect(entries(actorOf([liveWeapon("flintlock-pistol")], [ammoItem("bolts", 5)]))).toEqual([]);
    expect(entries(actorOf([liveWeapon("flintlock-pistol", { sys: { reload: { value: "-" } } })]))).toEqual([]);
    expect(entries(actorOf([liveWeapon("flintlock-pistol", { sys: { reload: { value: "0" } } })]))).toEqual([]);
  });
  it("a two-handed firearm held in one hand is not held properly and is not reloaded", () => {
    expect(entries(actorOf([liveWeapon("arquebus", { handsHeld: 1 })], [ammoItem("rounds-arquebus", 3)]))).toEqual([]);
    expect(entries(actorOf([liveWeapon("arquebus", { handsHeld: 2 })], [ammoItem("rounds-arquebus", 3)]))).toHaveLength(1);
  });
  it("a capacity weapon is offered until every chamber is full, one chamber per Reload", () => {
    const slideStack = [ammoItem("rounds-slide-pistol", 10)];
    expect(entries(actorOf([liveWeapon("slide-pistol", { capacity: 5, rounds: 0 })], slideStack))).toHaveLength(1);
    expect(entries(actorOf([liveWeapon("slide-pistol", { capacity: 5, rounds: 3 })], slideStack))).toHaveLength(1);
    expect(entries(actorOf([liveWeapon("slide-pistol", { capacity: 5, rounds: 5 })], slideStack))).toEqual([]);
  });
  it("a built-in or ammo-less weapon, and an NPC, are never offered a Reload", () => {
    expect(entries(actorOf([liveWeapon("flintlock-pistol", { sys: { ammo: { baseType: null, builtIn: true, capacity: 1 } } })]))).toEqual([]);
    const npc = actorOf([liveWeapon("flintlock-pistol")]);
    npc.type = "npc";
    expect(entries(npc)).toEqual([]);
    expect(entries(null)).toEqual([]);
  });
  it("two unloaded weapons give two entries the model can tell apart, even with the same slug", () => {
    const a = liveWeapon("flintlock-pistol");
    const b = liveWeapon("flintlock-pistol");
    const c = liveWeapon("hand-crossbow");
    const all = entries(actorOf([a, b, c], [stackOf(), ammoItem("bolts", 4)]));
    expect(all).toHaveLength(3);
    expect(new Set(all.map((e) => e.slug)).size).toBe(3);
    expect(all.map((e) => e.weaponId)).toEqual([a.id, b.id, c.id]);
  });
});

describe("Reload through the feat vocabulary and candidates", () => {
  const pistol = () => liveWeapon("flintlock-pistol");
  it("buildFeatVocabulary carries a reload entry (self-targeted, with its weapon)", () => {
    const weapon = pistol();
    const vocab = buildFeatVocabulary({ reloadEntries: entries(actorOf([weapon])), turnState: {} });
    expect(vocab).toEqual([
      expect.objectContaining({ type: "feat", kind: "reload", itemId: weapon.id, weaponId: weapon.id, slug: "reload:flintlock-pistol", baseSlug: "reload", name: "Reload Flintlock Pistol", cost: 1, targetId: null }),
    ]);
  });
  it("is still offered after a finisher (Reload has no attack trait)", () => {
    const vocab = buildFeatVocabulary({ reloadEntries: entries(actorOf([pistol()])), turnState: { finisherUsed: true } });
    expect(vocab).toHaveLength(1);
  });
  it("buildFeatCandidates builds one candidate per picked weapon, carrying weaponId and the base slug", () => {
    const a = pistol();
    const b = liveWeapon("hand-crossbow");
    const vocab = buildFeatVocabulary({ reloadEntries: entries(actorOf([a, b], [stackOf(), ammoItem("bolts", 3)])), turnState: {} });
    const picks = [
      { type: "feat", slug: "reload:flintlock-pistol", targetId: null, rationale: "load up" },
      { type: "feat", slug: "reload:hand-crossbow", targetId: null },
    ];
    const candidates = buildFeatCandidates({ featVocabulary: vocab, picks, opponents: [] });
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({ id: `feat:${a.id}`, type: "feat", kind: "reload", slug: "reload", weaponId: a.id, cost: 1, targetId: null });
    expect(candidates[1]).toMatchObject({ id: `feat:${b.id}`, kind: "reload", weaponId: b.id });
    expect(candidates[0].summary).toContain("load up");
  });
  it("a Reload is not a Strike for the previous-action record", () => {
    expect(lastActionTypeOf({ type: "feat", kind: "reload" })).toBe("other");
  });
});

describe("executeReload", () => {
  const candidateFor = (weapon, over = {}) => ({ type: "feat", kind: "reload", slug: "reload", itemId: weapon.id, weaponId: weapon.id, cost: 1, ...over });
  const run = (actor, candidate) => executeReload({}, { actor }, candidate);

  it("loads the weapon through the system's own attach and takes one round off the ammo stack", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const stack = stackOf(5);
    const actor = actorOf([pistol], [stack]);
    const result = await run(actor, candidateFor(pistol));
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(pistol.attach).toHaveBeenCalledTimes(1);
    expect(pistol.attach).toHaveBeenCalledWith(stack, { quantity: 1, stack: true });
    expect(stack.quantity).toBe(4);
    expect(strikeUsable(firearmStrike(pistol))).toBe(true); // now loaded
  });
  it("a capacity weapon takes one chamber per Reload and needs several", async () => {
    const slide = liveWeapon("slide-pistol", { capacity: 5, rounds: 0 });
    const stack = ammoItem("rounds-slide-pistol", 10);
    const actor = actorOf([slide], [stack]);
    for (let i = 1; i <= 5; i += 1) {
      const result = await run(actor, candidateFor(slide));
      expect(result.performed, `reload ${i}`).toBe(true);
    }
    expect(slide.attach).toHaveBeenCalledTimes(5);
    expect(stack.quantity).toBe(5);
    expect((await run(actor, candidateFor(slide))).performed).toBe(false); // every chamber is full
    expect(slide.attach).toHaveBeenCalledTimes(5);
  });
  it("aborts, spending nothing, when the weapon is already loaded", async () => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 1 });
    const actor = actorOf([pistol]);
    expect(await run(actor, candidateFor(pistol))).toEqual({ performed: false });
    expect(pistol.attach).not.toHaveBeenCalled();
  });
  it("aborts when the weapon is no longer held, or no longer on the actor", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const actor = actorOf([pistol]);
    pistol.system.equipped = { carryType: "worn", handsHeld: 0 };
    expect(await run(actor, candidateFor(pistol))).toEqual({ performed: false });
    expect(await run(actor, candidateFor(pistol, { weaponId: "gone" }))).toEqual({ performed: false });
    expect(pistol.attach).not.toHaveBeenCalled();
  });
  it("aborts when the ammunition ran out since the vocabulary was built", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const stack = stackOf(1);
    const actor = actorOf([pistol], [stack]);
    stack.quantity = 0;
    expect(await run(actor, candidateFor(pistol))).toEqual({ performed: false });
    expect(pistol.attach).not.toHaveBeenCalled();
  });
  it("aborts when the weapon's reload cost no longer matches the offered one", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const actor = actorOf([pistol]);
    expect(await run(actor, candidateFor(pistol, { cost: 2 }))).toEqual({ performed: false });
    expect(pistol.attach).not.toHaveBeenCalled();
  });
  it("a melee weapon or one that cannot be reloaded is never reloaded", async () => {
    const sword = liveWeapon("longsword");
    expect(await run(actorOf([sword]), candidateFor(sword))).toEqual({ performed: false });
    const pistol = liveWeapon("flintlock-pistol", { sys: { reload: { value: "-" } } });
    expect(await run(actorOf([pistol]), candidateFor(pistol))).toEqual({ performed: false });
  });
  it("a failing attach is not performed and does not throw", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    pistol.attach.mockRejectedValue(new Error("This item does not accept attachments"));
    expect(await run(actorOf([pistol]), candidateFor(pistol))).toEqual({ performed: false });
  });
});

describe("Reload through applyAgentDecision", () => {
  function setup(weapons, stack, actions = 3) {
    const foe = makeCombatant({ id: "orc", gx: 4, gy: 0, disposition: 1 });
    const picks = weapons.map((w) => ({ type: "feat", slug: `reload:${w.slug}`, targetId: null, rationale: "r" }));
    return gunslingerSetup({ weapons, stack, foes: [foe], picks, actionsRemaining: actions });
  }
  it("spends the reload's actions, loads the weapon, and adds no multiple attack penalty", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const { combat } = setup([pistol], [stackOf(5)]);
    await applyAgentDecision(combat, "gs", `feat:${pistol.id}`, "r");
    expect(pistol.attach).toHaveBeenCalledTimes(1);
    const ts = turnState(combat);
    expect(ts.actionsRemaining).toBe(2);
    expect(ts.mapIncrement).toBe(0);
    expect(ts.lastAction?.type).toBe("other");
    expect(ts.maneuverPicks).toBeNull(); // the loaded weapon changes what this turn's feat picks could offer
  });
  it("a weapon that was loaded since the offer is not reloaded and no action is spent", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const { combat } = setup([pistol], [stackOf(5)]);
    pistol.subitems.push(ammoItem(PISTOL_ROUNDS, 1)); // loaded by an earlier action
    await applyAgentDecision(combat, "gs", `feat:${pistol.id}`, "r");
    expect(pistol.attach).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});
