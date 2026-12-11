import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, applyConditionWithReactions, cleanupAgentSelfEffects, computeReadyNpcAbilities, runSaveOutcomeTurnStart, runCounteractCurseMessage } from "../scripts/dungeon-combat.mjs";
import { NPC_REACTION_OVERRIDES } from "../scripts/npc-reaction-overrides.mjs";

// #987: the custom save outcomes through the real applyAgentDecision ->
// getPendingAgentTurn path (harness copied from
// dungeon-combat-npc-ability-penalty-execution.test.mjs), with the real
// ability texts from the audit slice.

const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const realItem = (actor, name, id = "ab1") => {
  const e = entries.find((x) => x.actor === actor && x.name === name);
  return abilityItem({ id, name, description: e.item.system.description.value, actions: e.item.system.actions.value, traits: e.item.system.traits.value });
};
const MODULE = "pf2e-dungeon-crawl";

const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];


function makeToken({ x, y, disposition }) {
  return { x, y, disposition, width: 1, height: 1, update: vi.fn(), move: vi.fn() };
}

function makeCombatant({ id, gx, gy, disposition, level = 1, outcome = "failure", items = [], traits = [], conditionSlugs = [], effects = [] }) {
  const flags = { agentControlled: true };
  const conditions = conditionSlugs.map((slug) => ({ slug, value: null }));
  const actor = {
    type: "npc",
    level,
    conditions,
    items,
    itemTypes: { weapon: [], action: items, feat: [], effect: effects },
    skills: {},
    attributes: { immunities: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    increaseCondition: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, data) => data),
    uuid: `Actor.${id}`,
    traits: new Set(traits),
    isImmuneTo: vi.fn(() => false),
    saves: {
      will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
      fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
      reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
    },
    applyDamage: vi.fn(async () => {}),
    decreaseCondition: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
    system: {
      actions: [],
      traits: { size: { value: "med" } },
      attributes: { hp: { value: 20, max: 20 } },
      movement: { speeds: { land: { value: 30 } } },
    },
  };
  return { id, name: id, isDefeated: false, token: makeToken({ x: gx * G, y: gy * G, disposition }), getFlag: (_m, k) => flags[k], actor };
}

function abilityItem({ id = "ab1", name = "Hag Touch", description, traits = [], frequency = null, actions = 2 } = {}) {
  return {
    id, name, slug: null, type: "action", uuid: `Actor.hag.Item.${id}`, img: "icons/x.webp",
    system: { actionType: { value: "action" }, actions: { value: actions }, traits: { value: traits }, frequency, description: { value: description } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

function setup({ item = abilityItem(), outcomes = { pc1: "failure" }, pcTraits = {}, pcState = {}, pick = { type: "npcAbility", slug: "hag-touch", targetId: "pc1", rationale: "r" } } = {}) {
  const npc = makeCombatant({ id: "hag", gx: 0, gy: 0, disposition: -1, level: 5, items: [item] });
  const pcs = Object.entries(outcomes).map(([id, outcome], i) => makeCombatant({ id, gx: 1, gy: i, disposition: 1, outcome, traits: pcTraits[id] ?? [], ...(pcState[id] ?? {}) }));
  const flags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "hag", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [pick], counter: 1 },
  };
  const combatants = [npc, ...pcs];
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: {
      id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, regions: [],
      createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d, i) => ({ id: `t${i}`, ...d }))),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    },
  };
  return { npc, pcs, combat, item, flags };
}


beforeEach(() => {
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x" } } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = {
    i18n: { format: (k) => k },
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    combats: { has: () => false },
    messages: { contents: [] },
    time: { worldTime: 1000 },
    scenes: { viewed: { id: "s" } },
    packs: new Map(),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const effectsOf = (pc) => pc.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]);
const pick = (slug) => ({ type: "npcAbility", slug, targetId: "pc1", rationale: "r" });

describe("custom save outcomes, end to end (#987)", () => {
  it("Do a Jig! failure leaves a wasteActions marker on the target; a success leaves nothing", async () => {
    const { pcs, combat } = setup({ item: realItem("Gnome Bard", "Do a Jig!"), outcomes: { pc1: "failure" }, pick: pick("do-a-jig") });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    const [marker] = effectsOf(pcs[0]);
    expect(marker.flags[MODULE].saveOutcome).toEqual({ kind: "wasteActions", n: 1 });
    expect(marker.flags[MODULE].agentSelfEffect).toBe(true);

    const ok = setup({ item: realItem("Gnome Bard", "Do a Jig!"), outcomes: { pc1: "success" }, pick: pick("do-a-jig") });
    await applyAgentDecision(ok.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(ok.pcs[0])).toEqual([]);
  });

  it("Mask of Fate: success is a consumed-once penalty, critical failure rolls twice for every save in the window", async () => {
    const success = setup({ item: realItem("Divine Warden of Pharasma", "Mask of Fate"), outcomes: { pc1: "success" }, pick: pick("mask-of-fate") });
    await applyAgentDecision(success.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(success.pcs[0])[0].system.rules).toEqual([
      expect.objectContaining({ key: "FlatModifier", selector: "saving-throw", value: -1, removeAfterRoll: true, predicate: ["item:trait:divine", { or: ["origin:deity:slug:pharasma", "origin:servant-of:pharasma"] }] }),
    ]);
    const crit = setup({ item: realItem("Divine Warden of Pharasma", "Mask of Fate"), outcomes: { pc1: "criticalFailure" }, pick: pick("mask-of-fate") });
    await applyAgentDecision(crit.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(crit.pcs[0])[0].system.rules).toEqual([
      expect.objectContaining({ key: "RollTwice", keep: "lower", removeAfterRoll: false }),
    ]);
  });

  it("All Becomes Flame: a DamageAlteration for the failure's hour, and the 1-day immunity", async () => {
    const { pcs, combat, flags } = setup({ item: realItem("Cinder Dragon (Ancient)", "All Becomes Flame"), outcomes: { pc1: "failure" }, pick: pick("all-becomes-flame") });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    const [curse] = effectsOf(pcs[0]);
    expect(curse.system.rules[0]).toEqual({ key: "DamageAlteration", selectors: ["damage"], mode: "override", property: "damage-type", value: "fire" });
    expect(curse.system.duration).toEqual({ value: 1, unit: "hours", expiry: "turn-start", sustained: false });
    expect(flags.npcAbilityImmunity).toBeTruthy();
  });

  it("Drown failure restricts the target to the escape save (no Remaining Air item: reported for the GM)", async () => {
    const { pcs, combat } = setup({ item: realItem("Sarglagon", "Drown"), outcomes: { pc1: "failure" }, pick: pick("drown") });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    const markers = effectsOf(pcs[0]);
    expect(markers).toHaveLength(1);
    expect(markers[0].flags[MODULE].saveOutcome).toEqual(expect.objectContaining({ kind: "restrictActions", save: "fortitude", dc: 26, abilityName: "Drown" }));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("#987: applying breath failed"), expect.any(String));
  });

  it("Drown critical failure applies Unconscious and starts suffocating with the escape save", async () => {
    const { pcs, combat } = setup({ item: realItem("Sarglagon", "Drown"), outcomes: { pc1: "criticalFailure" }, pick: pick("drown") });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(pcs[0].actor.increaseCondition).toHaveBeenCalledWith("unconscious");
    const [marker] = effectsOf(pcs[0]);
    expect(marker.flags[MODULE].saveOutcome).toEqual({ kind: "suffocating", checks: 0, escape: { save: "fortitude", dc: 26 } });
  });
});

describe("Curse of Darkness end to end (#1096)", () => {
  const burning = { slug: "persistent-damage", system: { persistent: { damageType: "cold" } } };
  const prepare = (outcome, traits = []) => {
    const s = setup({ item: realItem("Owb", "Curse of Darkness"), outcomes: { pc1: outcome }, pcTraits: { pc1: traits }, pick: pick("curse-of-darkness") });
    const actor = s.pcs[0].actor;
    actor.itemTypes.condition = [burning];
    actor.itemTypes.effect = [];
    let n = 0;
    actor.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d) => ({ ...d, id: `new-${++n}` })));
    s.pcs[0].token.setFlag = vi.fn(async () => {});
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ _id: "src", name: "Light Blindness", type: "action", system: {}, flags: {} }) }));
    return s;
  };

  it("a failed save curses the victim, grants Light Blindness and records the 1-minute immunity", async () => {
    const { pcs, combat, flags } = prepare("failure");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    const [item, curse] = effectsOf(pcs[0]);
    expect(item.name).toBe("Light Blindness");
    expect(curse.flags[MODULE].curse).toMatchObject({ sourceAbility: "Curse of Darkness", counteractDC: 23, removableOnlyBy: null, grantedItemIds: ["new-1"] });
    expect(pcs[0].token.setFlag).toHaveBeenCalledWith(MODULE, "tokenFilter", "grayscale");
    expect(flags.npcAbilityImmunity.ab1.pc1).toBe(1000 + 60);
  });

  it("a successful save still gives the 1-minute immunity but no curse", async () => {
    const { pcs, combat, flags } = prepare("success");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(pcs[0])).toEqual([]);
    expect(flags.npcAbilityImmunity.ab1.pc1).toBe(1000 + 60);
  });

  it("a caligni victim's curse is Wish-only", async () => {
    const { pcs, combat } = prepare("criticalFailure", ["caligni"]);
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(pcs[0])[1].flags[MODULE].curse.removableOnlyBy).toBe("wish");
  });
});

describe("combat-end cleanup of curses (#1096)", () => {
  it("removes a timed agent effect that is unlimited but keeps an unlimited curse", async () => {
    const timedCurse = { id: "t", flags: { [MODULE]: { agentSelfEffect: true, curse: { sourceAbility: "x" } } }, system: { duration: { unit: "hours" } } };
    const unlimitedCurse = { id: "u", flags: { [MODULE]: { agentSelfEffect: true, curse: { sourceAbility: "Curse of Darkness" } } }, system: { duration: { unit: "unlimited" } } };
    const unlimitedPlain = { id: "p", flags: { [MODULE]: { agentSelfEffect: true } }, system: { duration: { unit: "unlimited" } } };
    const actor = { itemTypes: { effect: [timedCurse, unlimitedCurse, unlimitedPlain] }, items: [], deleteEmbeddedDocuments: vi.fn() };
    await cleanupAgentSelfEffects({ combatants: [{ actor }] });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["p"]);
  });
});

describe("aura-linked save abilities end to end (#1097)", () => {
  const conditionCalls = (pc) => pc.actor.increaseCondition.mock.calls.map((c) => c[0]);
  const whispers = () => ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
  const focus = (actor, name, setupArgs = {}) =>
    setup({ item: realItem(actor, name), pick: pick(name === "Focus Gaze" ? "focus-gaze" : "focus-beauty"), ...setupArgs });
  const auraOf = (npc) => ({ flags: { [MODULE]: { auraSlug: "nymphs-beauty", auraSourceActorUuid: npc.actor.uuid } } });

  it("Medusa's Focus Gaze petrifies a failed save by an already-Slowed target", async () => {
    const { pcs, combat } = focus("Medusa", "Focus Gaze", { pcState: { pc1: { conditionSlugs: ["slowed"] } } });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(pcs[0])).toEqual(["petrified"]);
    expect(whispers()).toContain("petrified permanently because the target was already slowed");
  });

  it("on a target that was not already Slowed a failed save only Slows it", async () => {
    const { pcs, combat } = focus("Medusa", "Focus Gaze");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(pcs[0])).toEqual(["slowed"]);
    expect(whispers()).not.toContain("petrified");
  });

  it("a prior-state lookup error never applies the greater effect and tells the GM", async () => {
    const { pcs, combat } = focus("Medusa", "Focus Gaze");
    pcs[0].actor.hasCondition = () => { throw new Error("lookup exploded"); };
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(pcs[0])).toEqual(["slowed"]);
    expect(whispers()).toContain("prior-state lookup failed");
  });

  it("a success never applies the greater block, even on an already-Slowed target", async () => {
    const { pcs, combat } = focus("Medusa", "Focus Gaze", { outcomes: { pc1: "success" }, pcState: { pc1: { conditionSlugs: ["slowed"] } } });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(pcs[0])).toEqual([]);
  });

  it("a queen's failed Focus Beauty on an unaffected target applies the aura effect and its normal condition", async () => {
    const { pcs, combat } = focus("Dryad Queen", "Focus Beauty");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    const created = effectsOf(pcs[0]);
    expect(created.map((e) => e.flags[MODULE].saveOutcome?.kind)).toEqual(["auraMarker"]);
    expect(created[0].flags[MODULE]).toMatchObject({ auraSlug: "nymphs-beauty", auraSourceActorUuid: "Actor.hag", agentSelfEffect: true });
    expect(conditionCalls(pcs[0])).toEqual(["immobilized"]);
    expect(whispers()).not.toContain("hostile actions");
  });

  it("with the aura already on the target the Dryad Queen's greater effect lands, with its GM note", async () => {
    const { npc, pcs, combat } = focus("Dryad Queen", "Focus Beauty");
    pcs[0].actor.itemTypes.effect.push(auraOf(npc));
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(pcs[0]).map((e) => e.flags[MODULE].saveOutcome?.kind)).toEqual(["auraMarker", "hostileActionBlock"]);
    expect(whispers()).toContain("this creature can't use hostile actions against her for 1 hour");
  });

  it("the Naiad Queen's greater effect Blinds with an unlimited, dismissible marker the GM removes", async () => {
    const { npc, pcs, combat } = focus("Naiad Queen", "Focus Beauty");
    pcs[0].actor.itemTypes.effect.push(auraOf(npc));
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(pcs[0])).toContain("blinded");
    const marker = effectsOf(pcs[0]).find((e) => e.flags[MODULE].saveOutcome?.kind === "untilVisionRestored");
    expect(marker.system.duration.unit).toBe("unlimited");
    expect(marker.flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(marker.flags[MODULE].dismissible).toEqual({ sourceActorUuid: "Actor.hag", sourceTokenUuid: null, conditions: ["blinded"] });
  });

  it("the Hesperid Queen's greater effect Stuns, Flees for an hour and leaves a timed memory marker (#1214)", async () => {
    const { npc, pcs, combat } = focus("Hesperid Queen", "Focus Beauty");
    pcs[0].actor.itemTypes.effect.push(auraOf(npc));
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(pcs[0])).toEqual(expect.arrayContaining(["stunned", "fleeing"]));
    const created = effectsOf(pcs[0]);
    expect(created.map((e) => e.flags[MODULE].saveOutcome?.kind)).toEqual(expect.arrayContaining(["auraMarker", "memoryLoss"]));
    const memory = created.find((e) => e.flags[MODULE].saveOutcome?.kind === "memoryLoss");
    expect(memory.system.duration).toMatchObject({ value: 1, unit: "hours" });
    expect(memory.flags[MODULE].saveOutcome.notifyOnExpiry).toBe(true);
    expect(memory.flags[MODULE].agentSelfEffect).toBeUndefined();
  });

  it("the Hesperid Queen's normal failure applies no Fleeing and no memory marker (#1214)", async () => {
    const { pcs, combat } = focus("Hesperid Queen", "Focus Beauty");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(pcs[0])).toEqual(["stunned"]);
    expect(effectsOf(pcs[0]).map((e) => e.flags[MODULE].saveOutcome?.kind)).toEqual(["auraMarker"]);
  });

  it("the Lampad Queen's greater effect adds the intensified-confusion marker; the normal failure does not (#1214)", async () => {
    const greater = focus("Lampad Queen", "Focus Beauty");
    greater.pcs[0].actor.itemTypes.effect.push(auraOf(greater.npc));
    await applyAgentDecision(greater.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(greater.pcs[0])).toEqual(["confused"]);
    const kinds = effectsOf(greater.pcs[0]).map((e) => e.flags[MODULE].saveOutcome?.kind);
    expect(kinds).toEqual(["auraMarker", "noteMarker"]);
    expect(effectsOf(greater.pcs[0])[1].name).toBe("Confusion intensified: no flat check to recover when damaged");
    const normal = focus("Lampad Queen", "Focus Beauty");
    await applyAgentDecision(normal.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(normal.pcs[0]).map((e) => e.flags[MODULE].saveOutcome?.kind)).toEqual(["auraMarker"]);
  });

  it("Thanadaemon: not frightened is Frightened 2 (no incapacitation on the save); already frightened is Fleeing 1d4 rounds under incapacitation", async () => {
    const plain = focus("Thanadaemon", "Focus Gaze");
    await applyAgentDecision(plain.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(plain.pcs[0])).toEqual(["frightened"]);
    expect(plain.pcs[0].actor.saves.will.roll.mock.calls[0][0].extraRollOptions).not.toContain("incapacitation");

    const scared = focus("Thanadaemon", "Focus Gaze", { pcState: { pc1: { conditionSlugs: ["frightened"] } } });
    await applyAgentDecision(scared.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(conditionCalls(scared.pcs[0])).toEqual(["fleeing"]);
    expect(scared.pcs[0].actor.saves.will.roll.mock.calls[0][0].extraRollOptions).toContain("incapacitation");
    const expiry = scared.combat.getFlag(MODULE, "npcAbilityExpiry");
    expect(expiry[0]).toMatchObject({ conditionSlug: "fleeing", expiresAtWorldTime: 1012 });
  });
});

describe("aura-linked turn limits, immunity and counteract (#1097)", () => {
  const focus = (actor, name, setupArgs = {}) =>
    setup({ item: realItem(actor, name), pick: pick(name === "Focus Gaze" ? "focus-gaze" : "focus-beauty"), ...setupArgs });
  const usedFlag = (flags, name, ids) => {
    flags.agentTurnState.usedOnTargets = { [name]: ids };
  };

  it("the first Focus Beauty records the target on the turn state; the same target again is refused with no save and no action spent", async () => {
    const first = focus("Dryad Queen", "Focus Beauty");
    await applyAgentDecision(first.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(first.flags.agentTurnState.usedOnTargets).toEqual({ "Focus Beauty": ["pc1"] });
    expect(first.flags.agentTurnState.actionsRemaining).toBe(2);

    const second = focus("Dryad Queen", "Focus Beauty");
    usedFlag(second.flags, "Focus Beauty", ["pc1"]);
    await applyAgentDecision(second.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(second.pcs[0].actor.saves.will.roll).not.toHaveBeenCalled();
    expect(second.pcs[0].actor.increaseCondition).not.toHaveBeenCalled();
    expect(second.flags.agentTurnState.actionsRemaining).toBe(3);
  });

  it("a different target the same turn works", async () => {
    const { flags, pcs, combat } = focus("Dryad Queen", "Focus Beauty", { outcomes: { pc1: "failure", pc2: "failure" } });
    usedFlag(flags, "Focus Beauty", ["pc2"]);
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(pcs[0].actor.saves.will.roll).toHaveBeenCalled();
    expect(flags.agentTurnState.usedOnTargets).toEqual({ "Focus Beauty": ["pc2", "pc1"] });
  });

  it("the candidate list marks an already-used target as not offered", () => {
    const { npc, pcs, combat, flags } = focus("Dryad Queen", "Focus Beauty", { outcomes: { pc1: "failure", pc2: "failure" } });
    usedFlag(flags, "Focus Beauty", ["pc1"]);
    const { readySingleTargetAbilities } = computeReadyNpcAbilities(combat, npc, pcs);
    expect(readySingleTargetAbilities[0].immuneIds).toEqual(["pc1"]);
  });

  it("Medusa's immunity lasts until the start of her next turn: set after the save, the target is not offered until then", async () => {
    const { npc, pcs, combat, flags } = focus("Medusa", "Focus Gaze");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(flags.npcAbilityTurnImmunity.ab1.pc1).toEqual({ round: 2, turn: 0 });
    expect(computeReadyNpcAbilities(combat, npc, pcs).readySingleTargetAbilities[0].immuneIds).toEqual(["pc1"]);
    combat.round = 2;
    expect(computeReadyNpcAbilities(combat, npc, pcs).readySingleTargetAbilities[0].immuneIds).toEqual([]);
  });

  describe("Giylea's counteract", () => {
    const disguise = (dc) => ({
      slug: "spell-effect-illusory-disguise", name: "Spell Effect: Illusory Disguise", level: 3,
      system: { traits: { value: ["polymorph"] }, level: { value: 3 }, context: { origin: {} } },
      origin: { spellcasting: { contents: [{ statistic: { dc: { value: dc } } }] } },
      delete: vi.fn(async () => {}),
    });

    it("removes a disguise effect it counteracts and still rolls the save", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.99);
      const effect = disguise(20);
      const { pcs, combat } = focus("Giylea", "Focus Gaze", { pcState: { pc1: { effects: [effect] } } });
      await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
      expect(effect.delete).toHaveBeenCalled();
      expect(pcs[0].actor.saves.will.roll).toHaveBeenCalled();
    });

    it("leaves the disguise on a failed counteract", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0);
      const effect = disguise(60);
      const { pcs, combat } = focus("Giylea", "Focus Gaze", { pcState: { pc1: { effects: [effect] } } });
      await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
      expect(effect.delete).not.toHaveBeenCalled();
      expect(pcs[0].actor.saves.will.roll).toHaveBeenCalled();
    });

    it("with no disguise it notes nothing was countered and still rolls the save", async () => {
      const { pcs, combat } = focus("Giylea", "Focus Gaze");
      await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
      expect(pcs[0].actor.saves.will.roll).toHaveBeenCalled();
      const log = combat.getFlag(MODULE, "agentLog");
      expect(JSON.stringify(log)).toMatch(/nothing to counteract/i);
    });
  });
});

describe("Dismiss for lasting aura effects (#1097)", () => {
  const blindFx = () => ({
    id: "fx1", uuid: "Actor.ally.Item.fx1", name: "Focus Beauty: blinded until vision is restored",
    flags: { [MODULE]: { dismissible: { sourceActorUuid: "Actor.hag", sourceTokenUuid: null, conditions: ["blinded"] } } },
    delete: vi.fn(async () => {}),
  });

  it("the Naiad Queen's lasting blindness posts a GM card with a Dismiss button", async () => {
    const { npc, pcs, combat } = setup({ item: realItem("Naiad Queen", "Focus Beauty"), pick: pick("focus-beauty") });
    pcs[0].actor.itemTypes.effect.push({ flags: { [MODULE]: { auraSlug: "nymphs-beauty", auraSourceActorUuid: npc.actor.uuid } } });
    pcs[0].actor.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d) => ({ ...d, uuid: "Actor.pc1.Item.made" })));
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    const cards = ChatMessage.create.mock.calls.map((c) => c[0]).filter((m) => m.flags?.[MODULE]?.auraDismissCard);
    expect(cards).toHaveLength(1);
    expect(cards[0].content).toContain("data-aura-dismiss");
  });

  it("offers Dismiss only for a dismissible effect on an ally, and executing it ends the effect and the condition", async () => {
    const item = abilityItem({ id: "ab1", name: "Strike", description: "<p>nothing</p>" });
    const npc = makeCombatant({ id: "hag", gx: 0, gy: 0, disposition: -1, level: 5, items: [item] });
    const fx = blindFx();
    const ally = makeCombatant({ id: "ally", gx: 1, gy: 0, disposition: -1, effects: [fx] });
    const pc = makeCombatant({ id: "pc1", gx: 2, gy: 0, disposition: 1, effects: [{ ...blindFx(), id: "fx2", uuid: "Actor.pc1.Item.fx2" }] });
    const flags = {
      dungeonSlot: "slot-1",
      agentTurnState: { combatantId: "hag", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "dismissBeauty", slug: "dismiss-beauty", rationale: "r" }], counter: 1 },
    };
    const combatants = [npc, ally, pc];
    const combat = {
      id: "combat-1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
      getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; },
      scene: { id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, regions: [], createEmbeddedDocuments: vi.fn(async () => []), deleteEmbeddedDocuments: vi.fn(async () => {}) },
    };
    ally.actor.decreaseCondition = vi.fn(async () => {});
    await applyAgentDecision(combat, "hag", `dismissBeauty:${fx.uuid}`, "r");
    expect(fx.delete).toHaveBeenCalled();
    expect(ally.actor.decreaseCondition).toHaveBeenCalledWith("blinded", { forceRemove: true });
    expect(pc.actor.itemTypes.effect[0].delete).not.toHaveBeenCalled();
    expect(flags.agentTurnState.actionsRemaining).toBe(2);
  });
});

// #1103: afflictions (module-owned marker, stage engine) and the GM-noted overrides.
describe("affliction exposure end to end (#1103)", () => {
  const table = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => table }));
    globalThis.CONFIG.Dice = { rolls: [class DamageRoll { constructor(f) { this.f = f; } async evaluate() { this.total = 3; return this; } }] };
  });
  const prepare = (actorName, abilityName, slug, outcome) => {
    const area = abilityName === "Spit Venom";
    const s = setup({ item: realItem(actorName, abilityName), outcomes: { pc1: outcome }, pick: area ? { type: "npcAbility", slug, targetId: null, rationale: "r" } : pick(slug) });
    const actor = s.pcs[0].actor;
    actor.itemTypes.effect = [];
    actor.system.attributes.immunities = [];
    let n = 0;
    actor.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d) => ({ ...d, id: `new-${++n}`, update: vi.fn(async () => {}) })));
    return s;
  };
  const whispersText = () => globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");

  it("Spit Venom on a failed Reflex and failed initial Fortitude leaves the marker at stage 1 with Enfeebled 1 and damage", async () => {
    const { pcs, combat } = prepare("Jungle Drake", "Spit Venom", "spit-venom", "failure");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    const marker = effectsOf(pcs[0]).find((e) => e.flags?.[MODULE]?.affliction);
    expect(marker.flags[MODULE].affliction).toMatchObject({ slug: "jungle-drake-venom" });
    expect(pcs[0].actor.increaseCondition).toHaveBeenCalledWith("enfeebled", { value: 1 });
    expect(pcs[0].actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(pcs[0].actor.saves.fortitude.roll).toHaveBeenCalled();
  });

  it("a success on the ability's own save is not exposed", async () => {
    const { pcs, combat } = prepare("Jungle Drake", "Spit Venom", "spit-venom", "success");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(effectsOf(pcs[0]).some((e) => e.flags?.[MODULE]?.affliction)).toBe(false);
  });

  it("Flash Web: Immobilized, Sickened 1, numbing toxin stage 1, and the Sickened-lock marker (#1663)", async () => {
    const { pcs, combat } = prepare("Shriezyx", "Flash Web", "flash-web", "failure");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    const calls = pcs[0].actor.increaseCondition.mock.calls.map((c) => c[0]);
    expect(calls).toEqual(expect.arrayContaining(["immobilized", "sickened", "clumsy"]));
    expect(effectsOf(pcs[0]).some((e) => e.flags?.[MODULE]?.affliction?.slug === "numbing-toxin")).toBe(true);
    const web = effectsOf(pcs[0]).find((e) => e.flags?.[MODULE]?.flashWeb);
    expect(web?.flags[MODULE].flashWeb).toMatchObject({ lockedCondition: "sickened", escapeDc: 20 });
    expect(whispersText()).not.toContain("the module does not enforce this");
  });

  it("Flash Web: a success applies no marker and no conditions (#1663)", async () => {
    const { pcs, combat } = prepare("Shriezyx", "Flash Web", "flash-web", "success");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(pcs[0]).some((e) => e.flags?.[MODULE]?.flashWeb)).toBe(false);
  });

  it("Flash Web: a critical failure gets the same marker as a failure (#1663)", async () => {
    const { pcs, combat } = prepare("Shriezyx", "Flash Web", "flash-web", "criticalFailure");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(pcs[0]).some((e) => e.flags?.[MODULE]?.flashWeb?.lockedCondition === "sickened")).toBe(true);
  });

  it("Steal Breath: every degree leaves a 60 s marker, restricting speech on all but a critical success (#1664)", async () => {
    for (const [outcome, restricts] of [["criticalSuccess", false], ["success", true], ["failure", true], ["criticalFailure", true]]) {
      const { pcs, combat } = prepare("Kurobozu", "Steal Breath", "steal-breath", outcome);
      pcs[0].actor.hasCondition = (slug) => slug === "unconscious";
      await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
      const markers = effectsOf(pcs[0]).filter((e) => e.flags?.[MODULE]?.stealBreath);
      expect(markers, outcome).toHaveLength(1);
      expect(markers[0].flags[MODULE].stealBreath.restrictsSpeech, outcome).toBe(restricts);
      expect(markers[0].system.description.value, outcome).toMatch(/reeks of carrion/);
      expect(/can't speak/.test(markers[0].system.description.value), outcome).toBe(restricts);
    }
  });

  it("Steal Breath: exposed to black apoxia on every degree, and the outcome is reported (#1664: no GM notes)", async () => {
    for (const outcome of ["criticalSuccess", "success", "failure"]) {
      globalThis.ChatMessage.create.mockClear();
      const { pcs, combat } = prepare("Kurobozu", "Steal Breath", "steal-breath", outcome);
      pcs[0].actor.hasCondition = (slug) => slug === "unconscious";
      await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
      const exposed = effectsOf(pcs[0]).some((e) => e.flags?.[MODULE]?.affliction?.slug === "black-apoxia");
      // A critical/plain success on the initial save is not afflicted, but the exposure was still rolled.
      expect(pcs[0].actor.saves.fortitude.roll.mock.calls.length, outcome).toBeGreaterThanOrEqual(2);
      if (outcome === "failure") expect(exposed).toBe(true);
      expect(whispersText(), outcome).toMatch(outcome === "criticalSuccess" ? /reeks of carrion/ : /can't speak for 1 minute/);
    }
  });

  it("Steal Breath is never offered against a target that is not paralyzed, slowed, stunned or unconscious", async () => {
    const { pcs, combat } = prepare("Kurobozu", "Steal Breath", "steal-breath", "failure");
    pcs[0].actor.hasCondition = () => false;
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(pcs[0].actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("combat end removes a pending exposure and keeps a started affliction", async () => {
    const mk = (id, pending) => ({ id, type: "effect", flags: { [MODULE]: { affliction: { slug: id, pending, stage: pending ? 0 : 1 } } }, system: { duration: { unit: "unlimited" } } });
    const actor = { name: "pc", itemTypes: { effect: [mk("pending-one", true), mk("started-one", false)] }, items: [], deleteEmbeddedDocuments: vi.fn(async () => {}) };
    await cleanupAgentSelfEffects({ combatants: [{ actor }] });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["pending-one"]);
  });

  it("the turn-start seam rolls a due recurring save and raises the stage", async () => {
    const record = { slug: "numbing-toxin", name: "Numbing Toxin", pending: false, stage: 1, stageStartedAt: 990, lastSaveAt: 990, afflictedAt: 990, appliedConditions: [{ slug: "clumsy", value: 1 }], nextSaveBonus: 0 };
    const marker = { id: "m1", type: "effect", name: "Numbing Toxin (Stage 1)", flags: { [MODULE]: { affliction: record } }, system: {}, update: vi.fn(async (u) => { Object.assign(marker.flags[MODULE], { affliction: u[`flags.${MODULE}.affliction`] ?? marker.flags[MODULE].affliction }); }) };
    const { pcs, combat } = setup({ outcomes: { pc1: "failure" } });
    pcs[0].actor.itemTypes.effect = [marker];
    pcs[0].actor.system.attributes.immunities = [];
    combat.combatant = pcs[0];
    await runSaveOutcomeTurnStart(combat);
    expect(marker.flags[MODULE].affliction.stage).toBe(2);
    expect(pcs[0].actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });

  it("the shared counteract listener applies a Treat Poison success to the victim's affliction", async () => {
    const record = { slug: "numbing-toxin", name: "Numbing Toxin", pending: false, stage: 1, stageStartedAt: 990, lastSaveAt: 990, afflictedAt: 990, appliedConditions: [], nextSaveBonus: 0 };
    const marker = { id: "m1", type: "effect", name: "x", flags: { [MODULE]: { affliction: record } }, system: {}, update: vi.fn(async (u) => { marker.flags[MODULE].affliction = u[`flags.${MODULE}.affliction`]; }) };
    const victim = { name: "Victim", itemTypes: { effect: [marker] } };
    globalThis.fromUuid = vi.fn(async () => victim);
    const message = { flags: { pf2e: { context: { type: "skill-check", options: ["action:treat-poison"], outcome: "success", target: { actor: "Actor.victim" } } } } };
    await runCounteractCurseMessage(message);
    expect(marker.flags[MODULE].affliction.nextSaveBonus).toBe(2);
  });
});

describe("condition source tag (#1607)", () => {
  it("a condition spec with sourceFamily leaves the flag on the created condition item", async () => {
    const { pcs, combat } = setup();
    const item = { slug: "slowed", setFlag: vi.fn(async () => {}) };
    pcs[0].actor.increaseCondition = vi.fn(async () => item);
    await applyConditionWithReactions(combat, pcs[0], { slug: "slowed", value: 1, durationSeconds: 60, sourceFamily: "petrifyingGaze" }, { source: pcs[0] });
    expect(item.setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", "petrifyingGaze");
  });

  it("a spec without sourceFamily writes no flag", async () => {
    const { pcs, combat } = setup();
    const item = { slug: "slowed", setFlag: vi.fn(async () => {}) };
    pcs[0].actor.increaseCondition = vi.fn(async () => item);
    await applyConditionWithReactions(combat, pcs[0], { slug: "slowed", value: 1 }, { source: pcs[0] });
    expect(item.setFlag).not.toHaveBeenCalled();
  });

  it("an existing Slowed is never retro-tagged", async () => {
    const { pcs, combat } = setup({ pcState: { pc1: { conditionSlugs: ["slowed"] } } });
    pcs[0].actor.getCondition = vi.fn(() => ({ slug: "slowed", value: 1 }));
    const item = { slug: "slowed", setFlag: vi.fn(async () => {}) };
    pcs[0].actor.increaseCondition = vi.fn(async () => item);
    const result = await applyConditionWithReactions(combat, pcs[0], { slug: "slowed", value: 1, sourceFamily: "petrifyingGaze" }, { source: pcs[0] });
    expect(result).toBe(false);
    expect(item.setFlag).not.toHaveBeenCalled();
  });
});

describe("Petrifying Gaze per-target history end to end (#1607)", () => {
  const FAMILY = "petrifyingGaze";
  const conditionCalls = (pc) => pc.actor.increaseCondition.mock.calls.map((c) => c[0]);
  const whispers = () => ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
  const tag = (family) => ({ slug: "slowed", value: 1, flags: { [MODULE]: { sourceFamily: family } } });
  const gaze = (creature, { slowed = null, outcome = "failure", blinded = false } = {}) => {
    const s = setup({ item: realItem(creature, "Petrifying Gaze"), pick: pick("petrifying-gaze"), outcomes: { pc1: outcome } });
    const items = [...(slowed ? [slowed] : []), ...(blinded ? [{ slug: "blinded", value: null }] : [])];
    const actor = s.pcs[0].actor;
    actor.itemTypes.condition = items;
    actor.conditions = items;
    actor.hasCondition = (slug) => items.some((i) => i.slug === slug);
    actor.getCondition = vi.fn((slug) => items.find((i) => i.slug === slug) ?? null);
    const made = { slug: "slowed", setFlag: vi.fn(async () => {}) };
    actor.increaseCondition = vi.fn(async () => made);
    return { ...s, made };
  };
  const run = (s) => applyAgentDecision(s.combat, "hag", "npcAbility:ab1:pc1", "r");

  it("the first failure applies a Slowed 1 tagged petrifyingGaze with a 60 s expiry", async () => {
    const s = gaze("Basilisk");
    await run(s);
    expect(s.pcs[0].actor.increaseCondition).toHaveBeenCalledWith("slowed", { value: 1 });
    expect(s.made.setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", FAMILY);
    expect(s.combat.getFlag(MODULE, "npcAbilityExpiry")[0]).toMatchObject({ conditionSlug: "slowed", expiresAtWorldTime: 1060 });
    expect(conditionCalls(s.pcs[0])).toEqual(["slowed"]);
  });

  it("a failure against a tagged Slowed petrifies and notes the blood restoration", async () => {
    const s = gaze("Black Dracolisk", { slowed: tag(FAMILY) });
    await run(s);
    expect(conditionCalls(s.pcs[0])).toEqual(["petrified"]);
    expect(whispers()).toMatch(/permanently petrified/);
    expect(whispers()).toMatch(/1 hour old/);
  });

  it("a critical failure behaves as a failure, both ways", async () => {
    const first = gaze("Basilisk", { outcome: "criticalFailure" });
    await run(first);
    expect(conditionCalls(first.pcs[0])).toEqual(["slowed"]);
    const second = gaze("Basilisk", { outcome: "criticalFailure", slowed: tag(FAMILY) });
    await run(second);
    expect(conditionCalls(second.pcs[0])).toEqual(["petrified"]);
  });

  it("a success or critical success changes nothing, even against a tagged Slowed", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const s = gaze("Basilisk", { outcome, slowed: tag(FAMILY) });
      await run(s);
      expect(conditionCalls(s.pcs[0]), outcome).toEqual([]);
    }
  });

  it("a Slowed tagged by Petrifying Glance's own entry (#1646) petrifies", async () => {
    const glanceTag = NPC_REACTION_OVERRIDES.get("petrifying glance")[0].effect.params.failureConditions[0].sourceFamily;
    const s = gaze("Basilisk", { slowed: tag(glanceTag) });
    await run(s);
    expect(conditionCalls(s.pcs[0])).toEqual(["petrified"]);
  });

  it("an untagged Slowed (a spell's) never petrifies, adds nothing and posts no GM note (#1646)", async () => {
    const s = gaze("Basilisk", { slowed: { slug: "slowed", value: 1 } });
    await run(s);
    expect(conditionCalls(s.pcs[0])).toEqual([]);
    expect(s.made.setFlag).not.toHaveBeenCalled();
    expect(whispers()).not.toContain("not tagged");
  });

  it("an untagged Slowed on a success posts no note", async () => {
    const s = gaze("Basilisk", { outcome: "success", slowed: { slug: "slowed", value: 1 } });
    await run(s);
    expect(whispers()).not.toContain("not tagged");
  });

  it("a Slowed tagged by another family does not petrify", async () => {
    const s = gaze("Basilisk", { slowed: tag("somethingElse") });
    await run(s);
    expect(conditionCalls(s.pcs[0])).toEqual([]);
  });

  it("once the tagged Slowed is gone the next failure re-applies Slowed 1", async () => {
    const s = gaze("Red Dracolisk", { slowed: null });
    await run(s);
    expect(conditionCalls(s.pcs[0])).toEqual(["slowed"]);
  });

  it("a target that cannot see the creature (blinded) gets no save", async () => {
    const s = gaze("Basilisk", { blinded: true });
    await run(s);
    expect(s.pcs[0].actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(conditionCalls(s.pcs[0])).toEqual([]);
  });

  it("the save carries the inflicts:slowed and inflicts:petrified options", async () => {
    const s = gaze("Basilisk");
    await run(s);
    const options = s.pcs[0].actor.saves.fortitude.roll.mock.calls[0][0].extraRollOptions;
    expect(options).toEqual(expect.arrayContaining(["inflicts:slowed", "inflicts:petrified"]));
  });
});

describe("Shape Ice alternative check end to end (#1608)", () => {
  const whispersText = () => globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
  const rolls = (pc) => ({ reflex: pc.actor.saves.reflex.roll, acro: pc.actor.skills.acrobatics.roll });
  const prepare = ({ outcomes = { pc1: "failure" }, mods = {} } = {}) => {
    const s = setup({ item: realItem("White Dragon (Young)", "Shape Ice"), outcomes, pick: { type: "npcAbility", slug: "shape-ice", targetId: null, rationale: "r" } });
    for (const pc of s.pcs) {
      const degree = DEGREES.indexOf(outcomes[pc.id]);
      const [reflex, acro] = mods[pc.id] ?? [5, 5];
      pc.actor.saves.reflex.mod = reflex;
      pc.actor.skills = { acrobatics: { mod: acro, roll: vi.fn(async () => ({ degreeOfSuccess: degree })) } };
    }
    // a 5-ft burst on a token's centre: only centres within one square
    globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= 100.5 } }) } };
    return s;
  };

  it("rolls Acrobatics for a target whose Acrobatics is higher, naming it on the card", async () => {
    const { pcs, combat } = prepare({ mods: { pc1: [5, 9] } });
    const result = await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    const r = rolls(pcs[0]);
    expect(r.acro).toHaveBeenCalledTimes(1);
    expect(r.reflex).not.toHaveBeenCalled();
    expect(r.acro.mock.calls[0][0].dc).toEqual({ value: 15 });
    expect(JSON.stringify(result) + whispersText()).toMatch(/rolled Acrobatics \(\+9 vs Reflex \+5\)/);
  });

  it("rolls Reflex when it is higher or tied", async () => {
    const { pcs, combat } = prepare({ outcomes: { pc1: "success", pc2: "success" }, mods: { pc1: [9, 5], pc2: [7, 7] } });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    for (const pc of pcs) {
      expect(rolls(pc).reflex).toHaveBeenCalledTimes(1);
      expect(rolls(pc).acro).not.toHaveBeenCalled();
    }
  });

  it("failure is Prone with no move-off note; success and critical success change nothing", async () => {
    const f = prepare({ outcomes: { pc1: "failure" } });
    await applyAgentDecision(f.combat, "hag", "npcAbility:ab1", "r");
    expect(f.pcs[0].actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(whispersText()).not.toMatch(/move the creature off the ice/);
    for (const outcome of ["success", "criticalSuccess"]) {
      const s = prepare({ outcomes: { pc1: outcome } });
      await applyAgentDecision(s.combat, "hag", "npcAbility:ab1", "r");
      expect(s.pcs[0].actor.increaseCondition, outcome).not.toHaveBeenCalled();
    }
  });

  it("critical failure is Prone plus the move-off GM note", async () => {
    const { pcs, combat } = prepare({ outcomes: { pc1: "criticalFailure" } });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(pcs[0].actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(whispersText()).toMatch(/move the creature off the ice by hand/);
  });

  it("the card notes that a cube of ice or snow was reshaped", async () => {
    const { combat } = prepare();
    const result = await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(JSON.stringify(result) + whispersText()).toMatch(/cube of ice or snow was reshaped/);
  });

  it("a flying creature is untouched; one outside the burst is too; one on the ice is rolled", async () => {
    const { pcs, combat } = prepare({ outcomes: { pc1: "failure", pc2: "failure", pc3: "failure" } });
    pcs[1].token.elevation = 20;
    pcs[2].token.x = 6 * G;
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(rolls(pcs[0]).reflex.mock.calls.length + rolls(pcs[0]).acro.mock.calls.length).toBe(1);
    expect(rolls(pcs[1]).reflex).not.toHaveBeenCalled();
    expect(rolls(pcs[1]).acro).not.toHaveBeenCalled();
    expect(rolls(pcs[2]).reflex).not.toHaveBeenCalled();
    expect(pcs[1].actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("an area ability without groundOnly still includes a flying creature", async () => {
    const s = setup({ item: realItem("Jungle Drake", "Spit Venom"), outcomes: { pc1: "success" }, pick: { type: "npcAbility", slug: "spit-venom", targetId: null, rationale: "r" } });
    globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8")) }));
    s.pcs[0].token.elevation = 20;
    s.pcs[0].actor.itemTypes.effect = [];
    await applyAgentDecision(s.combat, "hag", "npcAbility:ab1", "r");
    expect(s.pcs[0].actor.saves.reflex.roll).toHaveBeenCalled();
  });
});

describe("Steal Knowledge end to end (#1609)", () => {
  const prepare = (outcome) => {
    const s = setup({ item: realItem("Whisper Dragon (Adult)", "Steal Knowledge"), outcomes: { pc1: outcome }, pick: pick("steal-knowledge") });
    s.pcs[0].actor.skills = { arcana: { mod: 6 }, diplomacy: { mod: 11 }, "lore-x": { mod: 20 } };
    return s;
  };

  it("a failed Will save: -1 on the target and +1 on the dragon, both for the target's best core skill", async () => {
    const { npc, pcs, combat } = prepare("failure");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    const [onTarget] = effectsOf(pcs[0]);
    const onDragon = npc.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]).find((e) => e.flags?.[MODULE]?.stealKnowledge);
    expect(onTarget.system.rules[0]).toMatchObject({ selector: "diplomacy", type: "status", value: -1 });
    expect(onDragon.system.rules[0]).toMatchObject({ selector: "diplomacy", type: "status", value: 1 });
  });

  it("a critical failure is -2/+2", async () => {
    const { npc, pcs, combat } = prepare("criticalFailure");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(pcs[0])[0].system.rules[0].value).toBe(-2);
    expect(npc.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]).find((e) => e.flags?.[MODULE]?.stealKnowledge).system.rules[0].value).toBe(2);
  });

  it("a success creates no effect on either side", async () => {
    const { npc, pcs, combat } = prepare("success");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(effectsOf(pcs[0])).toEqual([]);
    expect(npc.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]).filter((e) => e.flags?.[MODULE]?.stealKnowledge)).toEqual([]);
  });
});

describe("Unveil Secret end to end (#1612)", () => {
  const prepare = (outcome, actor = "Whisper Dragon (Adult)") =>
    setup({ item: realItem(actor, "Unveil Secret"), outcomes: { pc1: outcome }, pick: pick("unveil-secret") });
  const markers = (pc) => effectsOf(pc).filter((e) => e.flags?.[MODULE]?.unveilSecret);

  it("a failed Will save: Frightened 1 and the marker naming the dragon", async () => {
    const { npc, pcs, combat } = prepare("failure");
    await applyAgentDecision(combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(pcs[0].actor.increaseCondition).toHaveBeenCalledWith("frightened", expect.anything());
    const [m] = markers(pcs[0]);
    expect(m.name).toBe("Unveil Secret");
    expect(m.flags[MODULE].unveilSecret).toMatchObject({ sourceActorUuid: npc.actor.uuid, lockedCondition: "frightened" });
  });

  it("a critical failure is a failure; a success and a critical success apply nothing", async () => {
    const crit = prepare("criticalFailure", "Whisper Dragon (Ancient)");
    await applyAgentDecision(crit.combat, "hag", "npcAbility:ab1:pc1", "r");
    expect(markers(crit.pcs[0])).toHaveLength(1);
    for (const outcome of ["success", "criticalSuccess"]) {
      const s = prepare(outcome);
      await applyAgentDecision(s.combat, "hag", "npcAbility:ab1:pc1", "r");
      expect(s.pcs[0].actor.increaseCondition).not.toHaveBeenCalled();
      expect(markers(s.pcs[0])).toEqual([]);
    }
  });
});

describe("Corrupt Water end to end (#1610)", () => {
  const potion = (id, level, quantity = 1) => ({
    id, name: id, type: "consumable",
    system: { category: "potion", traits: { value: ["potion"] }, level: { value: level }, quantity },
  });
  const prepare = (outcomes, itemsByPc) => {
    const s = setup({ item: realItem("Black Dragon (Adult)", "Corrupt Water"), outcomes, pick: { ...pick("corrupt-water"), targetId: null } });
    for (const pc of s.pcs) pc.actor.items = itemsByPc[pc.id] ?? [];
    return s;
  };

  it("a creature with no at-risk items makes no save; one with at-risk items rolls Will", async () => {
    const { pcs, combat } = prepare({ pc1: "failure", pc2: "failure", pc3: "success" }, { pc1: [potion("low", 1, 3)], pc2: [potion("equal", 5)], pc3: [potion("low", 2)] });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    // An emanation: every enemy within 90 ft with at-risk items saves.
    expect(pcs[0].actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(pcs[2].actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(pcs[1].actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("nothing is deleted from any creature on a failed save (deletion needs the GM's confirmation)", async () => {
    const { pcs, combat } = prepare({ pc1: "criticalFailure" }, { pc1: [potion("low", 1)] });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(pcs[0].actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(pcs[0].actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("Corrupt Water GM-confirmed destruction (#1610)", () => {
  const potion = (id, level, quantity = 1) => ({
    id, name: `Potion ${id}`, type: "consumable",
    system: { category: "potion", traits: { value: ["potion"] }, level: { value: level }, quantity },
  });
  // A DialogV2.wait stand-in: parses the real form markup into checkboxes, unticks `unticked`, presses the first button.
  const answer = ({ unticked = [], press = "confirm" } = {}) =>
    vi.fn(async (cfg) => {
      const boxes = [...cfg.content.matchAll(/<input[^>]*data-item="[^"]*"[^>]*>/g)].map((m) => ({
        dataset: { item: /data-item="([^"]*)"/.exec(m[0])[1], actor: /data-actor="([^"]*)"/.exec(m[0])[1] },
        checked: /\schecked/.test(m[0]) && !unticked.includes(/data-item="([^"]*)"/.exec(m[0])[1]),
      }));
      const button = cfg.buttons.find((b) => b.action === press);
      return button.callback({}, {}, { element: { querySelectorAll: () => boxes } });
    });
  const prepare = (outcomes, itemsByPc, wait) => {
    const s = setup({ item: realItem("Black Dragon (Adult)", "Corrupt Water"), outcomes, pick: { ...pick("corrupt-water"), targetId: null } });
    for (const pc of s.pcs) {
      pc.actor.items = itemsByPc[pc.id] ?? [];
      pc.actor.id = `actor-${pc.id}`;
      pc.actor.testUserPermission = (u) => u.id === "player1";
    }
    globalThis.game.users = [{ id: "gm1", isGM: true }, { id: "player1", isGM: false }];
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    globalThis.game.i18n.localize = (k) => lang[k] ?? k;
    globalThis.foundry.utils = { escapeHTML: (v) => String(v) };
    globalThis.foundry.applications = { api: { DialogV2: { wait } } };
    return s;
  };
  const created = () => ChatMessage.create.mock.calls.map((c) => c[0]);

  it("confirming with one item unticked deletes only the ticked ones, whispers the owning player (not the GM), and the GM card lists them", async () => {
    const wait = answer({ unticked: ["keep"] });
    const { pcs, combat } = prepare({ pc1: "failure" }, { pc1: [potion("gone", 1, 3), potion("keep", 2), potion("high", 9)] }, wait);
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(wait).toHaveBeenCalledTimes(1);
    expect(pcs[0].actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(pcs[0].actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["gone"]);
    const toPlayer = created().filter((m) => (m.whisper ?? []).includes("player1"));
    expect(toPlayer).toHaveLength(1);
    expect(toPlayer[0].whisper).not.toContain("gm1");
    expect(toPlayer[0].content).toContain("Potion gone");
    expect(toPlayer[0].content).not.toContain("Potion keep");
    const gmCards = created().filter((m) => (m.whisper ?? []).includes("gm1") && /Potion gone/.test(m.content));
    expect(gmCards.length).toBeGreaterThan(0);
    expect(gmCards.every((m) => !/DC/.test(m.content))).toBe(true);
  });

  it("cancelling deletes nothing and notes that no items were destroyed", async () => {
    const wait = answer({ press: "cancel" });
    const { pcs, combat } = prepare({ pc1: "criticalFailure" }, { pc1: [potion("a", 1)] }, wait);
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(wait).toHaveBeenCalledTimes(1);
    expect(pcs[0].actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(created().some((m) => /no items destroyed/i.test(m.content))).toBe(true);
    expect(created().some((m) => (m.whisper ?? []).includes("player1"))).toBe(false);
  });

  it("no failed creature means no dialog", async () => {
    const wait = answer();
    const { pcs, combat } = prepare({ pc1: "success" }, { pc1: [potion("a", 1)] }, wait);
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(pcs[0].actor.saves.will.roll).toHaveBeenCalled();
    expect(wait).not.toHaveBeenCalled();
    expect(pcs[0].actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a non-GM client never opens the dialog and deletes nothing", async () => {
    const wait = answer();
    const { pcs, combat } = prepare({ pc1: "failure" }, { pc1: [potion("a", 1)] }, wait);
    globalThis.game.user.isGM = false;
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(wait).not.toHaveBeenCalled();
    expect(pcs[0].actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
