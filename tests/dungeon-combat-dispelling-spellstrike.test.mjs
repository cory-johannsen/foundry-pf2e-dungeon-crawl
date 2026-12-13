import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, computeSpellstrikeVocabularyEntries, executeSpellstrike } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";

// #2226: Dispelling Spellstrike (pf2e 8.7.2 level 16 Magus feat, 3 actions) through the real executor: a hit also counteracts one spell
// effect on the target at rank ceil(level / 2); the effect is removed only when counteracted. The effect has the live shape (derived
// `remainingDuration`, the `origin` getter with a spellcasting Collection, a uuid-string origin actor).

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(formula) { this.formula = formula; } async evaluate() { this.total = 7; return this; } }];
  globalThis.ChatMessage.create = vi.fn(async () => {});
});

const asFoe = (c, d = 1) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: d, distanceFeet: d * 5, token: c.token, actor: c.actor });
const effect = ({ name = "Haste", rank = 3, dc = 20, del = vi.fn(async () => {}) } = {}) => ({
  name, delete: del,
  system: { rank: { value: rank }, context: { origin: { actor: "Actor.caster", spellcasting: { id: "sc1" }, rollOptions: ["item:type:spell"] } } },
  remainingDuration: { remaining: 600 },
  get origin() { return { spellcasting: { contents: [{ id: "sc1", statistic: { dc: { value: dc } } }], get: () => ({ statistic: { dc: { value: dc } } }) } }; },
});

function dispel({ level = 16, outcome = "success", die = 0.95, eff = effect(), mod = 18, effects = [eff] } = {}) {
  const strike = scriptedStrike("longsword", [outcome]);
  const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
  orc.actor.uuid = "Actor.orc";
  orc.actor.itemTypes.effect = effects;
  const spell = spellDoc("ray-of-frost", { rank: 2 });
  const base = magusSetup({ strikes: [strike], spells: [spell], foes: [orc], picks: [], feats: [real("dispelling-spellstrike")] });
  base.magus.actor.system.details = { level: { value: level } };
  base.magus.actor.uuid = "Actor.mag";
  base.entry.counteraction = { check: { mod } };
  vi.spyOn(Math, "random").mockReturnValue(die);
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, [asFoe(orc)], 3, {
    featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === "spellstrike:dispelling-spellstrike");
  const ts = base.combat.getFlag(MODULE, "agentTurnState");
  ts.actionsRemaining = 3;
  if (entry) ts.maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const id = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  const candidate = entry && { type: "feat", kind: "spellstrike", slug: entry.baseSlug, itemId: entry.itemId, cost: 3, targetId: "orc", weaponSlug: "longsword", spellId: entry.spellId, entryId: "e1", spellRank: 2 };
  return { ...base, strike, spell, orc, entry, id, candidate, eff };
}

describe("Dispelling Spellstrike execution", () => {
  it("is offered against a target carrying a spell effect and the cast is the Spellstrike's", async () => {
    const t = dispel();
    expect(t.entry).toBeTruthy();
    expect(t.entry.cost).toBe(3);
  });
  it("a hit that counteracts removes the effect once, with a card line naming the roll against the DC", async () => {
    const t = dispel(); // d20 = 20, +18 = 38 vs DC 20; rank 8 vs Haste's rank 3
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(t.eff.delete).toHaveBeenCalledTimes(1);
    expect(result.results.map((r) => r.text).join("\n")).toMatch(/Dispelling Spellstrike.*Haste.*38 vs DC 20.*dispelled/);
  });
  it("a critical hit counteracts once", async () => {
    const t = dispel({ outcome: "criticalSuccess" });
    await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(t.eff.delete).toHaveBeenCalledTimes(1);
  });
  it("the counteract rank is ceil(level / 2): on a success level 16 (rank 8) cannot counteract a rank 10 effect, level 17 (rank 9) can", async () => {
    // a success counteracts up to 1 rank above: rank 8 reaches 9, rank 9 reaches 10 (15 + 18 = 33 vs DC 30 is a plain success)
    const high = dispel({ level: 16, eff: effect({ rank: 10, dc: 30 }), die: 0.7 });
    await executeSpellstrike(high.combat, high.magus, high.candidate);
    expect(high.eff.delete).not.toHaveBeenCalled();
    const reach = dispel({ level: 17, eff: effect({ rank: 10, dc: 30 }), die: 0.7 });
    await executeSpellstrike(reach.combat, reach.magus, reach.candidate);
    expect(reach.eff.delete).toHaveBeenCalledTimes(1);
  });
  it("a failed counteract leaves the effect and says it holds", async () => {
    const t = dispel({ die: 0, mod: 0, eff: effect({ dc: 30 }) }); // 1 + 0 vs 30: a critical failure
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(t.eff.delete).not.toHaveBeenCalled();
    expect(result.results.map((r) => r.text).join("\n")).toMatch(/Haste holds/);
  });
  it("a miss or a critical failure does no counteract", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const t = dispel({ outcome });
      const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
      expect(result.performed).toBe(true);
      expect(t.eff.delete).not.toHaveBeenCalled();
      expect(result.results.map((r) => r.text).join("\n")).not.toMatch(/Dispelling/);
    }
  });
  it("an effect that ended during the Strike gives 'nothing to counteract' and no removal", async () => {
    const t = dispel();
    t.strike.variants.forEach((v) => { const orig = v.roll; v.roll = vi.fn(async (...a) => { t.orc.actor.itemTypes.effect = []; return orig(...a); }); });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(t.eff.delete).not.toHaveBeenCalled();
    expect(result.gmNote).toMatch(/nothing to counteract/);
  });
  it("a delete failure is reported on the card and never thrown", async () => {
    const t = dispel({ eff: effect({ del: vi.fn(async () => { throw new Error("locked"); }) }) });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(result.results.map((r) => r.text).join("\n")).toMatch(/removing it failed \(locked\)/);
  });
  it("through the decision path, an effect an ally of the Magus applied is not counteracted (the pick no longer rebuilds)", async () => {
    const ally = effect({ name: "Ally Haste" });
    ally.system.context.origin.actor = "Actor.ally";
    const t = dispel({ eff: ally });
    const friend = targetFixture({ id: "friend", gx: 0, gy: 1 });
    friend.token.disposition = t.magus.token.disposition;
    friend.actor.uuid = "Actor.ally";
    t.combat.combatants.push(friend);
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
    expect(ally.delete).not.toHaveBeenCalled();
  });
  it("the Spellstrike itself is as before: one cast, the charge spent", async () => {
    const t = dispel();
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(false);
    expect(t.eff.delete).toHaveBeenCalledTimes(1);
    expect(turnState(t.combat).mapIncrement).toBe(2);
  });
});
