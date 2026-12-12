// #1118: `sequence` override feats -- the vocabulary and applyAgentDecision's
// execution through the real executors. The entries are FIXTURES installed
// into FEAT_ACTION_OVERRIDES for the test (the shipped table is empty until
// the owner approves real feats); the compendium-text pin is covered by
// feat-action-overrides.test.mjs.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeTargetedActionVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { FEAT_ACTION_OVERRIDES } from "../scripts/feat-action-overrides.mjs";
import { resetMythicRefunds } from "../scripts/mythic-points.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { SCOUTS_CHARGE_PARAMS, IMPRISON_FOE_PARAMS } from "./fixtures/sequence-fixture-entries.mjs";

const SCOUT = "fixture-scouts-charge";
const IMPRISON = "fixture-imprison-foe";

function featItem({ id, slug, name, traits, actions = 2, description = "<p>fixture</p>" }) {
  return {
    id,
    slug,
    name,
    uuid: `Actor.atk.Item.${id}`,
    type: "feat",
    img: "feat.webp",
    system: { actionType: { value: "action" }, actions: { value: actions }, traits: { value: traits }, frequency: null, selfEffect: null, rules: [], description: { value: description } },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
}
const scoutItem = () => featItem({ id: "sc1", slug: SCOUT, name: "Fixture Scout's Charge", traits: ["archetype", "flourish"], actions: 2 });
const imprisonItem = () =>
  featItem({ id: "if1", slug: IMPRISON, name: "Fixture Imprison Foe", traits: ["mythic", "teleportation"], actions: 1, description: "<p>Spend 1 Mythic Point to force a creature that you dealt damage to with your last action to attempt a save.</p>" });

function installEntries() {
  FEAT_ACTION_OVERRIDES.set(SCOUT, { shape: "sequence", params: SCOUTS_CHARGE_PARAMS, verifiedText: ["fixture"] });
  FEAT_ACTION_OVERRIDES.set(IMPRISON, { shape: "sequence", params: IMPRISON_FOE_PARAMS, verifiedText: ["Mythic"] });
}

function strike(slug = "longsword", { outcome = "success", melee = true } = {}) {
  const weapon = makeWeapon({ id: `w-${slug}`, slug });
  weapon.system.damage = { damageType: "slashing" };
  weapon.system.range = melee ? null : 30;
  const s = makeStrike(weapon);
  s.totalModifier = 10;
  for (const variant of s.variants) {
    variant.roll = vi.fn(async () => {
      game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
    });
  }
  s.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 14 }) }));
  s.critical = vi.fn(async (...a) => s.damage(...a));
  return s;
}

function opponent(id, gx, { saveOutcome = "failure" } = {}) {
  const c = makeCombatant({ id, gx, gy: 1, disposition: 1 });
  const conditions = [];
  c.actor.conditions = conditions;
  c.actor.getCondition = vi.fn((slug) => conditions.find((x) => x.slug === slug) ?? null);
  c.actor.increaseCondition = vi.fn(async (slug, opts) => {
    conditions.push({ slug, value: opts?.value ?? null });
  });
  c.actor.armorClass = { value: 18 };
  c.actor.size = "med";
  c.toggleDefeated = vi.fn(async () => {});
  c.actor.applyDamage = vi.fn(async () => {
    c.actor.system.attributes.hp.value -= 7;
  });
  c.actor.isImmuneTo = vi.fn(() => false);
  // #1860: Feint's Off-Guard is a timed effect item, not the condition.
  c.actor.items = [];
  c.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => {
    for (const d of docs) c.actor.items.push({ ...d, id: `fx${c.actor.items.length}` });
    return docs;
  });
  c.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    c.actor.items = c.actor.items.filter((i) => !ids.includes(i.id));
  });
  c.actor.perception = { dc: { value: 20 } };
  c.actor.getStatistic = vi.fn((slug) => (slug === "perception" ? { dc: { value: 20 } } : null));
  const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
  c.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(saveOutcome) })) } };
  return c;
}

function mythic(actor, value = 3) {
  actor.system.resources = { mythicPoints: { value, max: 3 } };
  actor.update = vi.fn(async (patch) => {
    actor.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
  });
}

function setup({ item, strikes = [strike()], foe = opponent("opp", 8), speed = 40, points = null, classDC = null, spellDCs = [], lastEvent = null, actionsRemaining = 3, picks }) {
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1, type: "character", feat: [item], actions: strikes, speed });
  attacker.actor.level = 14;
  attacker.actor.getActiveTokens = () => [{}];
  if (classDC) attacker.actor.classDC = { dc: { value: classDC } };
  if (spellDCs.length) attacker.actor.spellcasting = { contents: spellDCs.map((v) => ({ statistic: { dc: { value: v } } })) };
  if (points !== null) mythic(attacker.actor, points);
  const combat = makeCombat(attacker, [foe], { actionsRemaining, picks: picks ?? [{ type: "feat", slug: item.slug, targetId: foe.id, rationale: "r" }] });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  if (lastEvent) combat.setFlag(MODULE_ID, "creatureEvents", { atk: { current: [lastEvent], previous: [], heldHpAtTurnEnd: {} } });
  return { attacker, foe, combat, item };
}

// #1855: the requirement reads the event log's last event (any damaging action), not the Strike-only record.
const damaged = (targetId) => ({ round: 1, index: 0, worldTime: 0, kind: "cast", name: "Fireball", targetIds: [targetId], damagedIds: [targetId] });

beforeEach(() => {
  installGlobals();
  resetMythicRefunds();
  globalThis.game.settings = { get: () => undefined };
  globalThis.game.pf2e = { actions: { feint: vi.fn(({ callback }) => callback({ outcome: "success" })) } };
  installEntries();
});
afterEach(() => {
  FEAT_ACTION_OVERRIDES.delete(SCOUT);
  FEAT_ACTION_OVERRIDES.delete(IMPRISON);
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
const vocabActor = ({ feats, strikes = [strike()], points = null, classDC = null, spellDCs = [] }) => {
  const a = { type: "character", itemTypes: { feat: feats, action: [], effect: [] }, system: { actions: strikes }, getActiveTokens: () => [{}] };
  if (points) a.system.resources = { mythicPoints: points };
  if (classDC) a.classDC = { dc: { value: classDC } };
  if (spellDCs.length) a.spellcasting = { contents: spellDCs.map((v) => ({ statistic: { dc: { value: v } } })) };
  return a;
};
const state = (extra = {}) => ({ actionsRemaining: 3, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false, ...extra });

describe("sequence vocabulary (#1118)", () => {
  it("offers Scout's Charge once per visible enemy, with the generated summary", () => {
    const entries = computeTargetedActionVocabularyEntries(vocabActor({ feats: [scoutItem()] }), [foeAt("near", 1), foeAt("far", 9)], state());
    expect(entries.map((e) => [e.slug, e.targetId, e.cost, e.attack])).toEqual([
      [SCOUT, "near", 2, true],
      [SCOUT, "far", 2, true],
    ]);
    expect(entries[0].effectSummary).toBe("Stride, Feint near, Strike near");
  });

  it("drops it without the actions, without line of sight, or with no ready melee Strike", () => {
    const actor = vocabActor({ feats: [scoutItem()] });
    expect(computeTargetedActionVocabularyEntries(actor, [foeAt("a", 2)], state({ actionsRemaining: 1 }))).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor, [{ ...foeAt("a", 2), hasLineOfSight: false }], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ feats: [scoutItem()], strikes: [strike("bow", { melee: false })] }), [foeAt("a", 2)], state())).toEqual([]);
  });

  it("is not offered when the override is rejected at load (invalid params) or absent", () => {
    FEAT_ACTION_OVERRIDES.set(SCOUT, { shape: "sequence", params: { steps: [{ kind: "teleport" }] }, verifiedText: ["fixture"] });
    expect(computeTargetedActionVocabularyEntries(vocabActor({ feats: [scoutItem()] }), [foeAt("a", 2)], state())).toEqual([]);
    FEAT_ACTION_OVERRIDES.delete(SCOUT);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ feats: [scoutItem()] }), [foeAt("a", 2)], state())).toEqual([]);
  });

  it("offers Imprison Foe only against the creature the last action damaged, with the resolved DC named", () => {
    const actor = vocabActor({ feats: [imprisonItem()], points: { value: 3, max: 3 }, classDC: 36, spellDCs: [41] });
    const entries = computeTargetedActionVocabularyEntries(actor, [foeAt("hurt", 2), foeAt("other", 3)], state(), 5, { lastEvent: damaged("hurt") });
    expect(entries.map((e) => e.targetId)).toEqual(["hurt"]);
    expect(entries[0].effectSummary).toContain("1 Mythic Point");
    expect(entries[0].effectSummary).toContain("Will DC 41 hurt");
    expect(entries[0].effectSummary).toContain("approximate: removed from play 1 min");
  });

  it("drops Imprison Foe with no last-action record, an unmatched last action, no DC source, or an unaffordable point", () => {
    const foes = [foeAt("hurt", 2)];
    const base = { feats: [imprisonItem()], points: { value: 3, max: 3 }, classDC: 36 };
    expect(computeTargetedActionVocabularyEntries(vocabActor(base), foes, state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor(base), foes, state(), 5, { lastEvent: damaged("someone-else") })).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ ...base, classDC: null }), foes, state(), 5, { lastEvent: damaged("hurt") })).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ ...base, points: { value: 0, max: 3 } }), foes, state(), 5, { lastEvent: damaged("hurt") })).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor({ ...base, points: null }), foes, state(), 5, { lastEvent: damaged("hurt") })).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(vocabActor(base), foes, state(), 5, { lastEvent: damaged("hurt") }).length).toBe(1);
  });

  it("offers Imprison Foe after a damaging spell and drops it after a Strike that missed or a non-damaging cast (#1855)", () => {
    const actor = vocabActor({ feats: [imprisonItem()], points: { value: 3, max: 3 }, classDC: 36 });
    const foes = [foeAt("hurt", 2)];
    const ev = (over) => ({ ...damaged("hurt"), ...over });
    expect(computeTargetedActionVocabularyEntries(actor, foes, state(), 5, { lastEvent: ev({ kind: "cast" }) }).length).toBe(1);
    expect(computeTargetedActionVocabularyEntries(actor, foes, state(), 5, { lastEvent: ev({ kind: "strike", damagedIds: [] }) })).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor, foes, state(), 5, { lastEvent: ev({ kind: "cast", damagedIds: [] }) })).toEqual([]);
    // the Strike-only record no longer satisfies the requirement
    const strikeRecord = { type: "strike", index: 0, strike: { limb: "fist", targetId: "hurt", hit: true, degree: "success", dealtDamage: true, damageTypes: [] } };
    expect(computeTargetedActionVocabularyEntries(actor, foes, state({ lastAction: strikeRecord }))).toEqual([]);
  });

  it("existing shapes are unaffected: no override means the plain parser still decides", () => {
    FEAT_ACTION_OVERRIDES.clear();
    expect(computeTargetedActionVocabularyEntries(vocabActor({ feats: [scoutItem()] }), [foeAt("a", 2)], state())).toEqual([]);
  });
});

describe("applyAgentDecision sequence: Scout's Charge (#1118)", () => {
  const feintEffects = (actor) => actor.items.filter((i) => i.flags?.[MODULE_ID]?.feintOffGuard);

  it("strides adjacent, Feints then Strikes once; spends 2 actions, one attack of MAP, the flourish", async () => {
    const { attacker, foe, combat } = setup({ item: scoutItem() });
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(attacker.token.x).toBe(7 * G);
    expect(game.pf2e.actions.feint).toHaveBeenCalledTimes(1);
    expect(game.pf2e.actions.feint.mock.calls[0][0]).toMatchObject({ skill: "deception", difficultyClass: { value: 20 } });
    expect(foe.actor.increaseCondition).not.toHaveBeenCalled();
    const sword = attacker.actor.system.actions[0];
    expect(sword.variants[0].roll).toHaveBeenCalledTimes(1);
    const ts = turnState(combat);
    expect(ts.actionsRemaining).toBe(1);
    expect(ts.mapIncrement).toBe(1);
    expect(ts.flourishUsed).toBe(true);
  });

  it("a Feint success puts the melee-only Off-Guard effect on the target, and the sequence's own Strike ends it (#1860)", async () => {
    const { foe, combat } = setup({ item: scoutItem() });
    // the Strike runs after the Feint: record what the target carried when it rolled
    let during = null;
    const sword = combat.turns[0].actor.system.actions[0];
    const roll = sword.variants[0].roll;
    sword.variants[0].roll = vi.fn(async (...a) => {
      during = feintEffects(foe.actor).length;
      return roll(...a);
    });
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(foe.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(during).toBe(1);
    expect(feintEffects(foe.actor)).toHaveLength(0);
  });

  it("a critical Feint success applies the longer effect and the Strike keeps it (#1860)", async () => {
    game.pf2e.actions.feint = vi.fn(({ callback }) => callback({ outcome: "criticalSuccess" }));
    const { foe, combat } = setup({ item: scoutItem() });
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(feintEffects(foe.actor).map((i) => i.system.duration.value)).toEqual([1]);
  });

  it("a Feint critical failure puts the effect on the Scout with the target as origin (#1860)", async () => {
    game.pf2e.actions.feint = vi.fn(({ callback }) => callback({ outcome: "criticalFailure" }));
    const { attacker, foe, combat } = setup({ item: scoutItem() });
    attacker.actor.items = [];
    attacker.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => {
      attacker.actor.items.push(...docs);
      return docs;
    });
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(foe.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(attacker.actor.items).toHaveLength(1);
    expect(attacker.actor.items[0].system.context.origin.actor).toBe(foe.actor.uuid);
  });

  it("an immune target gets no effect; the Strike still happens (#1860)", async () => {
    const { attacker, foe, combat } = setup({ item: scoutItem() });
    foe.actor.isImmuneTo = vi.fn(() => true);
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(foe.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(attacker.actor.system.actions[0].variants[0].roll).toHaveBeenCalledTimes(1);
  });

  it("a failed Feint applies nothing but the Strike still happens", async () => {
    game.pf2e.actions.feint = vi.fn(({ callback }) => callback({ outcome: "failure" }));
    const { attacker, foe, combat } = setup({ item: scoutItem() });
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(foe.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(attacker.actor.system.actions[0].variants[0].roll).toHaveBeenCalledTimes(1);
  });

  it("keeps the Stride and spends the actions when the Feint cannot start (target not reached)", async () => {
    // 40 ft speed = 8 squares; the target is 15 squares away.
    const { attacker, combat } = setup({ item: scoutItem(), foe: opponent("opp", 15) });
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(attacker.token.x).toBe(8 * G);
    expect(game.pf2e.actions.feint).not.toHaveBeenCalled();
    expect(attacker.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(1);
  });

  it("spends nothing when the first step cannot start (no speed)", async () => {
    const { attacker, combat } = setup({ item: scoutItem(), speed: 0 });
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(attacker.token.x).toBe(0);
    expect(game.pf2e.actions.feint).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("uses the Stealth check when it is the better modifier (alternateSkill)", async () => {
    const { attacker, combat } = setup({ item: scoutItem() });
    attacker.actor.skills = { deception: { mod: 5 }, stealth: { mod: 12 } };
    await applyAgentDecision(combat, "atk", "feat:sc1:opp", "r");
    expect(game.pf2e.actions.feint.mock.calls[0][0].skill).toBe("stealth");
  });
});

// #1877: a Feint step is melee-only unless it carries its own `rangeFeet` (Pistol Twirl's first range increment).
describe("applyAgentDecision sequence: a Feint step with its own range (#1877)", () => {
  const RANGED = "fixture-ranged-feint";
  const feintStep = (extra = {}) => ({
    kind: "skillCheck",
    action: "feint",
    skill: "deception",
    against: "perceptionDC",
    offGuardAgainst: {
      criticalSuccess: { on: "target", until: "actorNextTurnEnd", attacks: "any" },
      success: { on: "target", until: "nextAttackOrTurnEnd", attacks: "any" },
      criticalFailure: { on: "actor", until: "actorNextTurnEnd", attacks: "any" },
    },
    ...extra,
  });
  const install = (step) => FEAT_ACTION_OVERRIDES.set(RANGED, { shape: "sequence", params: { steps: [step] }, verifiedText: ["fixture"] });
  const item = () => featItem({ id: "rf1", slug: RANGED, name: "Fixture Ranged Feint", traits: ["archetype"], actions: 1 });
  const run = async (step, gx) => {
    install(step);
    const s = setup({ item: item(), foe: opponent("opp", gx) });
    await applyAgentDecision(s.combat, "atk", "feat:rf1:opp", "r");
    return s;
  };
  afterEach(() => FEAT_ACTION_OVERRIDES.delete(RANGED));

  it("an ordinary Feint step 10 ft away still fails: not within melee reach", async () => {
    await run(feintStep(), 2);
    expect(game.pf2e.actions.feint).not.toHaveBeenCalled();
  });
  it("the same step with rangeFeet runs the check from 10 ft away and puts the widened effect on the target", async () => {
    const { foe } = await run(feintStep({ rangeFeet: 30 }), 2);
    expect(game.pf2e.actions.feint).toHaveBeenCalledTimes(1);
    const [fx] = foe.actor.items.filter((i) => i.flags?.[MODULE_ID]?.feintOffGuard);
    expect(fx.system.rules[0].predicate[1]).toEqual({ or: ["item:melee", "item:ranged"] });
    expect(fx.flags[MODULE_ID].attacks).toBe("any");
  });
  it("beyond rangeFeet it is out of range and nothing is rolled", async () => {
    await run(feintStep({ rangeFeet: 30 }), 8); // 40 ft
    expect(game.pf2e.actions.feint).not.toHaveBeenCalled();
  });
  it("rangeFeet does not shorten an adjacent Feint", async () => {
    await run(feintStep({ rangeFeet: 30 }), 1);
    expect(game.pf2e.actions.feint).toHaveBeenCalledTimes(1);
  });
});

describe("applyAgentDecision sequence: Imprison Foe (#1118)", () => {
  const imprisonPick = (foe) => ({ item: imprisonItem(), foe, points: 3, classDC: 36, spellDCs: [41], lastEvent: damaged(foe.id), actionsRemaining: 3 });
  const run = async (opts) => {
    const s = setup(imprisonPick(opts?.foe ?? opponent("opp", 1, opts)));
    await applyAgentDecision(s.combat, "atk", "feat:if1:opp", "r");
    return s;
  };

  it("spends the point, rolls Will at the higher of class and spell DC and applies the success block (Stunned 2)", async () => {
    const { attacker, foe, combat } = await run({ saveOutcome: "success" });
    expect(attacker.actor.system.resources.mythicPoints.value).toBe(2);
    expect(foe.actor.saves.will.roll.mock.calls[0][0].dc.value).toBe(41);
    expect(foe.actor.increaseCondition).toHaveBeenCalledWith("stunned", { value: 2 });
    expect(turnState(combat).actionsRemaining).toBe(2);
  });

  it("a critical success leaves the creature unaffected but still spends the point and sets the 24 h immunity", async () => {
    const { attacker, foe, combat } = await run({ saveOutcome: "criticalSuccess" });
    expect(foe.actor.increaseCondition).not.toHaveBeenCalled();
    expect(attacker.actor.system.resources.mythicPoints.value).toBe(2);
    const immunity = combat.getFlag(MODULE_ID, "npcAbilityImmunity");
    expect(Object.values(immunity?.["if1"] ?? {})[0]).toBeGreaterThan(1000);
  });

  it("an immune target aborts before the roll: point refunded, nothing spent", async () => {
    const foe = opponent("opp", 1);
    const s = setup(imprisonPick(foe));
    await s.combat.setFlag(MODULE_ID, "npcAbilityImmunity", { if1: { opp: 999999 } });
    await applyAgentDecision(s.combat, "atk", "feat:if1:opp", "r");
    expect(foe.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(s.attacker.actor.system.resources.mythicPoints.value).toBe(3);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });

  it("a requirement that stopped holding (the record was cleared) aborts before spending", async () => {
    const foe = opponent("opp", 1);
    const s = setup({ ...imprisonPick(foe), lastEvent: null });
    await applyAgentDecision(s.combat, "atk", "feat:if1:opp", "r");
    expect(s.attacker.actor.system.resources.mythicPoints.value).toBe(3);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
});
