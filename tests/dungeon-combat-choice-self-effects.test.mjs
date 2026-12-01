import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyAgentDecision, computeSelfEffectVocabularyEntries, cleanupAgentSelfEffects, sweepOrphanedGrantedConditions } from "../scripts/dungeon-combat.mjs";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { afterCandidateRebuild } from "./helpers/after-candidate-rebuild.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #991: Hunt Runelord, Come and Get Me, Intensified Element Stance -- the
// self-effects whose effect carries a ChoiceSet or the Off-Guard GrantItem.
// Rule shapes copied from the pf2e 8.5.0 feat-effects pack.

const MODULE_ID = "pf2e-dungeon-crawl";
const real = JSON.parse(readFileSync(new URL("./fixtures/choice-granted-effects-real.json", import.meta.url), "utf8"));
const EFFECT_UUIDS = {
  "hunt-runelord": "Compendium.pf2e.feat-effects.Item.Effect: Hunt Runelord",
  "come-and-get-me": "Compendium.pf2e.feat-effects.Item.Effect: Come and Get Me",
  "intensified-element-stance": "Compendium.pf2e.feat-effects.Item.Stance: Intensified Element Stance",
};
const EFFECT_KEYS = { "hunt-runelord": "huntRunelord", "come-and-get-me": "comeAndGetMe", "intensified-element-stance": "intensifiedElementStance" };
const FEATS = {
  "hunt-runelord": { name: "Hunt Runelord", type: "action", traits: ["concentrate"], frequency: { max: 1, per: "day", value: 1 } },
  "come-and-get-me": { name: "Come and Get Me", type: "feat", traits: ["barbarian", "concentrate", "rage"], frequency: null },
  "intensified-element-stance": { name: "Intensified Element Stance", type: "feat", traits: ["druid", "stance"], frequency: null },
};

function effectDoc(slug) {
  const key = EFFECT_KEYS[slug];
  const src = real[key];
  return {
    slug: `effect-${slug}`,
    system: structuredClone(src.system),
    toObject: () => ({ _id: "src", name: src.name, type: "effect", system: { ...structuredClone(src.system), traits: { value: [] } } }),
  };
}

function item(slug) {
  const f = FEATS[slug];
  return {
    id: `${slug}-id`,
    uuid: `Actor.atk.Item.${slug}-id`,
    slug,
    name: f.name,
    type: f.type,
    system: { actionType: { value: "action" }, actions: { value: 1 }, selfEffect: { uuid: EFFECT_UUIDS[slug] }, frequency: f.frequency ? { ...f.frequency } : null, traits: { value: f.traits }, rules: [] },
    flags: { pf2e: { rulesSelections: {} } },
    getOriginData: () => ({ rollOptions: [`origin:item:${slug}`] }),
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
}

const rage = { id: "rg", slug: "effect-rage", system: { traits: { value: [] }, context: null } };
const mkActor = ({ feats = [], effect = [], rollOptions = [] } = {}) => ({
  type: "character",
  getRollOptions: () => rollOptions,
  items: [],
  conditions: [],
  itemTypes: { action: feats.filter((i) => i.type === "action"), feat: feats.filter((i) => i.type === "feat"), effect },
});

beforeEach(() => {
  installGlobals();
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const slug = Object.keys(EFFECT_UUIDS).find((k) => EFFECT_UUIDS[k] === uuid);
    return slug ? effectDoc(slug) : null;
  });
});

describe("computeSelfEffectVocabularyEntries: choice feats (#991)", () => {
  it("offers one entry per Thassilonian school for Hunt Runelord, even though its effect lasts days", async () => {
    const entries = await computeSelfEffectVocabularyEntries(mkActor({ feats: [item("hunt-runelord")] }), 3);
    expect(entries).toHaveLength(7);
    expect(entries.map((e) => e.slug)).toContain("hunt-runelord:envy");
    expect(entries[0]).toMatchObject({ baseSlug: "hunt-runelord", itemId: "hunt-runelord-id", choice: { ruleIndex: 0, value: "envy" }, frequencyLabel: "1/day" });
    expect(entries[0].effectSummary).toContain("[");
  });

  it("does not offer Hunt Runelord once its daily use is spent, or while raging (concentrate)", async () => {
    const spent = item("hunt-runelord");
    spent.system.frequency.value = 0;
    expect(await computeSelfEffectVocabularyEntries(mkActor({ feats: [spent] }), 3)).toEqual([]);
    expect(await computeSelfEffectVocabularyEntries(mkActor({ feats: [item("hunt-runelord")], effect: [rage] }), 3)).toEqual([]);
  });

  it("offers Intensified Element Stance one entry per PREPARED element, valued by damage type", async () => {
    const actor = mkActor({ feats: [item("intensified-element-stance")], rollOptions: ["prepare-elemental-medicine:fire", "prepare-elemental-medicine:wood"] });
    const entries = await computeSelfEffectVocabularyEntries(actor, 3);
    expect(entries.map((e) => e.slug).sort()).toEqual(["intensified-element-stance:cold", "intensified-element-stance:fire"]);
    expect(entries.every((e) => e.traits.includes("stance"))).toBe(true);
  });

  it("offers nothing for Intensified Element Stance when no elemental medicine was prepared", async () => {
    expect(await computeSelfEffectVocabularyEntries(mkActor({ feats: [item("intensified-element-stance")] }), 3)).toEqual([]);
  });

  it("offers Come and Get Me only while raging, as one plain entry naming the Off-Guard downside", async () => {
    expect(await computeSelfEffectVocabularyEntries(mkActor({ feats: [item("come-and-get-me")] }), 3)).toEqual([]);
    const entries = await computeSelfEffectVocabularyEntries(mkActor({ feats: [item("come-and-get-me")], effect: [rage] }), 3);
    expect(entries).toHaveLength(1);
    expect(entries[0].slug).toBe("come-and-get-me");
    expect(entries[0].choice).toBeUndefined();
    expect(entries[0].effectSummary).toContain("Off-Guard");
  });

  it("does not re-offer an effect that is already active", async () => {
    const active = { id: "e1", slug: "effect-come-and-get-me", system: { traits: { value: [] }, context: null } };
    expect(await computeSelfEffectVocabularyEntries(mkActor({ feats: [item("come-and-get-me")], effect: [rage, active] }), 3)).toEqual([]);
  });

  it("keeps excluding a ChoiceSet effect that is not on the reviewed list", async () => {
    const other = { ...item("hunt-runelord"), slug: "some-other-feat" };
    globalThis.fromUuid = vi.fn(async () => effectDoc("hunt-runelord"));
    other.system.selfEffect = { uuid: "x" };
    expect(await computeSelfEffectVocabularyEntries(mkActor({ feats: [other] }), 3)).toEqual([]);
  });
});

describe("pick plumbing for choice entries (#991)", () => {
  it("gives each choice its own candidate id and carries the choice", () => {
    const entry = (value) => ({ itemId: "h1", slug: `hunt-runelord:${value}`, baseSlug: "hunt-runelord", choice: { ruleIndex: 0, value, label: value }, name: "Hunt Runelord", cost: 1, traits: [] });
    const vocabulary = buildFeatVocabulary({ selfEffectEntries: [entry("envy"), entry("wrath")] });
    const candidates = buildFeatCandidates({ featVocabulary: vocabulary, picks: [{ type: "feat", slug: "hunt-runelord:wrath", targetId: null }, { type: "feat", slug: "hunt-runelord:envy", targetId: null }] });
    expect(candidates.map((c) => c.id)).toEqual(["feat:h1:wrath", "feat:h1:envy"]);
    expect(candidates[0]).toMatchObject({ slug: "hunt-runelord", choice: { value: "wrath" } });
  });
});

describe("applyAgentDecision: choice self-effects (#991)", () => {
  function setup({ slug, rollOptions = [], effect = [], pickSlug = slug }) {
    const it = item(slug);
    const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", action: it.type === "action" ? [it] : [], effect });
    if (it.type === "feat") attacker.actor.itemTypes.feat = [it];
    attacker.actor.getRollOptions = () => rollOptions;
    attacker.actor.items = [];
    const opponent = makeCombatant({ id: "opp", gx: 1, gy: 0, disposition: 1 });
    const combat = makeCombat(attacker, [opponent], { picks: [{ type: "feat", slug: pickSlug, targetId: null, rationale: "r" }] });
    return { attacker, combat, item: it };
  }

  it("writes the school into the ChoiceSet's selection before creation, so the system never prompts", async () => {
    const { attacker, combat, item: it } = setup({ slug: "hunt-runelord", pickSlug: "hunt-runelord:greed" });
    await applyAgentDecision(combat, "atk", "feat:hunt-runelord-id:greed", "r");
    expect(attacker.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[0].selection).toBe("greed");
    expect(source.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(it.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(turnState(combat).actionsRemaining).toBe(2);
  });

  it("writes the element's damage type for Intensified Element Stance", async () => {
    const { attacker, combat } = setup({ slug: "intensified-element-stance", rollOptions: ["prepare-elemental-medicine:water"], pickSlug: "intensified-element-stance:sonic" });
    await applyAgentDecision(combat, "atk", "feat:intensified-element-stance-id:sonic", "r");
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[0].selection).toBe("sonic");
    expect(source.flags.pf2e.rulesSelections.damageType).toBe("sonic");
  });

  it("aborts without spending the action when the chosen element is no longer prepared", async () => {
    const { attacker, combat } = setup({ slug: "intensified-element-stance", rollOptions: ["prepare-elemental-medicine:water"], pickSlug: "intensified-element-stance:sonic" });
    afterCandidateRebuild(combat, () => {
      attacker.actor.getRollOptions = () => [];
    });
    await applyAgentDecision(combat, "atk", "feat:intensified-element-stance-id:sonic", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("creates Come and Get Me flagged to end with the combat, with its Off-Guard GrantItem intact", async () => {
    const { attacker, combat } = setup({ slug: "come-and-get-me", effect: [rage] });
    await applyAgentDecision(combat, "atk", "feat:come-and-get-me-id", "r");
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true });
    expect(source.system.rules.find((r) => r.key === "GrantItem").uuid).toBe("Compendium.pf2e.conditionitems.Item.Off-Guard");
  });
});

describe("combat-end cleanup (#991)", () => {
  it("removes an endsWithCombat effect whatever its duration", async () => {
    const e = { id: "e1", flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true } }, system: { duration: { unit: "minutes" } } };
    const kept = { id: "e2", flags: { [MODULE_ID]: { agentSelfEffect: true } }, system: { duration: { unit: "days" } } };
    const actor = { itemTypes: { effect: [e, kept] }, items: [], deleteEmbeddedDocuments: vi.fn() };
    await cleanupAgentSelfEffects({ combatants: [{ actor }] });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e1"]);
  });
});

describe("orphaned granted-item sweep (#991)", () => {
  const cond = (id, grantedBy, extra = {}) => ({ id, name: "Off-Guard", type: "condition", flags: { pf2e: { grantedBy: grantedBy ? { id: grantedBy } : null } }, ...extra });
  const actorWith = (items) => ({ name: "A", items, deleteEmbeddedDocuments: vi.fn(async () => {}) });

  it("deletes a condition whose granting item is gone from THAT actor", async () => {
    const actor = actorWith([cond("c1", "gone"), { id: "x", type: "effect", flags: {} }]);
    await sweepOrphanedGrantedConditions({ combatants: [{ actor }] });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["c1"]);
  });

  it("leaves a granted condition whose granting effect is still present", async () => {
    const actor = actorWith([cond("c1", "e1"), { id: "e1", type: "effect", flags: {} }]);
    await sweepOrphanedGrantedConditions({ combatants: [{ actor }] });
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("never removes a condition just because ANOTHER actor has an item with the granter's id", async () => {
    const a = actorWith([cond("c1", "e1")]);
    const b = actorWith([{ id: "e1", type: "effect", flags: {} }]);
    await sweepOrphanedGrantedConditions({ combatants: [{ actor: a }, { actor: b }] });
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["c1"]);
    expect(b.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("ignores items nobody granted and non-condition granted items", async () => {
    const actor = actorWith([cond("c1", null), { id: "w", type: "weapon", flags: { pf2e: { grantedBy: { id: "gone" } } } }]);
    await sweepOrphanedGrantedConditions({ combatants: [{ actor }] });
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a sweep error on one actor never blocks the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = actorWith([cond("c1", "gone")]);
    bad.deleteEmbeddedDocuments.mockRejectedValue(new Error("boom"));
    const ok = actorWith([cond("c2", "gone")]);
    await expect(sweepOrphanedGrantedConditions({ combatants: [{ actor: bad }, { actor: ok }] })).resolves.toBeUndefined();
    expect(ok.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["c2"]);
  });

  it("runs as part of cleanupAgentSelfEffects", async () => {
    const actor = { ...actorWith([cond("c1", "gone")]), itemTypes: { effect: [] } };
    await cleanupAgentSelfEffects({ combatants: [{ actor }] });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["c1"]);
  });
});
