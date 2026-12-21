// #3134: Arcane Cascade (Magus stance, 1 action) is offered to an AI Magus. Its linked effect "Stance: Arcane Cascade" carries a
// ChoiceSet (the stance's damage type), which #914 excluded wholesale, so the stance never reached the vocabulary. Through the REAL
// entry points: getPendingAgentTurn (offering, vocabulary + candidate ids) and applyAgentDecision (execution).
// Rules (pf2e 8.7.2, quoted): "While you're in the stance, your melee Strikes gain the arcane trait ... and deal 1 extra force damage ...
// If you Cast a Spell and then enter Arcane Cascade on the same turn, you can change the damage from the stance to any one damage type
// that spell could deal instead of force."  The AI offers the default, force.
// Fixtures: tests/fixtures/arcane-cascade-real.json (the real action + effect). Every branch has a plain (compendium) and a live-shaped
// fixture: live item `traits` is a Set (pf2e ItemPF2e#traits) while `system.traits.value` stays an array, the effect's derived
// `slug` is "stance-arcane-cascade" with no `system.slug`, `actor.class.slug` is "magus", `actor.items` is a Collection.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

const real = JSON.parse(readFileSync(new URL("./fixtures/arcane-cascade-real.json", import.meta.url), "utf8"));
const EFFECT_UUID = real.action.system.selfEffect.uuid;
const MODULE_ID = "pf2e-dungeon-crawl";
const SHAPES = [["plain", false], ["live", true]];

let api;
beforeAll(async () => {
  api = await import("../scripts/dungeon-combat.mjs");
});

function effectDoc(live) {
  const system = structuredClone(real.effect.system);
  return {
    ...(live ? { slug: "stance-arcane-cascade" } : {}),
    name: real.effect.name,
    system,
    toObject: () => ({ _id: "src", name: real.effect.name, type: "effect", system: { ...structuredClone(system), traits: { value: [] } } }),
  };
}

function cascadeItem(live) {
  const item = {
    id: "ac-id",
    uuid: "Actor.mag.Item.ac-id",
    slug: "arcane-cascade",
    name: "Arcane Cascade",
    type: "action",
    system: { ...structuredClone(real.action.system), ...(live ? { slug: "arcane-cascade" } : {}), frequency: null, rules: [] },
    flags: { pf2e: { rulesSelections: {} } },
    getOriginData: () => ({ rollOptions: ["origin:item:arcane-cascade"] }),
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
  if (live) item.traits = new Set(item.system.traits.value);
  return item;
}

class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
}

function setup({ live, effect = [], picks = [], actionsRemaining = 3, noAction = false }) {
  const item = cascadeItem(live);
  const attacker = makeCombatant({ id: "mag", gx: 0, gy: 0, disposition: -1, type: "character", action: noAction ? [] : [item], effect });
  attacker.actor.getRollOptions = () => [];
  attacker.actor.items = live ? new Collection(noAction ? [] : [[item.id, item]]) : [];
  if (live) attacker.actor.class = { slug: "magus" };
  const opponent = makeCombatant({ id: "opp", gx: 3, gy: 0, disposition: 1 });
  const combat = makeCombat(attacker, [opponent], { picks, actionsRemaining });
  return { attacker, combat, item };
}

const stanceEffect = (id, slug) => ({ id, slug, name: "Stance: x", type: "effect", system: { traits: { value: ["stance"] }, context: null } });

beforeEach(() => {
  installGlobals();
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [] }) }));
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === EFFECT_UUID ? effectDoc(globalThis.__live) : null));
});

describe.each(SHAPES)("Arcane Cascade offered to an AI Magus (#3134), %s shape", (_n, live) => {
  beforeEach(() => { globalThis.__live = live; });

  it("computeSelfEffectVocabularyEntries offers exactly one entry: the default force damage type", async () => {
    const { attacker } = setup({ live });
    const entries = await api.computeSelfEffectVocabularyEntries(attacker.actor, 3);
    expect(entries.map((e) => e.slug)).toEqual(["arcane-cascade:force"]);
    expect(entries[0]).toMatchObject({ baseSlug: "arcane-cascade", itemId: "ac-id", cost: 1, choice: { ruleIndex: 0, value: "force" } });
    expect(entries[0].traits).toContain("stance");
  });

  it("getPendingAgentTurn lists the stance in featVocabulary and as a candidate once picked", async () => {
    const { combat } = setup({ live, picks: [{ type: "feat", slug: "arcane-cascade:force", targetId: null, rationale: "r" }] });
    const pending = await api.getPendingAgentTurn(combat);
    expect(pending.featVocabulary.map((e) => e.slug)).toContain("arcane-cascade:force");
    expect(pending.candidates.map((c) => c.id)).toContain("feat:ac-id:force");
  });

  it("is not offered with no action left", async () => {
    const { attacker } = setup({ live });
    expect(await api.computeSelfEffectVocabularyEntries(attacker.actor, 0)).toEqual([]);
  });

  it("is not offered while already in the stance", async () => {
    // live: the derived slug matches; plain (no derived slug on the linked doc): the effect's origin item is the action.
    const active = live ? stanceEffect("st", "stance-arcane-cascade") : { ...stanceEffect("st", undefined), system: { traits: { value: ["stance"] }, context: { origin: { item: "Actor.mag.Item.ac-id" } } } };
    const { attacker } = setup({ live, effect: [active] });
    expect(await api.computeSelfEffectVocabularyEntries(attacker.actor, 3)).toEqual([]);
  });

  it("is offered from another stance and names that stance to replace", async () => {
    const { attacker } = setup({ live, effect: [stanceEffect("other", "stance-mountain-stance")] });
    const entries = await api.computeSelfEffectVocabularyEntries(attacker.actor, 3);
    expect(entries.map((e) => e.slug)).toEqual(["arcane-cascade:force"]);
    expect(entries[0].replacesStance).toBe("other");
  });

  it("is not offered to an actor without the action", async () => {
    const { attacker } = setup({ live, noAction: true });
    expect(await api.computeSelfEffectVocabularyEntries(attacker.actor, 3)).toEqual([]);
  });

  it("applyAgentDecision bakes force into the ChoiceSet, spends one action, posts the card", async () => {
    const { attacker, combat, item } = setup({ live, picks: [{ type: "feat", slug: "arcane-cascade:force", targetId: null, rationale: "r" }] });
    await api.applyAgentDecision(combat, "mag", "feat:ac-id:force", "r");
    expect(attacker.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[0]).toMatchObject({ key: "ChoiceSet", selection: "force" });
    expect(source.flags.pf2e.rulesSelections.stanceArcaneCascade).toBe("force");
    expect(source.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(item.toMessage).toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(2);
  });

  it("applyAgentDecision ends the previous stance", async () => {
    const { attacker, combat } = setup({ live, effect: [stanceEffect("other", "stance-mountain-stance")], picks: [{ type: "feat", slug: "arcane-cascade:force", targetId: null, rationale: "r" }] });
    await api.applyAgentDecision(combat, "mag", "feat:ac-id:force", "r");
    expect(attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["other"]);
  });

  it("refuses a forged non-force damage type (the AI never picks an unreviewed type) and spends nothing", async () => {
    const { attacker, combat } = setup({ live, picks: [{ type: "feat", slug: "arcane-cascade:fire", targetId: null, rationale: "r" }] });
    await api.applyAgentDecision(combat, "mag", "feat:ac-id:fire", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});

describe("executeSelfEffectFeat re-validates the pick itself (#3134)", () => {
  it.each(SHAPES)("%s shape: a forged fire pick reaching the executor creates nothing; force creates the stance", async (_n, live) => {
    globalThis.__live = live;
    const { executeSelfEffectFeat } = await import("../scripts/combat-leaves-2.mjs");
    const { attacker } = setup({ live });
    const candidate = (value) => ({ itemId: "ac-id", choice: { ruleIndex: 0, value, label: value }, replacesStance: null });
    expect((await executeSelfEffectFeat(attacker, candidate("fire"))).performed).toBe(false);
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect((await executeSelfEffectFeat(attacker, candidate("force"))).performed).toBe(true);
    expect(attacker.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
});

describe("Arcane Cascade offer: vocabulary coverage and null actor (#3134)", () => {
  beforeEach(() => { globalThis.__live = true; });

  it("the entry the allowlist produces is a vocabulary candidate id", async () => {
    const { attacker } = setup({ live: true });
    const entries = await api.computeSelfEffectVocabularyEntries(attacker.actor, 3);
    const vocabulary = buildFeatVocabulary({ selfEffectEntries: entries });
    expect(vocabulary.map((v) => v.slug)).toContain("arcane-cascade:force");
    expect(CHOICE_EFFECT_ALLOWLIST["arcane-cascade"]).toBeDefined();
  });

  it("a null actor offers nothing", async () => {
    expect(await api.computeSelfEffectVocabularyEntries(null, 3)).toEqual([]);
  });

  it("the allowlist entry takes its choices from the spell cast this turn (#3146), not a fixed list", () => {
    expect(CHOICE_EFFECT_ALLOWLIST["arcane-cascade"].choicesFrom).toBe("lastSpellCast");
    expect(CHOICE_EFFECT_ALLOWLIST["arcane-cascade"].allowedChoices).toBeUndefined();
  });
});

describe("Arcane Cascade against the pinned pf2e data (#3134)", () => {
  const data = checkPf2eDataDir();
  it.skipIf(!data.ok)("the committed fixture still matches the pack's action and effect", async () => {
    const { readFileSync: rf } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = data.packsDir;
    const action = JSON.parse(rf(join(dir, "actions/class/magus/arcane-cascade.json"), "utf8"));
    const effect = JSON.parse(rf(join(dir, "feat-effects/stance-arcane-cascade.json"), "utf8"));
    expect(action.system.selfEffect).toEqual(real.action.system.selfEffect);
    expect(effect.system.rules).toEqual(real.effect.system.rules);
    expect(action.system.traits.value).toContain("stance");
  });
});

// #3146: the types offered are force plus each damage type of the spell cast this very round and turn. The actor is the live shape: the
// stamp is an actor flag, and the combat the actor sits in is reached through `actor.combatant.combat`.
describe.each(SHAPES)("Arcane Cascade offered in each type the cast spell could deal (#3146), %s shape", (_n, live) => {
  beforeEach(() => { globalThis.__live = live; });
  const withStamp = (stamp, opts = {}) => {
    const made = setup({ live, ...opts });
    made.attacker.actor.getFlag = (_m, k) => (k === "lastSpellCast" ? stamp : undefined);
    made.attacker.actor.combatant = { combat: made.combat };
    return made;
  };
  const fresh = (types) => ({ round: 1, turn: 0, type: types[0], types });

  it("a fire-and-cold spell cast this turn offers force, fire and cold", async () => {
    const { attacker } = withStamp(fresh(["fire", "cold"]));
    const entries = await api.computeSelfEffectVocabularyEntries(attacker.actor, 3);
    expect(entries.map((e) => e.slug).sort()).toEqual(["arcane-cascade:cold", "arcane-cascade:fire", "arcane-cascade:force"]);
    expect(entries.find((e) => e.slug === "arcane-cascade:cold")).toMatchObject({ choice: { value: "cold" } });
  });
  it("force is offered first, so a model that takes the first option keeps today's behaviour", async () => {
    const { attacker } = withStamp(fresh(["fire"]));
    const entries = await api.computeSelfEffectVocabularyEntries(attacker.actor, 3);
    expect(entries[0].slug).toBe("arcane-cascade:force");
  });
  it.each([["a spell cast last turn", { round: 1, turn: 1, type: "fire", types: ["fire"] }], ["a spell cast last round", { round: 0, turn: 0, type: "fire", types: ["fire"] }], ["no spell", undefined]])("%s offers force only", async (_name, stamp) => {
    const { attacker } = withStamp(stamp);
    expect((await api.computeSelfEffectVocabularyEntries(attacker.actor, 3)).map((e) => e.slug)).toEqual(["arcane-cascade:force"]);
  });
  it("a type outside the effect's own options (an invented one, or weapon damage) is dropped", async () => {
    const { attacker } = withStamp(fresh(["fire", "banana", "weapon-damage"]));
    expect((await api.computeSelfEffectVocabularyEntries(attacker.actor, 3)).map((e) => e.slug).sort()).toEqual(["arcane-cascade:fire", "arcane-cascade:force"]);
  });
  it("the offer is still capped per feat", async () => {
    const { attacker } = withStamp(fresh(["acid", "cold", "electricity", "fire", "sonic", "mental", "poison", "spirit", "vitality", "void"]));
    expect((await api.computeSelfEffectVocabularyEntries(attacker.actor, 3)).length).toBeLessThanOrEqual(8);
  });
  it("applyAgentDecision bakes the chosen type into the ChoiceSet and the effect's selection", async () => {
    const { attacker, combat } = withStamp(fresh(["fire", "cold"]), { picks: [{ type: "feat", slug: "arcane-cascade:cold", targetId: null, rationale: "r" }] });
    await api.applyAgentDecision(combat, "mag", "feat:ac-id:cold", "r");
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[0]).toMatchObject({ key: "ChoiceSet", selection: "cold" });
    expect(source.flags.pf2e.rulesSelections.stanceArcaneCascade).toBe("cold");
  });
  it("a stale or forged pick (a type not currently offered) is refused and spends nothing", async () => {
    for (const stamp of [undefined, fresh(["fire"]), { round: 1, turn: 1, type: "cold", types: ["cold"] }]) {
      const { attacker, combat } = withStamp(stamp, { picks: [{ type: "feat", slug: "arcane-cascade:cold", targetId: null, rationale: "r" }] });
      await api.applyAgentDecision(combat, "mag", "feat:ac-id:cold", "r");
      expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(turnState(combat).actionsRemaining).toBe(3);
    }
  });
  it("the executor re-validates against the stamp when it runs, not when it was offered", async () => {
    const { executeSelfEffectFeat } = await import("../scripts/combat-leaves-2.mjs");
    const { attacker, combat } = withStamp(fresh(["fire", "cold"]));
    attacker.combat = combat;
    const candidate = (value) => ({ itemId: "ac-id", choice: { ruleIndex: 0, value, label: value }, replacesStance: null });
    expect((await executeSelfEffectFeat(attacker, candidate("cold"))).performed).toBe(true);
    attacker.actor.getFlag = () => undefined;
    expect((await executeSelfEffectFeat(attacker, candidate("cold"))).performed).toBe(false);
  });
});
