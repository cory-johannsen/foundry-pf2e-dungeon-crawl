// #947: targeted feats with no selfEffect -- the vocabulary
// (computeTargetedActionVocabularyEntries) and applyAgentDecision's
// `targetedAction` branch end-to-end through the real getPendingAgentTurn
// rebuild with persisted picks (feat-execution fixture). Feat text and rule
// elements are the real pf2e 8.5.0 compendium data.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  applyAgentDecision,
  computeTargetedActionVocabularyEntries,
  getPendingAgentTurn,
  sweepExpiredNpcAbilityConditions,
} from "../scripts/dungeon-combat.mjs";
import { ARCHETYPE_MYTHIC_ALLOWLIST, FEAT_ALLOWLIST } from "../scripts/feat-action-allowlist.mjs";
import { afterCandidateRebuild } from "./helpers/after-candidate-rebuild.mjs";

// #1751: the real orchestrator, with test-controlled collaborators (set per test via stunDeps).
const stunDeps = vi.hoisted(() => ({ current: undefined }));
vi.mock("../scripts/stunning-blows.mjs", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, resolveStunningBlows: (args) => actual.resolveStunningBlows({ ...args, deps: stunDeps.current ?? args.deps }) };
});
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const OFF_GUARD_UUID = "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg";

function featItem({ id, slug, name, traits, actions = 1, description, rules = [] }) {
  return {
    id,
    slug,
    name,
    uuid: `Actor.atk.Item.${id}`,
    type: "feat",
    img: "feat.webp",
    system: {
      actionType: { value: "action" },
      actions: { value: actions },
      traits: { value: traits },
      frequency: null,
      selfEffect: null,
      rules,
      description: { value: description },
    },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
}

const intimidatingStrike = () =>
  featItem({
    id: "is1",
    slug: "intimidating-strike",
    name: "Intimidating Strike",
    traits: ["barbarian", "emotion", "fear", "fighter", "mental"],
    actions: 2,
    description:
      "<p>Your blow not only wounds creatures but also shatters their confidence. Make a melee Strike. If you hit and deal damage, the target is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 1}, or @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 2} on a critical hit.</p>",
  });

const resoundingBlow = () =>
  featItem({
    id: "rb1",
    slug: "resounding-blow",
    name: "Resounding Blow",
    traits: ["barbarian", "rage"],
    actions: 2,
    description:
      "<p><strong>Requirements</strong> You are wielding a melee weapon that deals bludgeoning damage.</p><hr /><p>You strike your enemy in the head with such force that their ears ring. Make a melee Strike. If the Strike hits and deals damage, the target is @UUID[Compendium.pf2e.conditionitems.Item.9PR9y0bi4JPKnHPR]{Deafened} until the start of your next turn (or for 1 minute on a critical hit).</p>",
  });

const unbalancingFinisher = () =>
  featItem({
    id: "uf1",
    slug: "unbalancing-finisher",
    name: "Unbalancing Finisher",
    traits: ["finisher", "swashbuckler"],
    description:
      "<p>You attack with a flashy assault that leaves your target off balance. Make a melee Strike. If you hit and deal damage, the target is @UUID[Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg]{Off-Guard} until the end of your next turn.</p>",
    rules: [
      {
        disabledIf: [{ not: "self:effect:panache" }],
        disabledValue: false,
        key: "RollOption",
        label: "PF2E.SpecificRule.Swashbuckler.Finisher.Label",
        mergeable: true,
        option: "finisher",
        suboptions: [{ label: "PF2E.SpecificRule.Swashbuckler.Finisher.Unbalancing", value: "unbalancing" }],
        toggleable: true,
      },
      { key: "Note", predicate: ["finisher:unbalancing"], selector: "strike-damage", text: "{item|system.description.value}", title: "{item|name}" },
    ],
  });

const instantOpening = () =>
  featItem({
    id: "io1",
    slug: "instant-opening",
    name: "Instant Opening",
    traits: ["concentrate", "rogue"],
    description:
      "<p>You distract your opponent with a few choice words or a rude gesture. Choose a target within 30 feet. It's @UUID[Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg]{Off-Guard} against your attacks until the end of your next turn. Depending on the way you describe your distraction, this action gains either the auditory or visual trait.</p>",
  });

/** A ready Strike whose variant rolls post an attack message with
 * `outcome`; its damage roll is applied by the target's applyDamage mock. */
function strike(slug, { outcome = "success", traits = [], damageType = "slashing", category = "martial" } = {}) {
  const weapon = makeWeapon({ id: `w-${slug}`, slug, category });
  weapon.system.traits.value = traits;
  weapon.system.damage = { damageType };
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

function withConditions(c, slugs = []) {
  c.actor.conditions = slugs.map((slug) => ({ slug }));
  c.actor.getCondition = (slug) => c.actor.conditions.find((x) => x.slug === slug) ?? null;
  c.actor.increaseCondition = vi.fn(async (slug, opts) => {
    if (!c.actor.conditions.some((x) => x.slug === slug)) c.actor.conditions.push({ slug, value: opts?.value ?? null });
  });
  c.actor.decreaseCondition = vi.fn(async (slug) => {
    c.actor.conditions = c.actor.conditions.filter((x) => x.slug !== slug);
  });
  return c;
}

function opponent(id, gx, { conditions = [], damage = 7, immuneTo = [] } = {}) {
  const c = withConditions(makeCombatant({ id, gx, gy: 0, disposition: 1 }), conditions);
  c.actor.armorClass = { value: 18 };
  c.actor.size = "med";
  c.toggleDefeated = vi.fn(async () => {});
  c.actor.applyDamage = vi.fn(async () => {
    c.actor.system.attributes.hp.value -= damage;
  });
  c.actor.isImmuneTo = vi.fn((x) => immuneTo.includes(typeof x === "string" ? x : x?.slug));
  return c;
}

function setup({ item, strikes = [], effects = [], foe = opponent("opp", 1), picks, mapIncrement = 0, actionsRemaining = 3 }) {
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", feat: [item], actions: strikes, effect: effects });
  attacker.actor.getActiveTokens = () => [{}];
  attacker.actor.level = 5;
  attacker.actor.createEmbeddedDocuments = vi.fn(async (_t, [src]) => [{ id: "new-effect", ...src }]);
  attacker.actor.deleteEmbeddedDocuments = vi.fn(async () => []);
  const combat = makeCombat(attacker, [foe], {
    picks: picks ?? [{ type: "feat", slug: item.slug, targetId: foe.id, rationale: "r" }],
    mapIncrement,
    actionsRemaining,
  });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  return { attacker, foe, combat };
}

const rage = { id: "rage", slug: "effect-rage", system: { rules: [] } };
const panache = { id: "pan", slug: "effect-panache", system: { rules: [] } };

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG.PF2E.effectTraits = { ...globalThis.CONFIG.PF2E.effectTraits, visual: "Visual", auditory: "Auditory" };
});

describe("computeTargetedActionVocabularyEntries (#947)", () => {
  const foeAt = (id, distanceSquares, extra = {}) => ({
    id,
    name: id,
    hasLineOfSight: true,
    distanceSquares,
    distanceFeet: distanceSquares * 5,
    tokenUuid: `Scene.s.Token.${id}`,
    actor: { conditions: [] },
    ...extra,
  });
  function actor({ feat = [], strikes = [], effects = [], type = "character" } = {}) {
    return { type, itemTypes: { feat, action: [], effect: effects }, system: { actions: strikes }, getActiveTokens: () => [{}] };
  }
  const state = (extra = {}) => ({ actionsRemaining: 3, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false, ...extra });

  it("offers a strikePlus feat against each opponent in reach of a ready melee Strike, with a deterministic summary", () => {
    const entries = computeTargetedActionVocabularyEntries(
      actor({ feat: [intimidatingStrike()], strikes: [strike("longsword")] }),
      [foeAt("near", 1), foeAt("far", 3)],
      state(),
    );
    expect(entries).toEqual([
      {
        itemId: "is1",
        slug: "intimidating-strike",
        name: "Intimidating Strike",
        cost: 2,
        targetId: "near",
        traits: [],
        attack: true,
        effectSummary: "melee Strike near; hit+damage: frightened 1, crit: frightened 2",
      },
    ]);
  });

  it("offers an allowlisted archetype feat only to an actor that owns it, with the #947 gates unchanged (#998)", () => {
    const archetype = () => ({ ...intimidatingStrike(), id: "ar1", slug: "test-archetype-feat", system: { ...intimidatingStrike().system, traits: { value: ["archetype"] } } });
    const opp = [foeAt("near", 1)];
    try {
      expect(computeTargetedActionVocabularyEntries(actor({ feat: [archetype()], strikes: [strike("longsword")] }), opp, state())).toEqual([]);
      ARCHETYPE_MYTHIC_ALLOWLIST.add("test-archetype-feat");
      const entries = computeTargetedActionVocabularyEntries(actor({ feat: [archetype()], strikes: [strike("longsword")] }), opp, state());
      expect(entries.map((e) => e.slug)).toEqual(["test-archetype-feat"]);
      expect(computeTargetedActionVocabularyEntries(actor({ feat: [], strikes: [strike("longsword")] }), opp, state())).toEqual([]);
      expect(computeTargetedActionVocabularyEntries(actor({ feat: [archetype()], strikes: [strike("longsword")] }), opp, state({ actionsRemaining: 1 }))).toEqual([]);
    } finally {
      ARCHETYPE_MYTHIC_ALLOWLIST.delete("test-archetype-feat");
    }
  });

  it("offers an allowlisted caster feat alongside #998's allowlisted archetype feat, only to owners (#999)", () => {
    const mk = (slug, trait) => ({ ...intimidatingStrike(), id: slug, slug, system: { ...intimidatingStrike().system, traits: { value: [trait] } } });
    const opp = [foeAt("near", 1)];
    try {
      FEAT_ALLOWLIST.caster.add("test-caster-feat");
      ARCHETYPE_MYTHIC_ALLOWLIST.add("test-archetype-feat");
      const both = [mk("test-caster-feat", "wizard"), mk("test-archetype-feat", "archetype")];
      const slugs = computeTargetedActionVocabularyEntries(actor({ feat: both, strikes: [strike("longsword")] }), opp, state()).map((e) => e.slug).sort();
      expect(slugs).toEqual(["test-archetype-feat", "test-caster-feat"]);
      expect(computeTargetedActionVocabularyEntries(actor({ feat: [], strikes: [strike("longsword")] }), opp, state())).toEqual([]);
      expect(computeTargetedActionVocabularyEntries(actor({ feat: [mk("other-wizard-feat", "wizard")], strikes: [strike("longsword")] }), opp, state())).toEqual([]);
    } finally {
      FEAT_ALLOWLIST.caster.delete("test-caster-feat");
      ARCHETYPE_MYTHIC_ALLOWLIST.delete("test-archetype-feat");
    }
  });

  it("is character-only and gated by cost, line of sight and a usable strike", () => {
    const feat = [intimidatingStrike()];
    expect(computeTargetedActionVocabularyEntries(actor({ feat, strikes: [strike("longsword")], type: "npc" }), [foeAt("a", 1)], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor({ feat, strikes: [strike("longsword")] }), [foeAt("a", 1)], state({ actionsRemaining: 1 }))).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor({ feat, strikes: [strike("longsword")] }), [foeAt("a", 1, { hasLineOfSight: false })], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor({ feat, strikes: [] }), [foeAt("a", 1)], state())).toEqual([]);
  });

  it("offers a rage feat only while raging, and only with a held melee weapon of the required damage type (Resounding Blow)", () => {
    const opp = [foeAt("a", 1)];
    const club = strike("club", { damageType: "bludgeoning" });
    expect(computeTargetedActionVocabularyEntries(actor({ feat: [resoundingBlow()], strikes: [club] }), opp, state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor({ feat: [resoundingBlow()], strikes: [strike("axe")], effects: [rage] }), opp, state())).toEqual([]);
    const fist = strike("fist", { damageType: "bludgeoning", category: "unarmed" });
    expect(computeTargetedActionVocabularyEntries(actor({ feat: [resoundingBlow()], strikes: [fist], effects: [rage] }), opp, state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor({ feat: [resoundingBlow()], strikes: [club], effects: [rage] }), opp, state())).toHaveLength(1);
  });

  it("offers a finisher only with panache, an agile/finesse melee Strike, and not after a finisher this turn", () => {
    const opp = [foeAt("a", 1)];
    const rapier = strike("rapier", { traits: ["finesse"] });
    const feat = [unbalancingFinisher()];
    expect(computeTargetedActionVocabularyEntries(actor({ feat, strikes: [rapier] }), opp, state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor({ feat, strikes: [strike("longsword")], effects: [panache] }), opp, state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(actor({ feat, strikes: [rapier], effects: [panache] }), opp, state({ finisherUsed: true }))).toEqual([]);
    const [entry] = computeTargetedActionVocabularyEntries(actor({ feat, strikes: [rapier], effects: [panache] }), opp, state());
    expect(entry).toMatchObject({ traits: ["finisher"], attack: true });
  });

  it("offers a targetEffect within range to an opponent that can perceive it, not while raging, not twice on one target (Instant Opening)", () => {
    const feat = [instantOpening()];
    const entries = computeTargetedActionVocabularyEntries(
      actor({ feat }),
      [foeAt("in", 6), foeAt("out", 7), foeAt("senseless", 2, { actor: { conditions: [{ slug: "blinded" }, { slug: "deafened" }] } }), foeAt("blind", 2, { actor: { conditions: [{ slug: "blinded" }] } })],
      state(),
    );
    expect(entries.map((e) => e.targetId)).toEqual(["in", "blind"]);
    expect(entries[0]).toMatchObject({ attack: false, effectSummary: "in off-guard to your attacks (until the end of your next turn)" });
    expect(computeTargetedActionVocabularyEntries(actor({ feat, effects: [rage] }), [foeAt("in", 1)], state())).toEqual([]);
    const existing = { id: "e1", slug: "effect-instant-opening", flags: { [MODULE_ID]: { targetedActionItemId: "io1", markTargetTokenUuid: "Scene.s.Token.in" } }, system: { rules: [] } };
    expect(computeTargetedActionVocabularyEntries(actor({ feat, effects: [existing] }), [foeAt("in", 1)], state())).toEqual([]);
  });
});

describe("applyAgentDecision targetedAction: strikePlus (#947)", () => {
  it("rolls the Strike at the turn's MAP, counts one attack, and applies the hit's condition when damage was dealt", async () => {
    const sword = strike("longsword", { outcome: "success" });
    const { foe, combat, attacker } = setup({ item: intimidatingStrike(), strikes: [sword], mapIncrement: 1 });
    await applyAgentDecision(combat, "atk", "feat:is1:opp", "r");
    expect(sword.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(foe.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 1 });
    expect(attacker.actor.itemTypes.feat[0].toMessage).toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 2 });
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record).toMatchObject({ type: "feat", kind: "targetedAction", summary: "Intimidating Strike", result: { text: "hit; frightened 1", tone: "success" } });
  });

  it("applies the critical value on a critical hit", async () => {
    const { foe, combat } = setup({ item: intimidatingStrike(), strikes: [strike("longsword", { outcome: "criticalSuccess" })] });
    await applyAgentDecision(combat, "atk", "feat:is1:opp", "r");
    expect(foe.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 2 });
  });

  it("applies nothing on a miss, on a hit that dealt no damage, or to a target immune to the feat", async () => {
    let s = setup({ item: intimidatingStrike(), strikes: [strike("longsword", { outcome: "failure" })] });
    await applyAgentDecision(s.combat, "atk", "feat:is1:opp", "r");
    expect(s.foe.actor.increaseCondition).not.toHaveBeenCalled();
    expect(turnState(s.combat).actionsRemaining).toBe(1);

    s = setup({ item: intimidatingStrike(), strikes: [strike("longsword")], foe: opponent("opp", 1, { damage: 0 }) });
    await applyAgentDecision(s.combat, "atk", "feat:is1:opp", "r");
    expect(s.foe.actor.increaseCondition).not.toHaveBeenCalled();
    expect(s.combat.getFlag(MODULE_ID, "agentLog")[0].result.text).toBe("hit; no damage, no effect");

    s = setup({ item: intimidatingStrike(), strikes: [strike("longsword")], foe: opponent("opp", 1, { immuneTo: ["intimidating-strike"] }) });
    await applyAgentDecision(s.combat, "atk", "feat:is1:opp", "r");
    expect(s.foe.actor.increaseCondition).not.toHaveBeenCalled();
    expect(s.combat.getFlag(MODULE_ID, "agentLog")[0].result.text).toBe("hit; immune");
  });

  it("tracks a 'until the start of your next turn' condition from the actor's turn and removes it then (Resounding Blow)", async () => {
    const club = strike("club", { damageType: "bludgeoning" });
    const { foe, combat } = setup({ item: resoundingBlow(), strikes: [club], effects: [rage] });
    await applyAgentDecision(combat, "atk", "feat:rb1:opp", "r");
    expect(foe.actor.increaseCondition).toHaveBeenCalledWith("deafened");
    const [entry] = combat.getFlag(MODULE_ID, "npcAbilityExpiry");
    expect(entry).toMatchObject({ targetId: "opp", conditionSlug: "deafened", expiry: { untilRoundTurn: { round: 2, turn: 0 } } });
    combat.round = 2;
    combat.turn = 0;
    await sweepExpiredNpcAbilityConditions(combat);
    expect(foe.actor.decreaseCondition).toHaveBeenCalledWith("deafened", { forceRemove: true });
  });

  it("rolls a finisher with the system's finisher toggle, loses panache, then offers no more attacks this turn (Unbalancing Finisher)", async () => {
    const rapier = strike("rapier", { traits: ["finesse"] });
    const { attacker, foe, combat } = setup({ item: unbalancingFinisher(), strikes: [rapier], effects: [panache] });
    expect((await getPendingAgentTurn(combat)).candidates.map((c) => c.type)).toContain("strike");
    await applyAgentDecision(combat, "atk", "feat:uf1:opp", "r");
    const toggle = attacker.actor.toggleRollOption;
    expect(toggle).toHaveBeenNthCalledWith(1, "all", "finisher", "uf1", true, "unbalancing");
    expect(toggle).toHaveBeenNthCalledWith(2, "all", "finisher", "uf1", false);
    expect(toggle.mock.invocationCallOrder[0]).toBeLessThan(rapier.variants[0].roll.mock.invocationCallOrder[0]);
    expect(attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["pan"]);
    expect(foe.actor.increaseCondition).toHaveBeenCalledWith("off-guard");
    expect(combat.getFlag(MODULE_ID, "npcAbilityExpiry")[0].expiry).toEqual({ untilRoundTurn: { round: 2, turn: 1 } });
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2, finisherUsed: true });

    const pending = await getPendingAgentTurn(combat);
    const types = pending.candidates.map((c) => c.type);
    expect(types).not.toContain("strike");
    expect(types).toContain("endTurn");
  });

  it("spends nothing when no allowed strike reaches the target any more at execution", async () => {
    const item = intimidatingStrike();
    const sword = strike("longsword");
    const { foe, combat } = setup({ item, strikes: [sword] });
    afterCandidateRebuild(combat, () => {
      foe.token.x = 5 * 100; // moved out of reach after the candidate was built
    });
    await applyAgentDecision(combat, "atk", "feat:is1:opp", "r");
    expect(sword.variants[0].roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});

describe("applyAgentDecision targetedAction: targetEffect (#947)", () => {
  it("creates an effect on the actor marking the target, with Off-Guard on the actor's attack rolls against it (Instant Opening)", async () => {
    const item = instantOpening();
    const { attacker, combat } = setup({ item, foe: opponent("opp", 4) });
    await applyAgentDecision(combat, "atk", "feat:io1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.type).toBe("effect");
    expect(source.system.rules).toEqual([
      { key: "TokenMark", slug: "instant-opening", uuid: "Scene.s.Token.opp" },
      { key: "EphemeralEffect", affects: "target", selectors: ["attack-roll"], uuid: OFF_GUARD_UUID, predicate: ["self:mark:instant-opening"] },
    ]);
    expect(source.system.duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });
    expect(source.system.traits.value).toEqual(["visual"]);
    expect(source.flags[MODULE_ID]).toEqual({ agentSelfEffect: true, markTargetTokenUuid: "Scene.s.Token.opp", targetedActionItemId: "io1" });
    expect(item.toMessage).toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2, mapIncrement: 0 });
    expect(combat.getFlag(MODULE_ID, "agentLog")[0].result).toEqual({ text: "off-guard against its attacks", tone: "success" });
  });

  it("uses the auditory trait against a blinded target", async () => {
    const { attacker, combat } = setup({ item: instantOpening(), foe: opponent("opp", 2, { conditions: ["blinded"] }) });
    await applyAgentDecision(combat, "atk", "feat:io1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.traits.value).toEqual(["auditory"]);
  });

  it("spends nothing when the effect isn't created (the system dropped an unresolvable TokenMark)", async () => {
    const item = instantOpening();
    const { attacker, combat } = setup({ item, foe: opponent("opp", 2) });
    attacker.actor.createEmbeddedDocuments = vi.fn(async () => []);
    await applyAgentDecision(combat, "atk", "feat:io1:opp", "r");
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});

// #1718: Flurry of Blows (twoUnarmedStrikes) -- AI offer and execution.
const flurryOfBlows = () =>
  featItem({
    id: "fb1",
    slug: "flurry-of-blows",
    name: "Flurry of Blows",
    traits: ["flourish", "monk"],
    description:
      "<p>Make two unarmed Strikes. If both hit the same creature, combine their damage for the purpose of resistances and weaknesses. Apply your multiple attack penalty to the Strikes normally. As a flourish ability, you can use Flurry of Blows only once per turn.</p>",
  });

/** An unarmed Strike whose damage rolls are inspectable DamageRoll-shaped mocks. */
function fist(outcomes = ["success", "success"], { total = 6, type = "slashing" } = {}) {
  const s = strike("fist", { category: "unarmed", damageType: type });
  let n = 0;
  for (const variant of s.variants) {
    variant.roll = vi.fn(async () => {
      game.messages.contents.push({
        flags: { pf2e: { context: { outcome: outcomes[Math.min(n++, outcomes.length - 1)] } } },
        rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }],
      });
    });
  }
  const roll = (t) => ({ total: t, instances: [{ type, total: t, componentTotal: () => 0 }], options: {}, alter: async () => ({ total: t }) });
  s.damage = vi.fn(async () => roll(total));
  s.critical = vi.fn(async () => roll(total * 2));
  return s;
}

describe("Flurry of Blows (#1718)", () => {
  const foeAt = (id, distanceSquares) => ({ id, name: id, hasLineOfSight: true, distanceSquares, distanceFeet: distanceSquares * 5, tokenUuid: `Scene.s.Token.${id}`, actor: { conditions: [] } });
  const mkActor = (strikes) => ({ type: "character", itemTypes: { feat: [flurryOfBlows()], action: [], effect: [] }, system: { actions: strikes }, getActiveTokens: () => [{}] });
  const state = (extra = {}) => ({ actionsRemaining: 3, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false, ...extra });

  beforeEach(() => {
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula, data, options) { this.formula = formula; this.options = options; this.total = 0; }
        async evaluate() { return this; }
      },
    ];
    globalThis.game.userId = "u1";
  });

  it("is offered against an opponent in reach of a ready unarmed Strike, with a summary", () => {
    const entries = computeTargetedActionVocabularyEntries(mkActor([fist()]), [foeAt("near", 1), foeAt("far", 3)], state());
    expect(entries).toEqual([
      {
        itemId: "fb1", slug: "flurry-of-blows", name: "Flurry of Blows", cost: 1, targetId: "near", traits: ["flourish"], attack: true,
        effectSummary: "two unarmed Strikes at near; damage combined for resistances and weaknesses",
      },
    ]);
  });

  it("is not offered with no unarmed Strike, or an armed one only", () => {
    expect(computeTargetedActionVocabularyEntries(mkActor([]), [foeAt("a", 1)], state())).toEqual([]);
    expect(computeTargetedActionVocabularyEntries(mkActor([strike("longsword")]), [foeAt("a", 1)], state())).toEqual([]);
  });

  it("is hidden once the turn's flourish is spent", async () => {
    const { combat } = setup({ item: flurryOfBlows(), strikes: [fist()] });
    expect((await getPendingAgentTurn(combat)).candidates.some((c) => c.slug === "flurry-of-blows")).toBe(true);
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect((await getPendingAgentTurn(combat)).candidates.some((c) => c.slug === "flurry-of-blows")).toBe(false);
  });

  it("rolls both Strikes at MAP and MAP+1, applies ONE combined damage roll, counts two attacks and spends the flourish", async () => {
    const f = fist(["success", "success"]);
    const { foe, combat, attacker } = setup({ item: flurryOfBlows(), strikes: [f], mapIncrement: 1 });
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(f.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(f.variants[2].roll).toHaveBeenCalledTimes(1);
    expect(f.variants[0].roll).not.toHaveBeenCalled();
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(foe.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("{12[slashing]}");
    expect(attacker.actor.itemTypes.feat[0].toMessage).toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2, mapIncrement: 3, flourishUsed: true });
  });

  it("applies the lone hit's own damage roll when only one Strike hits, and none when both miss", async () => {
    const one = setup({ item: flurryOfBlows(), strikes: [fist(["failure", "success"])] });
    await applyAgentDecision(one.combat, "atk", "feat:fb1:opp", "r");
    expect(one.foe.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(one.foe.actor.applyDamage.mock.calls[0][0].damage.total).toBe(6);
    const none = setup({ item: flurryOfBlows(), strikes: [fist(["failure", "failure"])] });
    await applyAgentDecision(none.combat, "atk", "feat:fb1:opp", "r");
    expect(none.foe.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("skips the second Strike when the first hit alone is certain to defeat the target", async () => {
    const f = fist(["success", "success"], { total: 9 });
    const foe = opponent("opp", 1);
    foe.actor.attributes = { immunities: [], resistances: [], hp: { value: 5, temp: 0 } };
    const { combat } = setup({ item: flurryOfBlows(), strikes: [f], foe });
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(f.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(f.variants[1].roll).not.toHaveBeenCalled();
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(turnState(combat).mapIncrement).toBe(1);
  });

  it("still rolls the second Strike against a resistant target even if the first hit looks lethal", async () => {
    const f = fist(["success", "success"], { total: 9 });
    const foe = opponent("opp", 1);
    foe.actor.attributes = { immunities: [], resistances: [{ type: "physical", value: 5 }], hp: { value: 5, temp: 0 } };
    const { combat } = setup({ item: flurryOfBlows(), strikes: [f], foe });
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(f.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(foe.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("{18[slashing]}");
  });

  it("spends nothing when no unarmed Strike reaches the target any more at execution", async () => {
    const item = flurryOfBlows();
    const f = fist();
    const { foe, combat } = setup({ item, strikes: [f] });
    afterCandidateRebuild(combat, () => {
      foe.token.x = 5 * 100;
    });
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(f.variants[0].roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});

// #1751: Stunning Blows after the AI Flurry.
describe("Flurry of Blows + Stunning Blows (#1751)", () => {
  const withFeat = (attacker) => {
    attacker.actor.items = [{ slug: "stunning-blows", type: "feat" }];
  };
  const mkDeps = (outcome = "failure") => ({
    rollSave: vi.fn(async () => outcome),
    applyCondition: vi.fn(async () => true),
    classDc: () => 22,
    localize: (k) => k,
    log: { error: vi.fn() },
  });
  beforeEach(() => {
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula, data, options) { this.formula = formula; this.options = options; this.total = 0; }
        async evaluate() { return this; }
      },
    ];
    globalThis.game.userId = "u1";
  });
  afterEach(() => { stunDeps.current = undefined; });

  it("rolls the save once and applies Stunned after a damaging Flurry", async () => {
    const d = mkDeps("criticalFailure");
    stunDeps.current = d;
    const { attacker, combat } = setup({ item: flurryOfBlows(), strikes: [fist(["success", "success"])] });
    withFeat(attacker);
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(d.rollSave).toHaveBeenCalledTimes(1);
    expect(d.rollSave.mock.calls[0][3]).toBe(22);
    expect(d.applyCondition).toHaveBeenCalledTimes(1);
    expect(d.applyCondition.mock.calls[0][2]).toEqual({ slug: "stunned", value: 3 });
  });

  it("rolls no save when both Strikes miss", async () => {
    const d = mkDeps();
    stunDeps.current = d;
    const { attacker, combat } = setup({ item: flurryOfBlows(), strikes: [fist(["failure", "failure"])] });
    withFeat(attacker);
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(d.rollSave).not.toHaveBeenCalled();
  });

  it("rolls no save when the hit dealt no damage (fully resisted)", async () => {
    const d = mkDeps();
    stunDeps.current = d;
    const { attacker, combat } = setup({ item: flurryOfBlows(), strikes: [fist(["success", "success"])], foe: opponent("opp", 1, { damage: 0 }) });
    withFeat(attacker);
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(d.rollSave).not.toHaveBeenCalled();
  });

  it("rolls no save for a Monk without the feat", async () => {
    const d = mkDeps();
    stunDeps.current = d;
    const { combat } = setup({ item: flurryOfBlows(), strikes: [fist(["success", "success"])] });
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(d.rollSave).not.toHaveBeenCalled();
  });

  it("a throwing save is logged and the Flurry still resolves", async () => {
    const d = mkDeps();
    d.rollSave = vi.fn(async () => { throw new Error("boom"); });
    stunDeps.current = d;
    const { attacker, combat } = setup({ item: flurryOfBlows(), strikes: [fist(["success", "success"])] });
    withFeat(attacker);
    await applyAgentDecision(combat, "atk", "feat:fb1:opp", "r");
    expect(d.log.error).toHaveBeenCalledTimes(1);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2, flourishUsed: true });
  });
});

// #1754: Triangle Shot (threeRangedStrikes) -- AI offer and execution, the real pf2e 8.7.2 text.
const TRIANGLE_SHOT_TEXT = JSON.parse(readFileSync(`${process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`}/feats/class/monk/level-18/triangle-shot.json`, "utf8")).system.description.value;
const triangleShot = () =>
  featItem({ id: "ts1", slug: "triangle-shot", name: "Triangle Shot", traits: ["concentrate", "fortune", "monk"], actions: 2, description: TRIANGLE_SHOT_TEXT });
const STANCE = { id: "st1", slug: null, name: "Stance: Monastic Archer Stance", type: "effect", system: { rules: [] } };

/** A ready bow Strike (live shape: item.isRanged a getter, system.group, range a number in feet). */
function bow(outcomes = ["success", "success", "success"], { total = 6, group = "bow" } = {}) {
  const s = strike("shortbow", { damageType: "piercing" });
  s.item.system.group = group;
  s.item.system.range = 60;
  Object.defineProperty(s.item, "isRanged", { get: () => true });
  let n = 0;
  for (const variant of s.variants) {
    variant.roll = vi.fn(async () => {
      game.messages.contents.push({
        flags: { pf2e: { context: { outcome: outcomes[Math.min(n++, outcomes.length - 1)] } } },
        rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }],
      });
    });
  }
  const roll = (t) => ({ total: t, instances: [{ type: "piercing", total: t, componentTotal: () => 0 }], options: {}, alter: async () => ({ total: t }) });
  s.damage = vi.fn(async () => roll(total));
  s.critical = vi.fn(async () => roll(total * 2));
  return s;
}

describe("Triangle Shot (#1754)", () => {
  const foeAt = (id, distanceSquares, extra = {}) => ({ id, name: id, hasLineOfSight: true, distanceSquares, distanceFeet: distanceSquares * 5, tokenUuid: `Scene.s.Token.${id}`, actor: { conditions: [] }, ...extra });
  const mkActor = (strikes, effects = [STANCE]) => ({ type: "character", itemTypes: { feat: [triangleShot()], action: [], effect: effects }, system: { actions: strikes }, getActiveTokens: () => [{}] });
  const state = (extra = {}) => ({ actionsRemaining: 3, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false, ...extra });
  const withFeat = (attacker) => { attacker.actor.items = [{ slug: "stunning-blows", type: "feat" }]; };
  const mkDeps = (outcome = "failure") => ({ rollSave: vi.fn(async () => outcome), applyCondition: vi.fn(async () => true), classDc: () => 22, localize: (k) => k, log: { error: vi.fn() } });

  beforeEach(() => {
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula, data, options) { this.formula = formula; this.options = options; this.total = 0; }
        async evaluate() { return this; }
      },
    ];
    globalThis.game.userId = "u1";
  });
  afterEach(() => { stunDeps.current = undefined; });

  it("is offered to a Monk in the stance with a bow in range, with a summary and as an attack", () => {
    const entries = computeTargetedActionVocabularyEntries(mkActor([bow()]), [foeAt("near", 4), foeAt("far", 20)], state());
    expect(entries).toEqual([
      {
        itemId: "ts1", slug: "triangle-shot", name: "Triangle Shot", cost: 2, targetId: "near", traits: [], attack: true, // featGatingTraits: only the traits that gate a turn (flourish, stance, ...)
        effectSummary: "three ranged Strikes at near; damage combined; bleed if all hit",
      },
    ]);
  });

  it.each([
    ["no stance", () => mkActor([bow()], [])],
    ["another stance's effect only", () => mkActor([bow()], [{ id: "x", slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", type: "effect" }])],
    ["no Strikes", () => mkActor([])],
    ["a crossbow instead of a bow", () => mkActor([bow(undefined, { group: "crossbow" })])],
    ["a melee Strike only", () => mkActor([strike("longsword")])],
  ])("is not offered with %s", (_n, mk) => {
    expect(computeTargetedActionVocabularyEntries(mk(), [foeAt("a", 2)], state())).toEqual([]);
  });

  it("is not offered without line of sight", () => {
    expect(computeTargetedActionVocabularyEntries(mkActor([bow()]), [foeAt("a", 2, { hasLineOfSight: false })], state())).toEqual([]);
  });

  it("rolls three Strikes at one MAP step, applies ONE combined damage, then the bleed, and counts two attacks", async () => {
    const b = bow(["success", "success", "success"]);
    const { foe, combat, attacker } = setup({ item: triangleShot(), strikes: [b], effects: [STANCE], mapIncrement: 1 });
    await applyAgentDecision(combat, "atk", "feat:ts1:opp", "r");
    expect(b.variants[1].roll).toHaveBeenCalledTimes(3);
    expect(b.variants[0].roll).not.toHaveBeenCalled();
    for (const call of b.variants[1].roll.mock.calls) expect(call[0].options).toEqual(["triangle-shot"]);
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(2);
    const [damageCall, bleedCall] = foe.actor.applyDamage.mock.calls.map((c) => c[0]);
    expect(damageCall.damage.formula).toBe("{18[piercing]}");
    expect(bleedCall.damage.formula).toBe("(3d6)[persistent,bleed]");
    expect(bleedCall.outcome).toBe("success");
    expect(attacker.actor.itemTypes.feat[0].toMessage).toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 3 });
  });

  it("two hits and a miss: no bleed", async () => {
    const { foe, combat } = setup({ item: triangleShot(), strikes: [bow(["success", "failure", "success"])], effects: [STANCE] });
    await applyAgentDecision(combat, "atk", "feat:ts1:opp", "r");
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(foe.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("{12[piercing]}");
  });

  it("stops after the Strike whose held damage would defeat the target", async () => {
    const b = bow(["success", "success", "success"], { total: 9 });
    const foe = opponent("opp", 1);
    foe.actor.attributes = { immunities: [], resistances: [], hp: { value: 12, temp: 0 } };
    const { combat } = setup({ item: triangleShot(), strikes: [b], effects: [STANCE], foe });
    await applyAgentDecision(combat, "atk", "feat:ts1:opp", "r");
    expect(b.variants[0].roll).toHaveBeenCalledTimes(2);
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("rolls the Stunning Blows save once and applies Stunned after a damaging Triangle Shot", async () => {
    const d = mkDeps("criticalFailure");
    stunDeps.current = d;
    const { attacker, combat } = setup({ item: triangleShot(), strikes: [bow()], effects: [STANCE] });
    withFeat(attacker);
    await applyAgentDecision(combat, "atk", "feat:ts1:opp", "r");
    expect(d.rollSave).toHaveBeenCalledTimes(1);
    expect(d.applyCondition.mock.calls[0][2]).toEqual({ slug: "stunned", value: 3 });
  });

  it("spends nothing when the stance is gone at execution", async () => {
    const item = triangleShot();
    const b = bow();
    const { attacker, combat } = setup({ item, strikes: [b], effects: [STANCE] });
    afterCandidateRebuild(combat, () => { attacker.actor.itemTypes.effect = []; });
    await applyAgentDecision(combat, "atk", "feat:ts1:opp", "r");
    expect(b.variants[0].roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});
