// #1117: point-spending mythic feats -- the vocabulary (one candidate per
// affordable spend level), literal-id validation and applyAgentDecision's
// spend-before-effect / refund-on-failure execution. The feats here are
// FIXTURE slugs (the shipped allowlist is empty until the owner approves
// real slugs); the text uses the closed phrases tools/audit-archetype-feats
// parses (feat-action-allowlist.mjs parseMythicSpend).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  applyAgentDecision,
  computeTargetedActionVocabularyEntries,
  getPendingAgentTurn,
} from "../scripts/dungeon-combat.mjs";
import { ARCHETYPE_MYTHIC_ALLOWLIST, MYTHIC_FEAT_META } from "../scripts/feat-action-allowlist.mjs";
import { resetMythicRefunds } from "../scripts/mythic-points.mjs";
import { afterCandidateRebuild } from "./helpers/after-candidate-rebuild.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const SLUG = "test-mythic-strike";
const RIDER = "Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.";
const BASE_TEXT = `<p>Spend a Mythic Point. ${RIDER}</p>`;
const EXTRA_TEXT = `<p>Spend a Mythic Point. ${RIDER} You can spend one or more additional Mythic Points, each adds one extra die of weapon damage.</p>`;

function featItem({ id = "mf1", slug = SLUG, description = EXTRA_TEXT } = {}) {
  return {
    id,
    slug,
    name: "Test Mythic Strike",
    uuid: `Actor.atk.Item.${id}`,
    type: "feat",
    img: "feat.webp",
    system: {
      actionType: { value: "action" },
      actions: { value: 1 },
      traits: { value: ["mythic"] },
      frequency: null,
      selfEffect: null,
      rules: [],
      description: { value: description },
    },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
}

function strike(slug = "longsword", { outcome = "success" } = {}) {
  const weapon = makeWeapon({ id: `w-${slug}`, slug });
  weapon.system.damage = { damageType: "slashing" };
  const s = makeStrike(weapon);
  s.totalModifier = 10;
  for (const variant of s.variants) {
    variant.roll = vi.fn(async () => {
      game.messages.contents.push({
        flags: { pf2e: { context: { outcome } } },
        rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }],
      });
    });
  }
  s.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 14 }) }));
  s.critical = vi.fn(async (...a) => s.damage(...a));
  return s;
}

function mythicActor(actor, { value = 3, max = 3, update } = {}) {
  actor.system.resources = { mythicPoints: { value, max } };
  actor.update =
    update ??
    vi.fn(async (patch) => {
      actor.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
    });
  return actor;
}

function opponent(id, gx) {
  const c = makeCombatant({ id, gx, gy: 0, disposition: 1 });
  c.actor.conditions = [];
  c.actor.getCondition = () => null;
  c.actor.increaseCondition = vi.fn(async () => {});
  c.actor.decreaseCondition = vi.fn(async () => {});
  c.actor.armorClass = { value: 18 };
  c.actor.size = "med";
  c.toggleDefeated = vi.fn(async () => {});
  c.actor.applyDamage = vi.fn(async () => {
    c.actor.system.attributes.hp.value -= 7;
  });
  c.actor.isImmuneTo = vi.fn(() => false);
  return c;
}

function setup({ item = featItem(), points = { value: 3, max: 3 }, type = "character", strikes = [strike()], picks, update } = {}) {
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type, feat: [item], actions: strikes });
  attacker.actor.getActiveTokens = () => [{}];
  attacker.actor.level = 5;
  attacker.actor.createEmbeddedDocuments = vi.fn(async (_t, [src]) => [{ id: "new-effect", ...src }]);
  attacker.actor.deleteEmbeddedDocuments = vi.fn(async () => []);
  if (points) mythicActor(attacker.actor, { ...points, update });
  const foe = opponent("opp", 1);
  const combat = makeCombat(attacker, [foe], {
    picks: picks ?? [{ type: "feat", slug: `${item.slug}:spend1`, targetId: foe.id, rationale: "r" }],
  });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  return { attacker, foe, combat, item };
}

beforeEach(() => {
  installGlobals();
  resetMythicRefunds();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG.PF2E.effectTraits = { ...globalThis.CONFIG.PF2E.effectTraits, visual: "Visual", auditory: "Auditory" };
  ARCHETYPE_MYTHIC_ALLOWLIST.add(SLUG);
  MYTHIC_FEAT_META[SLUG] = { mythicCost: 1, extraSpend: { max: 2, per: "weaponDamageDie" } };
});
afterEach(() => {
  ARCHETYPE_MYTHIC_ALLOWLIST.delete(SLUG);
  delete MYTHIC_FEAT_META[SLUG];
});

const foeAt = (id, distanceSquares) => ({
  id,
  name: id,
  hasLineOfSight: true,
  distanceSquares,
  distanceFeet: distanceSquares * 5,
  tokenUuid: `Scene.s.Token.${id}`,
  actor: { conditions: [] },
});
const vocabActor = ({ points = { value: 3, max: 3 }, type = "character", feats = [featItem({ description: EXTRA_TEXT })] } = {}) => {
  const a = { type, itemTypes: { feat: feats, action: [], effect: [] }, system: { actions: [strike()] }, getActiveTokens: () => [{}] };
  if (points) a.system.resources = { mythicPoints: points };
  return a;
};
const state = () => ({ actionsRemaining: 3, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false });

describe("mythic feat vocabulary (#1117)", () => {
  it("offers one entry per affordable spend level, with summaries naming the points", () => {
    const entries = computeTargetedActionVocabularyEntries(vocabActor(), [foeAt("near", 1)], state());
    expect(entries.map((e) => [e.slug, e.mythicSpend, e.baseSlug])).toEqual([
      [`${SLUG}:spend1`, 1, SLUG],
      [`${SLUG}:spend2`, 2, SLUG],
      [`${SLUG}:spend3`, 3, SLUG],
    ]);
    expect(entries[0].effectSummary).toBe("1 Mythic Point: melee Strike near; hit+damage: frightened 1, crit: frightened 2");
    expect(entries[1].effectSummary).toBe("2 Mythic Points: melee Strike near; hit+damage: frightened 1, crit: frightened 2; +1 extra weapon damage die");
    expect(entries[2].effectSummary).toContain("+2 extra weapon damage dice");
    expect(entries.every((e) => e.cost === 1 && e.attack === true && e.itemId === "mf1")).toBe(true);
  });

  it("offers only the levels the actor can afford, none at zero points", () => {
    expect(computeTargetedActionVocabularyEntries(vocabActor({ points: { value: 2, max: 3 } }), [foeAt("n", 1)], state()).map((e) => e.mythicSpend)).toEqual([1, 2]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ points: { value: 0, max: 3 } }), [foeAt("n", 1)], state())).toEqual([]);
  });

  it("never offers mythic candidates to an NPC, a non-mythic character (max 0), or an actor with no resource", () => {
    expect(computeTargetedActionVocabularyEntries(vocabActor({ type: "npc" }), [foeAt("n", 1)], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ points: { value: 0, max: 0 } }), [foeAt("n", 1)], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ points: null }), [foeAt("n", 1)], state())).toEqual([]);
  });

  it("a cost-only feat (no extraSpend) has exactly one level", () => {
    MYTHIC_FEAT_META[SLUG] = { mythicCost: 1 };
    const entries = computeTargetedActionVocabularyEntries(vocabActor({ feats: [featItem({ description: BASE_TEXT })] }), [foeAt("n", 1)], state());
    expect(entries.map((e) => e.mythicSpend)).toEqual([1]);
    expect(entries[0].effectSummary.startsWith("1 Mythic Point: ")).toBe(true);
  });

  it("metadata that disagrees with the feat text (extra spend the text does not grant, or a different cost) is not offered", () => {
    expect(computeTargetedActionVocabularyEntries(vocabActor({ feats: [featItem({ description: BASE_TEXT })] }), [foeAt("n", 1)], state())).toEqual([]);
    MYTHIC_FEAT_META[SLUG] = { mythicCost: 2, extraSpend: { max: 1, per: "weaponDamageDie" } };
    expect(computeTargetedActionVocabularyEntries(vocabActor(), [foeAt("n", 1)], state())).toEqual([]);
  });

  it("a point-referencing feat that is not allowlisted with metadata stays not offered (#998 regression)", () => {
    delete MYTHIC_FEAT_META[SLUG];
    expect(computeTargetedActionVocabularyEntries(vocabActor(), [foeAt("n", 1)], state())).toEqual([]);
    MYTHIC_FEAT_META[SLUG] = { mythicCost: 1 };
    ARCHETYPE_MYTHIC_ALLOWLIST.delete(SLUG);
    expect(computeTargetedActionVocabularyEntries(vocabActor(), [foeAt("n", 1)], state())).toEqual([]);
  });

  it("regression: a non-mythic class feat's entries carry no mythic fields", () => {
    const fighterFeat = { ...featItem({ id: "ff", slug: "plain", description: `<p>${RIDER}</p>` }) };
    fighterFeat.system.traits.value = ["fighter"];
    const [entry] = computeTargetedActionVocabularyEntries(vocabActor({ points: null, feats: [fighterFeat] }), [foeAt("n", 1)], state());
    expect(entry).toEqual({
      itemId: "ff",
      slug: "plain",
      name: "Test Mythic Strike",
      cost: 1,
      targetId: "n",
      traits: [],
      attack: true,
      effectSummary: "melee Strike n; hit+damage: frightened 1, crit: frightened 2",
    });
  });
});

describe("mythic feat candidates (#1117)", () => {
  it("builds one candidate per spend level with ids feat:<itemId>:<target>:spend<k> and summaries naming the points", async () => {
    const { combat } = setup({
      item: featItem(),
      picks: [1, 2, 3].map((k) => ({ type: "feat", slug: `${SLUG}:spend${k}`, targetId: "opp", rationale: "r" })),
    });
    const pending = await getPendingAgentTurn(combat);
    const feats = pending.candidates.filter((c) => c.type === "feat");
    expect(feats.map((c) => c.id)).toEqual(["feat:mf1:opp:spend1", "feat:mf1:opp:spend2", "feat:mf1:opp:spend3"]);
    expect(feats.map((c) => c.mythicSpend)).toEqual([1, 2, 3]);
    expect(feats[1].summary).toContain("Test Mythic Strike (2 Mythic Points: melee Strike opp");
    expect(feats[0].slug).toBe(SLUG);
  });

  it("a forged level (not offered) is not a candidate", async () => {
    MYTHIC_FEAT_META[SLUG] = { mythicCost: 1 };
    const { combat } = setup({ item: featItem({ description: BASE_TEXT }), picks: [{ type: "feat", slug: `${SLUG}:spend3`, targetId: "opp", rationale: "r" }] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.some((c) => c.type === "feat")).toBe(false);
    // the offered level itself is still a candidate for the same feat
    const ok = setup({ item: featItem({ description: BASE_TEXT }) });
    expect((await getPendingAgentTurn(ok.combat)).candidates.some((c) => c.id === "feat:mf1:opp:spend1")).toBe(true);
  });
});

describe("mythic feat execution (#1117)", () => {
  it("spends the points BEFORE the effect, reports before/after, and spends the action", async () => {
    const sword = strike();
    const { attacker, foe, combat } = setup({ strikes: [sword] });
    await applyAgentDecision(combat, "atk", "feat:mf1:opp:spend1", "r");
    expect(attacker.actor.update).toHaveBeenCalledWith({ "system.resources.mythicPoints.value": 2 });
    expect(attacker.actor.update.mock.invocationCallOrder[0]).toBeLessThan(sword.variants[0].roll.mock.invocationCallOrder[0]);
    expect(foe.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 1 });
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2, mapIncrement: 1 });
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record).toMatchObject({ type: "feat", kind: "targetedAction", mythicSpent: 1, mythicBefore: 3, mythicAfter: 2 });
  });

  it("a feat that spends nothing leaves the record without mythic fields", async () => {
    const plain = featItem({ id: "pl", slug: "plain-strike", description: `<p>${RIDER}</p>` });
    plain.system.traits.value = ["fighter"];
    const { combat } = setup({ item: plain, points: null, picks: [{ type: "feat", slug: "plain-strike", targetId: "opp", rationale: "r" }] });
    await applyAgentDecision(combat, "atk", "feat:pl:opp", "r");
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record).not.toHaveProperty("mythicSpent");
  });

  it("reports { spent, before, after } in the executor's result descriptor", async () => {
    const { combat } = setup();
    const { executeTargetedActionFeat } = await import("../scripts/dungeon-combat.mjs");
    const pending = await getPendingAgentTurn(combat);
    const candidate = pending.candidates.find((c) => c.id === "feat:mf1:opp:spend1");
    const result = await executeTargetedActionFeat(combat, combat.combatant, candidate);
    expect(result).toMatchObject({ performed: true, mythic: { spent: 1, before: 3, after: 2 } });
  });

  it("applies the extra-spend units as extra weapon damage dice through a temporary effect, removed after the Strike", async () => {
    const sword = strike();
    const { attacker, combat } = setup({ item: featItem(), strikes: [sword], picks: [{ type: "feat", slug: `${SLUG}:spend3`, targetId: "opp", rationale: "r" }] });
    await applyAgentDecision(combat, "atk", "feat:mf1:opp:spend3", "r");
    expect(attacker.actor.system.resources.mythicPoints.value).toBe(0);
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules).toEqual([expect.objectContaining({ key: "DamageDice", selector: ["strike-damage"], diceNumber: 2 })]);
    expect(source.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["new-effect"]);
    expect(attacker.actor.createEmbeddedDocuments.mock.invocationCallOrder[0]).toBeLessThan(sword.variants[0].roll.mock.invocationCallOrder[0]);
    expect(attacker.actor.deleteEmbeddedDocuments.mock.invocationCallOrder[0]).toBeGreaterThan(sword.variants[0].roll.mock.invocationCallOrder[0]);
  });

  it("creates no extra-dice effect at the base spend level", async () => {
    const { attacker, combat } = setup();
    await applyAgentDecision(combat, "atk", "feat:mf1:opp:spend1", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("refunds the points and leaves the action unspent when the effect fails before resolving", async () => {
    const sword = strike();
    const { attacker, combat, item } = setup({ item: featItem(), strikes: [sword], picks: [{ type: "feat", slug: `${SLUG}:spend2`, targetId: "opp", rationale: "r" }] });
    attacker.actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await applyAgentDecision(combat, "atk", "feat:mf1:opp:spend2", "r");
    expect(attacker.actor.system.resources.mythicPoints.value).toBe(3);
    expect(attacker.actor.update).toHaveBeenCalledTimes(2);
    expect(sword.variants[0].roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("a double refund is ignored (idempotent per use)", async () => {
    const { gainMythic } = await import("../scripts/mythic-points.mjs");
    const { attacker } = setup({ points: { value: 2, max: 3 } });
    await gainMythic(attacker.actor, 1, { useId: "u1" });
    await gainMythic(attacker.actor, 1, { useId: "u1" });
    expect(attacker.actor.system.resources.mythicPoints.value).toBe(3);
    expect(attacker.actor.update).toHaveBeenCalledTimes(1);
  });

  it("rejects without spending the points or the action when a reaction used the points since the list was built", async () => {
    const sword = strike();
    const { attacker, combat } = setup({ strikes: [sword] });
    afterCandidateRebuild(combat, () => {
      attacker.actor.system.resources.mythicPoints.value = 0;
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await applyAgentDecision(combat, "atk", "feat:mf1:opp:spend1", "r");
    expect(attacker.actor.update).not.toHaveBeenCalled();
    expect(sword.variants[0].roll).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
    // the unperformed pick is dropped so the rebuild does not re-offer it
    expect(turnState(combat).maneuverPicks).toEqual([]);
  });

  it("a failed point write leaves the action unspent and the effect unrun (no partial spend)", async () => {
    const sword = strike();
    const { attacker, combat } = setup({ strikes: [sword], update: vi.fn(async () => { throw new Error("write failed"); }) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await applyAgentDecision(combat, "atk", "feat:mf1:opp:spend1", "r");
    expect(sword.variants[0].roll).not.toHaveBeenCalled();
    expect(attacker.actor.system.resources.mythicPoints.value).toBe(3);
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("a Strike that cannot be made refunds the points (no usable strike at execution)", async () => {
    const sword = strike();
    const { attacker, combat } = setup({ strikes: [sword] });
    afterCandidateRebuild(combat, () => {
      attacker.actor.system.actions = [];
    });
    await applyAgentDecision(combat, "atk", "feat:mf1:opp:spend1", "r");
    expect(attacker.actor.system.resources.mythicPoints.value).toBe(3);
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("regression: a non-mythic feat executes unchanged and never touches the point resource", async () => {
    const plain = featItem({ id: "pl", slug: "plain-strike", description: `<p>${RIDER}</p>` });
    plain.system.traits.value = ["fighter"];
    const { attacker, foe, combat } = setup({ item: plain, points: null, picks: [{ type: "feat", slug: "plain-strike", targetId: "opp", rationale: "r" }] });
    await applyAgentDecision(combat, "atk", "feat:pl:opp", "r");
    expect(foe.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 1 });
    expect(attacker.actor.update).toBeUndefined();
  });
});
