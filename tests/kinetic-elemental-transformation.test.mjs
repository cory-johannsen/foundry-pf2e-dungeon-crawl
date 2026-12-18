/**
 * #1857: Elemental Transformation -- a kineticist whose kinetic gate is deactivated is
 * affected by the system's own Spell Effect: Elemental Form, element preset to its
 * kinetic element, at the highest rank up to half its level rounded up. Real pf2e
 * 8.7.2 data (the pack is the truth); stubs only for the Foundry document layer.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { elementalFormRank, kineticState, classifyImpulseState } from "../scripts/kinetic-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META, featStateMeta } from "../scripts/feat-action-allowlist.mjs";
import { explainTargetedFeat, parseTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { computeElementalTransformationEntries, computeTargetedActionVocabularyEntries, applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const FEAT_FILE = `${PACKS}/feats/class/kineticist/level-10/elemental-transformation.json`;
const EFFECT_FILE = `${PACKS}/spell-effects/spell-effect-elemental-form.json`;
const HAVE_DATA = existsSync(FEAT_FILE) && existsSync(EFFECT_FILE);
const EFFECT_UUID = "Compendium.pf2e.spell-effects.Item.Qp0dlhJaCzXIx73r";

const realFeat = () => JSON.parse(readFileSync(FEAT_FILE, "utf8"));
const realEffect = () => JSON.parse(readFileSync(EFFECT_FILE, "utf8"));

function featItem(over = {}) {
  const doc = realFeat();
  const sys = doc.system;
  const item = {
    id: "et1", type: "feat", slug: "elemental-transformation", name: doc.name, uuid: "Actor.k.Item.et1", img: "x.webp",
    system: {
      slug: "elemental-transformation", actionType: sys.actionType, actions: sys.actions, traits: { value: sys.traits.value },
      frequency: { ...sys.frequency }, selfEffect: null, rules: [],
      description: { value: over.description ?? sys.description.value },
    },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}),
  };
  item.update = vi.fn(async (patch) => { if (patch["system.frequency.value"] !== undefined) item.system.frequency.value = patch["system.frequency.value"]; });
  return item;
}

const slugItem = (slug, type = "feat", extra = {}) => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } }, ...extra });

function kineticActor({ aura = false, level = 10, elements = ["fire"], effects = [], flags = {}, feat = featItem() } = {}) {
  const gates = elements.map((e) => `${e}-gate`);
  const featSlugs = ["kinetic-gate", "kinetic-aura", ...gates];
  const feats = [...featSlugs.map((s) => slugItem(s)), feat];
  const effectItems = [...(aura ? [slugItem("effect-kinetic-aura", "effect")] : []), ...effects];
  return {
    type: "character", level,
    items: [...feats, ...effectItems],
    itemTypes: { feat: feats, action: [], effect: effectItems },
    flags: { pf2e: { kineticist: { elements } } },
    rollOptions: { all: { "kinetic-gate:initial:single-gate": elements.length === 1 } },
    combat: { round: 2 },
    getFlag: (_s, k) => flags[k],
    setFlag: vi.fn(async (_s, k, v) => { flags[k] = v; }),
    unsetFlag: vi.fn(async () => {}),
    getActiveTokens: () => [{}],
    system: { actions: [] },
  };
}
const turn = (actionsRemaining = 3) => ({ actionsRemaining, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false });

describe("elementalFormRank (#1857)", () => {
  it("is half the level rounded up, capped at 10, and null below the spell's own rank 5", () => {
    expect(elementalFormRank(9)).toBe(5);
    expect(elementalFormRank(10)).toBe(5);
    expect(elementalFormRank(11)).toBe(6);
    expect(elementalFormRank(20)).toBe(10);
    expect(elementalFormRank(25)).toBe(10);
    expect(elementalFormRank(8)).toBeNull();
    expect(elementalFormRank(1)).toBeNull();
    expect(elementalFormRank(undefined)).toBeNull();
    expect(elementalFormRank(Number.NaN)).toBeNull();
  });
});

describe.skipIf(!HAVE_DATA)("the shipped entry against the real 8.7.2 data", () => {
  it("is the one reviewed kineticist entry, gated on the deactivated gate", () => {
    expect([...FEAT_ALLOWLIST.kineticist]).toEqual(["elemental-transformation", "clear-as-air", "fresh-produce", "walk-through-the-conflagration"]);
    expect(FEAT_STATE_META["elemental-transformation"]).toEqual({
      requires: [{ type: "gateDeactivated" }],
      spellEffectSelf: { effectUuid: EFFECT_UUID, choiceFlag: "spellEffectElementalForm" },
    });
    expect(featStateMeta("elemental-transformation")).not.toBeNull();
  });
  it("the real feat parses to a spellEffectSelf descriptor with the reviewed requires", () => {
    expect(parseTargetedFeat(featItem())).toMatchObject({
      shape: "spellEffectSelf", cost: 1, requires: [{ type: "gateDeactivated" }],
      params: { effectUuid: EFFECT_UUID, choiceFlag: "spellEffectElementalForm" },
    });
  });
  it("the real effect carries the ChoiceSet flag and a BattleForm per element, bracketed from rank 5", () => {
    const fx = realEffect();
    const choice = fx.system.rules.find((r) => r.key === "ChoiceSet");
    expect(choice.flag).toBe("spellEffectElementalForm");
    expect(choice.choices.map((c) => c.value)).toEqual(["air", "earth", "fire", "metal", "water", "wood"]);
    expect(fx.system.level.value).toBe(5);
    for (const r of fx.system.rules.filter((x) => x.key === "BattleForm")) expect(r.brackets.map((b) => b.start)).toEqual([5, 6, 7]);
  });
  it("a changed feat text disables the entry (the text is the pin)", () => {
    const real = realFeat().system.description.value;
    for (const drifted of [
      real.replace("up to half your level rounded up", "up to your level"),
      real.replace("Your kinetic gate is deactivated.", "Your kinetic aura is active."),
      real + "<p>You also gain a fly Speed.</p>",
      real.replace("same trait as your kinetic element", "trait of your choice"),
    ]) {
      expect(explainTargetedFeat(featItem({ description: drifted })).descriptor).toBeNull();
    }
    expect(explainTargetedFeat(featItem({ description: real.replace("up to half", "up to a third of") })).reason).toBe("elemental transformation metadata disagrees with the feat text");
  });
  it("the audit classifier reduces the real row to parses-with-state, and a drifted one stays impulse-state", () => {
    const doc = realFeat();
    const entry = (description) => ({ type: "feat", slug: "elemental-transformation", name: doc.name, actionType: "action", actions: 1, traits: doc.system.traits.value, frequency: doc.system.frequency, description });
    expect(classifyImpulseState(entry(doc.system.description.value))).toMatchObject({ outcome: "parses-with-state", shape: "spellEffectSelf", requires: [{ type: "gateDeactivated" }] });
    expect(classifyImpulseState(entry(doc.system.description.value.replace("rounded up", "rounded down"))).outcome).toBe("impulse-state");
  });
});

describe.skipIf(!HAVE_DATA)("offering Elemental Transformation (#1857)", () => {
  it("is offered with the aura off at level 10 with the element and rank", () => {
    const [entry] = computeElementalTransformationEntries(kineticActor({ aura: false, level: 10 }), turn());
    expect(entry).toMatchObject({ itemId: "et1", slug: "elemental-transformation", cost: 1, element: "fire", rank: 5 });
    expect(entry.effectSummary).toContain("Elemental Form");
  });
  it("heightens to half the level rounded up", () => {
    expect(computeElementalTransformationEntries(kineticActor({ level: 15 }), turn())[0]).toMatchObject({ rank: 8 });
    expect(computeElementalTransformationEntries(kineticActor({ level: 20 }), turn())[0]).toMatchObject({ rank: 10 });
  });
  it("is not offered with the aura on", () => {
    expect(computeElementalTransformationEntries(kineticActor({ aura: true }), turn())).toEqual([]);
  });
  it("is not offered to a non-kineticist", () => {
    const actor = kineticActor();
    actor.items = actor.items.filter((i) => i.slug === "elemental-transformation");
    actor.itemTypes.feat = actor.itemTypes.feat.filter((i) => i.slug === "elemental-transformation");
    actor.flags = {};
    expect(computeElementalTransformationEntries(actor, turn())).toEqual([]);
  });
  it("is not offered below level 9 (the heightened rank would be under the spell's own rank 5)", () => {
    expect(computeElementalTransformationEntries(kineticActor({ level: 8 }), turn())).toEqual([]);
  });
  it("is not offered to a kineticist with two elements (the feat requires exactly one; no element is invented)", () => {
    expect(computeElementalTransformationEntries(kineticActor({ elements: ["fire", "water"] }), turn())).toEqual([]);
  });
  it("is not offered with no actions left or with the daily use spent", () => {
    expect(computeElementalTransformationEntries(kineticActor(), turn(0))).toEqual([]);
    const spent = featItem();
    spent.system.frequency.value = 0;
    expect(computeElementalTransformationEntries(kineticActor({ feat: spent }), turn())).toEqual([]);
  });
  it("is not offered while the creature is in a #1077 form or already in Elemental Form", () => {
    const formEffect = slugItem("effect-some-form", "effect", { id: "fx1" });
    const inForm = kineticActor({ effects: [formEffect], flags: { form: { effectUuid: "Actor.k.Item.fx1", name: "Some Form" } } });
    inForm.items.get = (id) => inForm.items.find((i) => i.id === id);
    expect(computeElementalTransformationEntries(inForm, turn())).toEqual([]);
    const already = kineticActor({ effects: [slugItem("spell-effect-elemental-form", "effect")] });
    expect(computeElementalTransformationEntries(already, turn())).toEqual([]);
  });
  it("is not part of the generic targeted-action vocabulary", () => {
    expect(computeTargetedActionVocabularyEntries(kineticActor(), [], turn())).toEqual([]);
  });
  it("buildFeatVocabulary / buildFeatCandidates carry the entry, element and rank included", () => {
    const [entry] = computeElementalTransformationEntries(kineticActor(), turn());
    const vocab = buildFeatVocabulary({ elementalTransformationEntries: [entry], turnState: turn() });
    expect(vocab).toEqual([expect.objectContaining({ type: "feat", kind: "elementalTransformation", slug: "elemental-transformation", targetId: null })]);
    const [c] = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: "elemental-transformation", targetId: null, rationale: "go" }], opponents: [] });
    expect(c).toMatchObject({ id: "feat:et1", kind: "elementalTransformation", cost: 1, element: "fire", rank: 5 });
  });
  it("the new feat kind is classified for the #1554 form restrictions", () => {
    expect(FEAT_KIND_CLASS.elementalTransformation).toBe("other");
  });
});

describe.skipIf(!HAVE_DATA)("executing Elemental Transformation (#1857)", () => {
  function setup({ level = 10, aura = false, elements = ["fire"] } = {}) {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    const feat = featItem();
    const weapon = makeWeapon({ id: "w", slug: "fist" });
    const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(weapon)] });
    const base = kineticActor({ aura, level, elements, feat });
    const a = attacker.actor;
    Object.assign(a, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level, getActiveTokens: () => [{}] });
    a.itemTypes.feat = base.itemTypes.feat;
    a.itemTypes.effect = base.itemTypes.effect;
    const flags = {};
    a.getFlag = (_s, k) => flags[k];
    a.setFlag = vi.fn(async (_s, k, v) => { flags[k] = v; });
    a.unsetFlag = vi.fn(async () => {});
    a.createEmbeddedDocuments = vi.fn(async (_t, [src]) => [{ id: "e1", ...src }]);
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === EFFECT_UUID ? { uuid, name: "Spell Effect: Elemental Form", slug: "spell-effect-elemental-form", toObject: realEffect } : null));
    const foe = makeCombatant({ id: "opp", gx: 1, gy: 0, disposition: 1 });
    Object.assign(foe.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
    const combat = makeCombat(attacker, [foe], { picks: [{ type: "feat", slug: "elemental-transformation", targetId: null, rationale: "r" }] });
    combat.turns = [attacker, foe];
    for (const c of [attacker, foe]) c.parent = combat;
    a.combat = combat;
    return { attacker, combat, flags, feat };
  }

  it("is a real candidate only while the gate is deactivated", async () => {
    expect((await getPendingAgentTurn(setup({ aura: false }).combat)).candidates.some((c) => c.id === "feat:et1")).toBe(true);
    expect((await getPendingAgentTurn(setup({ aura: true }).combat)).candidates.some((c) => c.id === "feat:et1")).toBe(false);
  });
  it("creates the system's Elemental Form effect with the element preset and the rank as its level, spends the action and the daily use", async () => {
    const { attacker, combat, feat, flags } = setup({ level: 10 });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:et1", "r");
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.name).toBe("Spell Effect: Elemental Form");
    const choice = source.system.rules.find((r) => r.key === "ChoiceSet");
    expect(choice.selection).toBe("fire");
    expect(source.flags.pf2e.rulesSelections.spellEffectElementalForm).toBe("fire");
    expect(source.system.level.value).toBe(5);
    expect(source.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(feat.toMessage).toHaveBeenCalled();
    expect(feat.system.frequency.value).toBe(0);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2 });
    // not recorded as a #1077 form
    expect(flags.form).toBeUndefined();
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record.result.text).toContain("fire");
  });
  it("heightens to rank 10 at level 20", async () => {
    const { attacker, combat } = setup({ level: 20 });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:et1", "r");
    expect(attacker.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.level.value).toBe(10);
  });
  it("a second use the same day is refused (the frequency is spent)", async () => {
    const { attacker, combat, feat } = setup();
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:et1", "r");
    expect(feat.system.frequency.value).toBe(0);
    expect(computeElementalTransformationEntries(attacker.actor, turn())).toEqual([]);
  });
  it("a failed effect creation spends nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { attacker, combat, feat } = setup();
    attacker.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:et1", "r");
    expect(feat.system.frequency.value).toBe(1);
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});
