// #1120: the closed kinetic requirement predicates, the reviewed-state
// allowlist metadata (FEAT_STATE_META, fixture slugs only -- the shipped
// allowlists stay empty until the owner approves real slugs), the vocabulary
// gating, and the Channel Elements aura entry.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { kineticRequiresHold, validateKineticRequires, parseStateRequirement } from "../scripts/kinetic-requires.mjs";
import { kineticState, evaluateKineticRequires, kineticAuraEntry, auraEffectSource, impulseElementOf, KINETIC_SLUGS } from "../scripts/kinetic-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META, featStateMeta } from "../scripts/feat-action-allowlist.mjs";
import { explainTargetedFeat, parseTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { computeTargetedActionVocabularyEntries, computeKineticAuraEntries } from "../scripts/dungeon-combat.mjs";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const st = (over = {}) => ({ isKineticist: true, elements: ["fire"], gateDepth: 1, auraActive: true, auraElement: "fire", singleGate: true, junctionElements: ["fire"], junctionUsedThisRound: false, ...over });

describe("kineticRequiresHold", () => {
  it("auraActive", () => {
    expect(kineticRequiresHold([{ type: "auraActive" }], { state: st() })).toBe(true);
    expect(kineticRequiresHold([{ type: "auraActive" }], { state: st({ auraActive: false }) })).toBe(false);
  });
  it("elementIs / usesElement", () => {
    expect(kineticRequiresHold([{ type: "elementIs", element: "fire" }], { state: st() })).toBe(true);
    expect(kineticRequiresHold([{ type: "elementIs", element: "water" }], { state: st() })).toBe(false);
    expect(kineticRequiresHold([{ type: "usesElement", element: "fire" }], { state: st() })).toBe(true);
    // the aura carries water only: a fire impulse does not "use" the aura's element
    expect(kineticRequiresHold([{ type: "usesElement", element: "fire" }], { state: st({ elements: ["fire", "water"], auraElement: "water" }) })).toBe(false);
    expect(kineticRequiresHold([{ type: "usesElement", element: "fire" }], { state: st({ elements: ["fire", "water"], auraElement: undefined }) })).toBe(true);
  });
  it("junctionAvailable: element has a junction, 2+ actions, unused this round", () => {
    const ctx = { state: st(), actionCost: 2, impulseElement: "fire" };
    expect(kineticRequiresHold([{ type: "junctionAvailable" }], ctx)).toBe(true);
    expect(kineticRequiresHold([{ type: "junctionAvailable" }], { ...ctx, actionCost: 1 })).toBe(false);
    expect(kineticRequiresHold([{ type: "junctionAvailable" }], { ...ctx, impulseElement: "water" })).toBe(false);
    expect(kineticRequiresHold([{ type: "junctionAvailable" }], { ...ctx, state: st({ junctionUsedThisRound: true }) })).toBe(false);
    expect(kineticRequiresHold([{ type: "junctionAvailable" }], { ...ctx, state: st({ junctionElements: [] }) })).toBe(false);
  });
  it("gateDepthAtLeast(n)", () => {
    expect(kineticRequiresHold([{ type: "gateDepthAtLeast", n: 1 }], { state: st({ gateDepth: 1 }) })).toBe(true);
    expect(kineticRequiresHold([{ type: "gateDepthAtLeast", n: 2 }], { state: st({ gateDepth: 1 }) })).toBe(false);
  });
  it("is closed-world: non-kineticist, unknown predicate, no state are all false; empty requires holds", () => {
    expect(kineticRequiresHold([{ type: "auraActive" }], { state: st({ isKineticist: false }) })).toBe(false);
    expect(kineticRequiresHold([{ type: "teleports" }], { state: st() })).toBe(false);
    expect(kineticRequiresHold([{ type: "auraActive" }], {})).toBe(false);
    expect(kineticRequiresHold([], {})).toBe(true);
  });
  it("validateKineticRequires accepts only the closed predicates", () => {
    expect(validateKineticRequires([{ type: "auraActive" }, { type: "elementIs", element: "air" }, { type: "gateDepthAtLeast", n: 2 }])).toBe(true);
    expect(validateKineticRequires([{ type: "elementIs", element: "plasma" }])).toBe(false);
    expect(validateKineticRequires([{ type: "gateDepthAtLeast", n: 0 }])).toBe(false);
    expect(validateKineticRequires([{ type: "x" }])).toBe(false);
    expect(validateKineticRequires("auraActive")).toBe(false);
  });
  it("parseStateRequirement reads the one closed Requirements phrase", () => {
    expect(parseStateRequirement("Your kinetic aura is active.")).toEqual([{ type: "auraActive" }]);
    expect(parseStateRequirement("Your kinetic gate is deactivated.")).toEqual([{ type: "gateDeactivated" }]); // #1857
    expect(parseStateRequirement("Your kinetic gate is open.")).toBeNull();
  });
});

const fist = () => makeStrike(makeWeapon({ id: "w", slug: "fist" }));
const item = (slug, type = "feat", extra = {}) => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } }, ...extra });
function kineticActor({ aura = true, extraFeats = [], itemsOnly = [], round = 2, flags = {}, actions = [] } = {}) {
  const slugs = ["kinetic-gate", "kinetic-aura", "fire-gate", ...(aura ? ["effect-kinetic-aura"] : [])];
  const base = slugs.map((s) => item(s, s.startsWith("effect-") ? "effect" : "feat"));
  const feat = [...base.filter((i) => i.type === "feat"), ...extraFeats];
  return {
    type: "character", level: 5,
    items: [...base, ...extraFeats, ...itemsOnly],
    itemTypes: { feat, action: actions, effect: base.filter((i) => i.type === "effect") },
    flags: { pf2e: { kineticist: { elements: ["fire"] } } },
    rollOptions: { all: { "kinetic-gate:initial:single-gate": true } },
    combat: { round },
    getFlag: (_s, k) => flags[k],
    setFlag: vi.fn(async (_s, k, v) => { flags[k] = v; }),
    getActiveTokens: () => [{}],
    system: { actions: [fist()] },
  };
}

const STRIKE = "Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.";
function impulse({ slug = "test-fire-impulse", actions = 1, requires = true, traits = ["kineticist", "impulse", "fire", "primal"], description = null } = {}) {
  return {
    id: `i-${slug}`, slug, name: "Test Impulse", type: "feat", uuid: `Actor.k.Item.i-${slug}`,
    system: {
      actionType: { value: "action" }, actions: { value: actions }, traits: { value: traits }, frequency: null, selfEffect: null, rules: [],
      description: { value: description ?? (requires ? `<p><strong>Requirements</strong> Your kinetic aura is active.</p><hr /><p>${STRIKE}</p>` : `<p>${STRIKE}</p>`) },
    },
    flags: { pf2e: { rulesSelections: {} } },
  };
}
const foeAt = (id, distanceSquares) => ({ id, name: id, hasLineOfSight: true, distanceSquares, distanceFeet: distanceSquares * 5, tokenUuid: `Scene.s.Token.${id}`, actor: { conditions: [] } });
const turn = (actionsRemaining = 3) => ({ actionsRemaining, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false });
const FIXTURE = "test-fire-impulse";
const reviewed = () => { FEAT_ALLOWLIST.kineticist.add(FIXTURE); FEAT_STATE_META[FIXTURE] = { requires: [{ type: "auraActive" }, { type: "elementIs", element: "fire" }] }; };
beforeEach(() => reviewed());
afterEach(() => { FEAT_ALLOWLIST.kineticist.delete(FIXTURE); delete FEAT_STATE_META[FIXTURE]; });

describe("FEAT_STATE_META and explainTargetedFeat (#1120)", () => {
  it("ships only the approved Dizzying Spell, Reach Spell (#1856), Elemental Transformation (#1857), Split Shot and Split Hex (#2162): no kinetic impulse is approved", async () => {
    delete FEAT_STATE_META[FIXTURE];
    FEAT_ALLOWLIST.kineticist.delete(FIXTURE);
    expect(Object.keys(FEAT_STATE_META)).toEqual(["elemental-transformation", "clear-as-air", "fresh-produce", "walk-through-the-conflagration", "dizzying-spell", "reach-spell", "split-shot", "split-hex", "chaotic-spell", "energy-ablation"]);
    expect([...FEAT_ALLOWLIST.kineticist]).toEqual(["elemental-transformation", "clear-as-air", "fresh-produce", "walk-through-the-conflagration"]);
    expect([...FEAT_ALLOWLIST.caster]).toEqual(["dizzying-spell", "reach-spell", "split-shot", "split-hex", "chaotic-spell", "energy-ablation"]);
  });
  it("an allowlisted impulse with reviewed state metadata parses, carrying `requires`", () => {
    const d = parseTargetedFeat(impulse());
    expect(d).toMatchObject({ shape: "strikePlus", requires: [{ type: "auraActive" }, { type: "elementIs", element: "fire" }] });
  });
  it("the same text without reviewed metadata is rejected (requirement outside the closed set)", () => {
    delete FEAT_STATE_META[FIXTURE];
    expect(explainTargetedFeat(impulse()).reason).toBe("requirement outside the closed set");
  });
  it("metadata that disagrees with the text (requires an aura the text never mentions, or text mentioning state beyond it) disables the slug", () => {
    FEAT_STATE_META[FIXTURE] = { requires: [{ type: "gateDepthAtLeast", n: 2 }] };
    expect(explainTargetedFeat(impulse()).reason).toBe("state metadata disagrees with the feat text");
    FEAT_STATE_META[FIXTURE] = { requires: [{ type: "auraActive" }] };
    expect(explainTargetedFeat(impulse({ description: `<p>${STRIKE} The effect fills your kinetic aura.</p>` })).reason).toBe("state metadata disagrees with the feat text");
  });
  it("invalid metadata is ignored (the feat is treated as having none)", () => {
    FEAT_STATE_META[FIXTURE] = { requires: [{ type: "elementIs", element: "plasma" }] };
    expect(featStateMeta(FIXTURE)).toBeNull();
  });
  it("an impulse whose text is outside the predicates stays excluded even when allowlisted", () => {
    expect(explainTargetedFeat(impulse({ description: "<p>Choose a creature in your kinetic aura. It is Off-Guard until the start of your next turn.</p>" })).descriptor).toBeNull();
  });
  it("regression: a plain class feat (no state) parses exactly as before and carries no `requires`", () => {
    const plain = { ...impulse({ slug: "ordinary", requires: false }), type: "feat" };
    plain.system.traits.value = ["fighter"];
    const d = parseTargetedFeat(plain);
    expect(d.shape).toBe("strikePlus");
    expect(d).not.toHaveProperty("requires");
  });
});

describe("evaluateKineticRequires over a live actor", () => {
  it("reads the state from the actor and the round from its combat", () => {
    expect(evaluateKineticRequires([{ type: "auraActive" }], { actor: kineticActor({ aura: true }) })).toBe(true);
    expect(evaluateKineticRequires([{ type: "auraActive" }], { actor: kineticActor({ aura: false }) })).toBe(false);
    expect(evaluateKineticRequires([{ type: "junctionAvailable" }], { actor: kineticActor(), actionCost: 2, impulseElement: "fire" })).toBe(true);
    expect(evaluateKineticRequires([{ type: "junctionAvailable" }], { actor: kineticActor({ flags: { junctionRound: 2 } }), actionCost: 2, impulseElement: "fire" })).toBe(false);
  });
  it("impulseElementOf is the first element trait", () => {
    expect(impulseElementOf(["kineticist", "impulse", "water", "primal"])).toBe("water");
    expect(impulseElementOf(["kineticist"])).toBeNull();
  });
});

describe("vocabulary gating (#1120)", () => {
  it("an aura-dependent impulse is listed only with the aura up", () => {
    const up = kineticActor({ aura: true, extraFeats: [impulse()] });
    const down = kineticActor({ aura: false, extraFeats: [impulse()] });
    expect(computeTargetedActionVocabularyEntries(up, [foeAt("n", 1)], turn()).map((e) => e.slug)).toEqual([FIXTURE]);
    expect(computeTargetedActionVocabularyEntries(down, [foeAt("n", 1)], turn())).toEqual([]);
  });
  it("a non-kineticist never gets it, and a kineticist whose gate slugs are missing never gets it", () => {
    const stranger = { type: "character", itemTypes: { feat: [impulse()], action: [], effect: [] }, items: [], system: { actions: [fist()] }, getActiveTokens: () => [{}] };
    expect(computeTargetedActionVocabularyEntries(stranger, [foeAt("n", 1)], turn())).toEqual([]);
    const drifted = kineticActor({ aura: true, extraFeats: [impulse()] });
    drifted.items = drifted.items.filter((i) => i.slug !== "kinetic-gate");
    expect(computeTargetedActionVocabularyEntries(drifted, [foeAt("n", 1)], turn())).toEqual([]);
  });
  it("assumeAura lists the impulse with the aura down (for the Channel Elements unlock check)", () => {
    const down = kineticActor({ aura: false, extraFeats: [impulse()] });
    expect(computeTargetedActionVocabularyEntries(down, [foeAt("n", 1)], turn(), 5, { assumeAura: true }).map((e) => e.slug)).toEqual([FIXTURE]);
  });
  it("regression: a non-kinetic targeted feat is unchanged by the new gate", () => {
    const plain = impulse({ slug: "ordinary", requires: false, traits: ["fighter"] });
    const a = { type: "character", itemTypes: { feat: [plain], action: [], effect: [] }, items: [], system: { actions: [fist()] }, getActiveTokens: () => [{}] };
    // not allowlisted: still outside the first-slice classes for a kineticist trait set, but a fighter-trait feat parses
    const [entry] = computeTargetedActionVocabularyEntries(a, [foeAt("n", 1)], turn());
    expect(entry).toMatchObject({ slug: "ordinary", targetId: "n", attack: true });
  });
});

describe("Channel Elements (aura activation)", () => {
  const channel = () => item("channel-elements", "action", { id: "ce1", system: { slug: "channel-elements", actions: { value: 1 }, actionType: { value: "action" }, traits: { value: ["aura", "kineticist", "primal"] }, selfEffect: { uuid: KINETIC_SLUGS.auraEffectUuid, name: "Effect: Kinetic Aura" } } });

  it("is offered only when the aura is down and it unlocks an available allowlisted impulse", () => {
    const actor = kineticActor({ aura: false, extraFeats: [impulse()], actions: [channel()] });
    const [entry] = computeKineticAuraEntries(actor, [foeAt("n", 1)], turn(3));
    expect(entry).toMatchObject({ itemId: "ce1", slug: "channel-elements", cost: 1, effectSummary: "Channel Elements: kinetic aura up (fire)" });
  });
  it("not offered with the aura already up, with no unlocked impulse, for a non-kineticist, or when the impulse no longer fits", () => {
    expect(computeKineticAuraEntries(kineticActor({ aura: true, extraFeats: [impulse()], actions: [channel()] }), [foeAt("n", 1)], turn())).toEqual([]);
    expect(computeKineticAuraEntries(kineticActor({ aura: false, actions: [channel()] }), [foeAt("n", 1)], turn())).toEqual([]);
    const stranger = { type: "character", itemTypes: { feat: [impulse()], action: [channel()], effect: [] }, items: [], system: { actions: [fist()] }, getActiveTokens: () => [{}] };
    expect(computeKineticAuraEntries(stranger, [foeAt("n", 1)], turn())).toEqual([]);
    // 2-action impulse: after Channel Elements (1) only 1 action would remain with a 2-cost impulse and 2 left
    const big = kineticActor({ aura: false, extraFeats: [impulse({ actions: 2 })], actions: [channel()] });
    expect(computeKineticAuraEntries(big, [foeAt("n", 1)], turn(2))).toEqual([]);
    expect(computeKineticAuraEntries(big, [foeAt("n", 1)], turn(3)).length).toBe(1);
  });
  it("only once per round (the channel marker flag)", () => {
    const actor = kineticActor({ aura: false, extraFeats: [impulse()], actions: [channel()], flags: { auraChannelRound: 2 } });
    expect(computeKineticAuraEntries(actor, [foeAt("n", 1)], turn())).toEqual([]);
    const stale = kineticActor({ aura: false, extraFeats: [impulse()], actions: [channel()], flags: { auraChannelRound: 1 } });
    expect(computeKineticAuraEntries(stale, [foeAt("n", 1)], turn()).length).toBe(1);
  });
  it("kineticAuraEntry is pure over (actor, available impulses)", () => {
    const actor = kineticActor({ aura: false, actions: [channel()] });
    expect(kineticAuraEntry(actor, [], { actionsRemaining: 3 })).toBeNull();
    expect(kineticAuraEntry(actor, [{ slug: "x" }], { actionsRemaining: 0 })).toBeNull();
    expect(kineticAuraEntry(actor, [{ slug: "x" }], { actionsRemaining: 3 })?.slug).toBe("channel-elements");
  });
  it("auraEffectSource bakes the radius choice so the system never prompts", () => {
    const src = { system: { rules: [{ key: "ChoiceSet", flag: "auraRadius", choices: [{ value: 10 }] }, { key: "Aura", radius: "@item.flags.system.rulesSelections.auraRadius" }] }, flags: {} };
    const out = auraEffectSource(src, 10);
    expect(out.system.rules[0].selection).toBe(10);
    expect(out.flags.pf2e.rulesSelections.auraRadius).toBe(10);
    expect(src.system.rules[0].selection).toBeUndefined(); // input untouched
  });
  it("buildFeatVocabulary/buildFeatCandidates carry a kineticAura entry as a self-targeted feat candidate", () => {
    const vocab = buildFeatVocabulary({ kineticAuraEntries: [{ itemId: "ce1", slug: "channel-elements", name: "Channel Elements", cost: 1, traits: [], effectSummary: "Channel Elements: kinetic aura up (fire)" }], turnState: turn() });
    expect(vocab).toEqual([expect.objectContaining({ type: "feat", kind: "kineticAura", slug: "channel-elements", targetId: null })]);
    const [c] = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: "channel-elements", targetId: null, rationale: "go" }], opponents: [] });
    expect(c).toMatchObject({ id: "feat:ce1", type: "feat", kind: "kineticAura", cost: 1 });
    expect(c.summary).toContain("Channel Elements: kinetic aura up (fire)");
  });
});

// --- Channel Elements execution through applyAgentDecision ------------------------------------

describe("Channel Elements execution (#1120)", () => {
  const AURA_SOURCE = () => ({ name: "Effect: Kinetic Aura", type: "effect", system: { slug: "effect-kinetic-aura", rules: [{ key: "ChoiceSet", flag: "auraRadius", choices: [{ value: 10 }] }, { key: "Aura", slug: "kinetic-aura" }], traits: { value: [] } }, flags: {} });
  function setup({ aura = false, createFails = false } = {}) {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    const ce = {
      id: "ce1", slug: "channel-elements", name: "Channel Elements", type: "action", uuid: "Actor.atk.Item.ce1", img: "x.webp",
      system: { slug: "channel-elements", actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["aura", "kineticist", "primal"] }, frequency: null, selfEffect: { uuid: KINETIC_SLUGS.auraEffectUuid, name: "Effect: Kinetic Aura" } },
      flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
    };
    const imp = impulse();
    const weapon = makeWeapon({ id: "w", slug: "fist" });
    const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", feat: [imp], action: [ce], actions: [makeStrike(weapon)] });
    const a = attacker.actor;
    a.items = ["kinetic-gate", "kinetic-aura", "fire-gate", ...(aura ? ["effect-kinetic-aura"] : [])].map((s) => item(s, s.startsWith("effect-") ? "effect" : "feat"));
    a.itemTypes.feat = [...a.itemTypes.feat, ...a.items.filter((i) => i.type === "feat")];
    a.flags = { pf2e: { kineticist: { elements: ["fire"] } } };
    a.rollOptions = { all: { "kinetic-gate:initial:single-gate": true } };
    a.level = 5; a.getActiveTokens = () => [{}];
    const flags = {};
    a.getFlag = (_s, k) => flags[k];
    a.setFlag = vi.fn(async (_s, k, v) => { flags[k] = v; });
    a.createEmbeddedDocuments = vi.fn(async (_t, [src]) => { if (createFails) throw new Error("denied"); return [{ id: "e1", ...src }]; });
    globalThis.fromUuid = vi.fn(async (uuid) => ({ uuid, name: "Effect: Kinetic Aura", slug: "effect-kinetic-aura", toObject: AURA_SOURCE }));
    const foe = makeCombatant({ id: "opp", gx: 1, gy: 0, disposition: 1 });
    Object.assign(foe.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
    const combat = makeCombat(attacker, [foe], { picks: [{ type: "feat", slug: "channel-elements", targetId: null, rationale: "r" }] });
    combat.turns = [attacker, foe];
    for (const c of [attacker, foe]) c.parent = combat;
    a.combat = combat;
    return { attacker, combat, flags, ce };
  }

  it("is a real candidate only while the aura is down", async () => {
    const down = setup({ aura: false });
    expect((await getPendingAgentTurn(down.combat)).candidates.some((c) => c.id === "feat:ce1")).toBe(true);
    const up = setup({ aura: true });
    expect((await getPendingAgentTurn(up.combat)).candidates.some((c) => c.id === "feat:ce1")).toBe(false);
  });
  it("creates the system's own aura effect (radius pre-chosen), spends one action, marks the round, posts the card and re-fetches the turn's picks", async () => {
    const { attacker, combat, flags, ce } = setup();
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:ce1", "r");
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.name).toBe("Effect: Kinetic Aura");
    expect(source.system.rules[0].selection).toBe(10);
    expect(source.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(ce.toMessage).toHaveBeenCalled();
    expect(flags.auraChannelRound).toBe(combat.round);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2, maneuverPicks: null });
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record.result.text).toBe("Channel Elements: kinetic aura up (fire)");
  });
  it("a failed effect creation spends nothing and does not mark the round", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { combat, flags } = setup({ createFails: true });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:ce1", "r");
    expect(turnState(combat).actionsRemaining).toBe(3);
    expect(flags.auraChannelRound).toBeUndefined();
  });
});
