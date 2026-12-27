import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, computeTargetedActionVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #3318: Furious Finish end to end through the real sequence executors, with the REAL pack feat and effect. The Rage effect has
// the live shape (slug `effect-rage`, remainingDuration { expired, remaining } seconds).
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const featJson = pack("feats", "class", "barbarian", "level-2", "furious-finish.json");
const effectJson = pack("feat-effects", "effect-furious-finish.json");

const featItem = () => ({
  id: "ff-feat",
  slug: "furious-finish",
  name: "Furious Finish",
  uuid: "Actor.atk.Item.ff-feat",
  type: "feat",
  img: "feat.webp",
  system: { ...featJson.system, slug: "furious-finish", frequency: null },
  flags: { pf2e: { rulesSelections: {} } },
  toMessage: vi.fn(async () => {}),
  update: vi.fn(async () => {}),
});
const rage = (remaining) => ({ id: "rage1", type: "effect", slug: "effect-rage", remainingDuration: { expired: false, remaining } });

function strike({ outcome = "success" } = {}) {
  const weapon = makeWeapon({ id: "w-sw", slug: "longsword" });
  weapon.system.damage = { damageType: "slashing" };
  weapon.system.range = null;
  const s = makeStrike(weapon);
  s.totalModifier = 10;
  s.bonusSeen = [];
  for (const variant of s.variants) {
    variant.roll = vi.fn(async () => {
      game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
    });
  }
  s.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 14 }) }));
  s.critical = vi.fn(async (...a) => s.damage(...a));
  return s;
}

function setup({ remaining = 25, outcome = "success", raging = true, strikes } = {}) {
  const item = featItem();
  const foe = makeCombatant({ id: "opp", gx: 1, gy: 1, disposition: 1 });
  foe.actor.armorClass = { value: 18 };
  foe.actor.size = "med";
  foe.actor.isImmuneTo = vi.fn(() => false);
  foe.actor.conditions = [];
  foe.actor.getCondition = vi.fn(() => null);
  foe.toggleDefeated = vi.fn(async () => {});
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1, type: "character", feat: [item], actions: strikes ?? [strike({ outcome })] });
  attacker.actor.level = 4;
  attacker.actor.getActiveTokens = () => [{}];
  const effects = attacker.actor.itemTypes.effect;
  if (raging) effects.push(rage(remaining));
  let n = 0;
  attacker.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => docs.map((d) => {
    const made = { ...d, id: `made${++n}`, type: "effect", slug: "effect-furious-finish" };
    effects.push(made);
    return made;
  }));
  attacker.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    for (const id of ids) {
      const i = effects.findIndex((e) => e.id === id);
      if (i >= 0) effects.splice(i, 1);
    }
  });
  const combat = makeCombat(attacker, [foe], { picks: [{ type: "feat", slug: "furious-finish", targetId: foe.id, rationale: "r" }] });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  return { attacker, foe, combat, item, effects };
}

const foeAt = (id, distanceSquares) => ({ id, name: id, hasLineOfSight: true, distanceSquares, distanceFeet: distanceSquares * 5, tokenUuid: `Scene.s.Token.${id}`, actor: { conditions: [] } });
const vocabActor = ({ raging = true, remaining = 25, strikes = [strike()] } = {}) => ({
  type: "character",
  itemTypes: { feat: [featItem()], action: [], effect: raging ? [rage(remaining)] : [] },
  system: { actions: strikes },
  getActiveTokens: () => [{}],
});
const state = () => ({ actionsRemaining: 3, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false });

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === featJson.system.selfEffect.uuid ? { name: effectJson.name, toObject: () => structuredClone(effectJson) } : null));
});

describe("Furious Finish is offered only while raging (#3318)", () => {
  it("is offered once per enemy in reach while the Rage effect has time left, with a summary naming the bonus", () => {
    const entries = computeTargetedActionVocabularyEntries(vocabActor(), [foeAt("a", 1)], state());
    expect(entries.map((e) => [e.slug, e.targetId, e.cost, e.attack])).toEqual([["furious-finish", "a", 1, true]]);
    expect(entries[0].effectSummary).toContain("Strike a");
  });
  it("is not offered with no Rage effect, an unlimited or expired Rage, or no usable Strike", () => {
    expect(computeTargetedActionVocabularyEntries(vocabActor({ raging: false }), [foeAt("a", 1)], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ remaining: Infinity }), [foeAt("a", 1)], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ remaining: 0 }), [foeAt("a", 1)], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ strikes: [] }), [foeAt("a", 1)], state())).toEqual([]);
  });
});

describe("Furious Finish end to end (#3318)", () => {
  it("on a hit: the bonus (rounds left) is on the actor for the Strike, then Rage and the bonus effect are gone and Fatigued is applied", async () => {
    const t = setup({ remaining: 25, outcome: "success" });
    let atStrike = null;
    t.attacker.actor.system.actions[0].damage = vi.fn(async () => {
      atStrike = t.effects.map((e) => ({ slug: e.slug, bonus: e.flags?.pf2e?.rulesSelections?.bonus }));
      return { total: 7, alter: async () => ({ total: 14 }) };
    });
    await applyAgentDecision(t.combat, "atk", "feat:ff-feat:opp", "r");
    expect(t.item.toMessage).toHaveBeenCalledTimes(1);
    expect(atStrike).toEqual([{ slug: "effect-rage", bonus: undefined }, { slug: "effect-furious-finish", bonus: 5 }]);
    expect(t.effects).toEqual([]);
    expect(t.attacker.actor.increaseCondition).toHaveBeenCalledWith("fatigued");
  });
  it("on a miss: Rage still ends and Fatigued still applies", async () => {
    const t = setup({ remaining: 25, outcome: "failure" });
    await applyAgentDecision(t.combat, "atk", "feat:ff-feat:opp", "r");
    expect(t.effects).toEqual([]);
    expect(t.attacker.actor.increaseCondition).toHaveBeenCalledWith("fatigued");
  });
  it("60 seconds left gives +10, 6 seconds gives +1", async () => {
    for (const [seconds, bonus] of [[60, 10], [6, 1]]) {
      const t = setup({ remaining: seconds });
      await applyAgentDecision(t.combat, "atk", "feat:ff-feat:opp", "r");
      const made = t.attacker.actor.createEmbeddedDocuments.mock.calls[0][1][0];
      expect(made.flags.pf2e.rulesSelections.bonus, `${seconds}s`).toBe(bonus);
    }
  });
  it("not raging at execution (the Rage ended since the offer): nothing is applied, nothing is spent", async () => {
    const t = setup({ raging: false });
    await applyAgentDecision(t.combat, "atk", "feat:ff-feat:opp", "r");
    expect(t.attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(t.attacker.actor.increaseCondition).not.toHaveBeenCalled();
    expect(t.item.toMessage).not.toHaveBeenCalled();
  });
});
