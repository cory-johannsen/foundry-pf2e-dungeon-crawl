// tests/basic-save-reactions-spell-executors.test.mjs
// #4328 group A: the wired applyBasicSaveDamage callers in the spell executors, driven through their REAL executors on the live shapes (a Combat with getFlag, Combatants
// that know their Combat, unlinked tokens with a disposition and a synthetic actor, `actor.saves[...].roll`). Each row asserts the damaged creature's reaction is asked once
// with that attacker and target and the damage lands once; an area executor also shows a same-side target staying plain.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "../scripts/dungeon-combat.mjs"; // registers the combat seams applyBasicSaveDamage reaches
import { applyErosionAuraTurnStart, rollSharedDamageAndSaves, executePointAreaSave, executeConstrictLike, executeLastActionFollowUp, castChainSpellAndApplySaves, castDualAreaAndApplyMarked, castTargetCountSpellAndApplyMarked, applyNpcNearbyCreature } from "../scripts/combat-spell-executors.mjs";
import { applySpellshapeEffects } from "../scripts/combat-strike-executors.mjs";
import { applySaveSpellOutcomeMarked, castAreaSpellAndApplySavesMarked } from "../scripts/combat-npc-abilities.mjs";
import { makeReactionWorld, installReactionSpies, uninstallReactionSpies, expectOfferedOnce, expectPlainOnce } from "./helpers/basic-save-reaction-world.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

export const COVERS = [
  "combat-spell-executors.mjs 5",
  "combat-spell-executors.mjs 6",
  "combat-spell-executors.mjs 7",
  "combat-spell-executors.mjs 8",
  "combat-spell-executors.mjs 9",
  "combat-spell-executors.mjs 10",
  "combat-spell-executors.mjs 11",
  "combat-spell-executors.mjs 12",
  "combat-spell-executors.mjs 14",
  "combat-strike-executors.mjs 2",
  "combat-npc-abilities.mjs 1",
  "combat-npc-abilities.mjs 2",
];

class DamageRoll {
  constructor(formula) { this.formula = formula; this.total = 9; this.instances = []; this.options = {}; }
  async evaluate() { return this; }
  async toMessage() {}
  async alter(mult) { const r = new DamageRoll(this.formula); r.total = Math.floor(this.total * mult); return r; }
}
/** An actor that can roll a save and answers with the given PF2e degreeOfSuccess (1 = failure). */
const OUTCOMES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const withSaves = (c, degree = 1) => {
  // live: the system posts a saving-throw chat message carrying the outcome; rollSaveWithReactions reads it from the last message
  const roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: OUTCOMES[degree] } } } }); return { degreeOfSuccess: degree, total: 10, dice: [{ total: 10 }] }; });
  c.actor.saves = { reflex: { roll, dc: { value: 20 }, mod: 5 }, fortitude: { roll, dc: { value: 20 }, mod: 5 }, will: { roll, dc: { value: 20 }, mod: 5 } };
  return c;
};

/** The combat reads as a module combat (a dungeon slot flag), the way the live encounter does. */
const asModuleCombat = (combat, flags = {}) => { combat.getFlag = (_m, k) => (k === "dungeonSlot" ? 1 : flags[k]); return combat; };

const moveTo = (c, gx, gy = 0) => { c.token.x = gx * 100; c.token.y = gy * 100; return c; };
const item = (over = {}) => ({ id: "it1", name: "Test Ability", slug: "test-ability", system: { traits: { value: [] }, description: { value: "" } }, ...over });
const others = (w, ...ids) => ids.map((id) => w[id]);

/** The caster's real spellcasting shape: an entry (id, statistic.dc, cast) holding a spell (id, system, rollDamage returning a roll with alter). */
function giveSpell(c, spellOver = {}) {
  const spell = { id: "spell1", name: "Test Burst", slug: "test-burst", system: { damage: { d1: { type: "fire" } }, traits: { value: [] }, description: { value: "" }, area: { type: "burst", value: 20 } }, rollDamage: vi.fn(async () => new DamageRoll("2d6[fire]")), ...spellOver };
  const entry = { id: "entry1", statistic: { dc: { value: 20 } }, cast: vi.fn(async () => {}), spells: { contents: [spell] } };
  c.actor.spellcasting = { contents: [entry] };
  globalThis.game.user.update = vi.fn(async () => {});
  return { spell, entry };
}

let spies;
beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.foundry.utils.escapeHTML = (s) => s;
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.ChatMessage.getSpeaker = () => ({});
  spies = installReactionSpies();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { uninstallReactionSpies(); vi.restoreAllMocks(); });

const EROSION_HTML = "<p>120 feet.</p>\n<p>The guthallath erodes away the physical integrity of all around it. Creatures and objects in the emanation other than the guthallath have their Hardness and resistances reduced by 10 and must attempt a @Check[fortitude|dc:39|basic] save, taking @Damage[6d6[bludgeoning]] damage on a failed save.</p>";

describe("group A: combat-spell-executors.mjs", () => {
  it("row 5 applyErosionAuraTurnStart: the aura bearer's damage offers the opposing creature's reaction once", async () => {
    const w = makeReactionWorld();
    w.attacker.actor.itemTypes = { action: [{ name: "Erosion Aura", system: { description: { value: EROSION_HTML }, traits: { value: ["aura"] } } }] };
    withSaves(w.defender);
    asModuleCombat(w.combat);
    w.combat.combatant = w.defender;
    await applyErosionAuraTurnStart(w.combat);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.defender.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });
  it("applyErosionAuraTurnStart: a troop starting its turn in the aura saves once per segment inside the emanation, not once for the troop (#4393)", async () => {
    const { troopCombatant } = await import("./helpers/troop-fixture.mjs");
    const w = makeReactionWorld();
    w.attacker.actor.itemTypes = { action: [{ name: "Erosion Aura", system: { description: { value: EROSION_HTML }, traits: { value: ["aura"] } } }] };
    const t = troopCombatant("tr", [[1, 0], [2, 0], [40, 0]], { size: 1, disposition: 1 });
    for (const a of t.actors) { const roll = a.saves.fortitude.roll; a.saves.fortitude.mod = 5; a.saves.fortitude.roll = vi.fn(async (...x) => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); return roll(...x); }); }
    w.combat.combatants = [...Array.from(w.combat.combatants), t.combatant];
    t.combatant.combat = w.combat;
    w.combat.scene.tokens = t.tokens;
    asModuleCombat(w.combat);
    w.combat.combatant = t.combatant;
    await applyErosionAuraTurnStart(w.combat);
    const rolled = t.actors.map((a) => a.saves.fortitude.roll.mock.calls.length);
    expect(rolled).toEqual([1, 1, 0]); // the two segments in the 120-foot emanation roll, the segment 40 squares away does not
  });
  it("row 5 applyErosionAuraTurnStart: a same-side creature in the aura is damaged plainly", async () => {
    const w = makeReactionWorld({ sameSide: true });
    w.attacker.actor.itemTypes = { action: [{ name: "Erosion Aura", system: { description: { value: EROSION_HTML }, traits: { value: ["aura"] } } }] };
    withSaves(w.defender);
    asModuleCombat(w.combat);
    w.combat.combatant = w.defender;
    await applyErosionAuraTurnStart(w.combat);
    expectPlainOnce(spies, { target: w.defender });
  });

  it("row 6 rollSharedDamageAndSaves: a mover's shared roll offers the opposing victim its reaction once, the same-side victim is plain", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); withSaves(w.ally);
    const out = await rollSharedDamageAndSaves(w.combat, w.attacker, [w.defender, w.ally], { parts: [{ formula: "2d6", type: "fire" }], save: "reflex", dc: 20, flavor: "burns" });
    expect(out.results, JSON.stringify(out.lines)).toHaveLength(2);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });

  it("row 6 rollSharedDamageAndSaves: two troop segment views share the combatant's id, each result names the very view that rolled (#4393)", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); withSaves(w.ally);
    const seg2 = { ...w.ally, id: w.defender.id, name: w.defender.name }; // a second view of the SAME combatant, its own actor
    const out = await rollSharedDamageAndSaves(w.combat, w.attacker, [w.defender, seg2], { parts: [{ formula: "2d6", type: "fire" }], save: "reflex", dc: 20, flavor: "burns" });
    expect(out.results).toHaveLength(2);
    expect(out.results[0].target).toBe(w.defender);
    expect(out.results[1].target).toBe(seg2);
    expect(seg2.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });

  it("row 7 executePointAreaSave: a burst offers the opposing creature its reaction once, the same-side creature in it is plain", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); withSaves(w.ally);
    moveTo(w.attacker, 9); moveTo(w.reactor, 9, 5); moveTo(w.defender, 1, 0); moveTo(w.ally, 1, 1);
    const out = await executePointAreaSave(w.combat, w.attacker, item(), { center: { x: 150, y: 100 }, shape: "burst", feet: 15, formula: "2d6", save: "reflex", dc: 20, damageType: "fire", exclude: ["attacker", "reactor"] });
    expect(out.results.map((r) => r.targetId).sort()).toEqual(["ally", "defender"]);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });

  it("row 8 executeConstrictLike: Constrict offers the grabbed creature its reaction once", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender);
    const out = await executeConstrictLike(w.combat, w.attacker, item({ name: "Constrict" }), { params: { save: "fortitude", dc: 20, damage: "2d6[bludgeoning]" } }, w.defender);
    expect(out.results[0].targetId).toBe("defender");
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
  });

  it("row 9 executeLastActionFollowUp: the creature adjacent to the struck target is offered its reaction once, an adjacent same-side creature is plain", async () => {
    const w = makeReactionWorld();
    const struck = w.reactor; // the Strike's target, on the defender's side
    withSaves(w.defender); withSaves(w.ally); withSaves(struck);
    moveTo(w.attacker, 9); moveTo(struck, 5, 5); moveTo(w.defender, 6, 5); moveTo(w.ally, 4, 5);
    const out = await executeLastActionFollowUp(w.combat, w.attacker, item({ name: "Spreading Flames" }), { params: { targetMode: "adjacent", damage: "2d6[fire]", save: "reflex", dc: 20 } }, struck);
    expect(out.results.map((r) => r.targetId).sort()).toEqual(["ally", "defender"]);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });

  it("row 10 castChainSpellAndApplySaves: a chain spell's first target is offered its reaction once, a same-side link is plain", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); withSaves(w.ally);
    giveSpell(w.attacker, { name: "Chain Lightning" });
    const out = await castChainSpellAndApplySaves(w.attacker, [w.defender, w.ally], "spell1", "entry1", "reflex");
    expect(out.map((o) => o.targetId)).toEqual(["defender", "ally"]);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });

  it("row 11 castDualAreaAndApplyMarked: a dual-area spell's harmed creature is offered its reaction once, a same-side one is plain", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); withSaves(w.ally);
    giveSpell(w.attacker, { name: "Divine Wrath" });
    const out = await castDualAreaAndApplyMarked(w.attacker, [w.defender, w.ally], [], "spell1", "entry1", "reflex", {});
    expect(out.map((o) => o.targetId)).toEqual(["defender", "ally"]);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });

  it("row 12 castTargetCountSpellAndApplyMarked: a target-count spell's save target is offered its reaction once, a same-side one is plain", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); withSaves(w.ally);
    giveSpell(w.attacker, { name: "Spiritual Weapon" });
    const out = await castTargetCountSpellAndApplyMarked(w.attacker, [w.defender, w.ally], "spell1", "entry1", "reflex");
    expect(out.map((o) => o.targetId)).toEqual(["defender", "ally"]);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });

  it("row 14 applyNpcNearbyCreature: the rider's basic-save damage offers the picked opposing creature its reaction once; a same-side pick is plain", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); withSaves(w.ally);
    const entry = { rider: { kind: "basicSaveDamage", save: "fortitude", dc: 20, formula: "2d6", damageType: "fire" } };
    const out = await applyNpcNearbyCreature(w.combat, w.attacker, item({ name: "Volcanic Purge" }), { entry, hit: { id: "defender", matchedBy: "trait" }, count: 1 });
    expect(out.performed).toBe(true);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    await applyNpcNearbyCreature(w.combat, w.attacker, item({ name: "Volcanic Purge" }), { entry, hit: { id: "ally", matchedBy: "trait" }, count: 1 });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });
});

describe("group A: combat-strike-executors.mjs and combat-npc-abilities.mjs", () => {
  it("combat-strike-executors.mjs 2 applySpellshapeEffects: a spellshape's extra damage instance offers the opposing target its reaction once, a same-side target is plain", async () => {
    const w = makeReactionWorld();
    const spell = { id: "spell1", name: "Test Burst", system: { traits: { value: [] }, description: { value: "" } } };
    const cast = { label: "Widen", extraDamage: [{ dice: "1d6", damageType: "fire" }] };
    await applySpellshapeEffects({ cast, combatant: w.attacker, target: w.defender, spell, outcome: "failure", kind: "save" });
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    await applySpellshapeEffects({ cast, combatant: w.attacker, target: w.ally, spell, outcome: "failure", kind: "save" });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });

  it("combat-npc-abilities.mjs 1 applySaveSpellOutcomeMarked: an NPC's single-target save spell offers the target its reaction once", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender);
    const { spell, entry } = giveSpell(w.attacker, { name: "Fireball" });
    const outcome = await applySaveSpellOutcomeMarked(w.attacker, w.defender, spell, entry, "reflex");
    expect(outcome).toBe("failure");
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
  });

  it("combat-npc-abilities.mjs 2 castAreaSpellAndApplySavesMarked: an NPC's area spell offers the opposing target its reaction once, a same-side target is plain", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); withSaves(w.ally);
    giveSpell(w.attacker, { name: "Fireball" });
    const out = await castAreaSpellAndApplySavesMarked(w.attacker, [w.defender, w.ally], "spell1", "entry1", "reflex", {});
    expect(out.map((o) => o.targetId)).toEqual(["defender", "ally"]);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });
});

describe("group A mutation check: with the offer suppressed the group's assertion FAILS (a vacuous table test is caught)", () => {
  // The test-side seam: with no reaction core installed the helper takes its plain path, which is what a funnel that stopped offering would do; the source is untouched.
  const suppressed = () => { uninstallReactionSpies(); };
  it("applyErosionAuraTurnStart", async () => {
    const w = makeReactionWorld();
    w.attacker.actor.itemTypes = { action: [{ name: "Erosion Aura", system: { description: { value: EROSION_HTML }, traits: { value: ["aura"] } } }] };
    withSaves(w.defender); asModuleCombat(w.combat); w.combat.combatant = w.defender;
    suppressed();
    await applyErosionAuraTurnStart(w.combat);
    expect(w.defender.actor.applyDamage).toHaveBeenCalledTimes(1); // the damage still lands
    expect(() => expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender })).toThrow();
  });
  it("castChainSpellAndApplySaves", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender); giveSpell(w.attacker);
    suppressed();
    await castChainSpellAndApplySaves(w.attacker, [w.defender], "spell1", "entry1", "reflex");
    expect(w.defender.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(() => expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender })).toThrow();
  });
  it("executeConstrictLike", async () => {
    const w = makeReactionWorld();
    withSaves(w.defender);
    suppressed();
    await executeConstrictLike(w.combat, w.attacker, item(), { params: { save: "fortitude", dc: 20, damage: "2d6[bludgeoning]" } }, w.defender);
    expect(w.defender.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(() => expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender })).toThrow();
  });
  it("applySpellshapeEffects", async () => {
    const w = makeReactionWorld();
    suppressed();
    await applySpellshapeEffects({ cast: { label: "Widen", extraDamage: [{ dice: "1d6", damageType: "fire" }] }, combatant: w.attacker, target: w.defender, spell: { id: "s", system: { traits: { value: [] }, description: { value: "" } } }, outcome: "failure", kind: "save" });
    expect(w.defender.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(() => expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender })).toThrow();
  });
});
