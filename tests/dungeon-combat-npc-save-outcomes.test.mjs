import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, cleanupAgentSelfEffects } from "../scripts/dungeon-combat.mjs";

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

function makeCombatant({ id, gx, gy, disposition, level = 1, outcome = "failure", items = [], traits = [] }) {
  const flags = { agentControlled: true };
  const conditions = [];
  const actor = {
    type: "npc",
    level,
    conditions,
    items,
    itemTypes: { weapon: [], action: items, feat: [], effect: [] },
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
    },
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

function setup({ item = abilityItem(), outcomes = { pc1: "failure" }, pcTraits = {}, pick = { type: "npcAbility", slug: "hag-touch", targetId: "pc1", rationale: "r" } } = {}) {
  const npc = makeCombatant({ id: "hag", gx: 0, gy: 0, disposition: -1, level: 5, items: [item] });
  const pcs = Object.entries(outcomes).map(([id, outcome], i) => makeCombatant({ id, gx: 1, gy: i, disposition: 1, outcome, traits: pcTraits[id] ?? [] }));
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
