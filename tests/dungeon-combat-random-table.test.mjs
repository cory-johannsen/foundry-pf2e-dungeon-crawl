import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { setSpellEffectIndex } from "../scripts/npc-random-table.mjs";
import { clearSpellOutcomeResolutions, setSpellOutcomeResolution, configureSpellOutcome, loadSpellEquivalents } from "../scripts/npc-spell-outcome.mjs";
import { parseDegreeBlock } from "../scripts/npc-ability-parse.mjs";

// #988 (random-table execution) -- harness copied from dungeon-combat-npc-save-outcomes.test.mjs: the custom save outcomes through the real applyAgentDecision ->
// getPendingAgentTurn path (harness copied from
// dungeon-combat-npc-ability-penalty-execution.test.mjs), with the real
// ability texts from the audit slice.

const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const realItem = (actor, name, id = "ab1") => {
  const e = entries.find((x) => x.actor === actor && x.name === name);
  return abilityItem({ id, name, description: e.item.system.description.value, actions: e.item.system.actions.value, traits: e.item.system.traits.value });
};
const MODULE = "pf2e-dungeon-crawl";

let rollCalls = [];
let rollTotal = 2;
const rolledMessages = [];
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
  rolledMessages.length = 0;
  rollTotal = 2;
  setSpellEffectIndex(["Spell Effect: Charm", "Spell Effect: Sleep"]);
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x" } } };
  rollCalls = [];
  globalThis.Roll = class { constructor(f) { this.f = f; rollCalls.push(f); } async evaluate() { this.total = rollTotal; return this; } async toMessage(m) { rolledMessages.push(m); } };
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
const AREA = { type: "npcAbility", slug: "draxie-dust", targetId: null, rationale: "r" };
const dust = () => realItem("Draxie", "Draxie Dust");

describe("randomTable execution (#988)", () => {
  it("rolls the d4 exactly once per use, posts it, and applies the rolled entry to each target that fails", async () => {
    rollTotal = 4;
    const { pcs, combat } = setup({ item: dust(), outcomes: { pc1: "failure", pc2: "criticalFailure", pc3: "success" }, pick: AREA });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    // (the other 1d4 is the recharge roll, which is never posted)
    expect(rolledMessages).toHaveLength(1);
    expect(rolledMessages[0].flavor).toMatch(/^Draxie Dust:.*euphoria/);
    expect(pcs[0].actor.increaseCondition).toHaveBeenCalledWith("stupefied", { value: 2 });
    expect(pcs[0].actor.increaseCondition).toHaveBeenCalledWith("slowed", { value: 1 });
    expect(pcs[1].actor.increaseCondition).toHaveBeenCalledWith("stupefied", { value: 2 });
    expect(pcs[2].actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("rolled memory loss leaves the lost-memory marker", async () => {
    rollTotal = 2;
    const { pcs, combat } = setup({ item: dust(), outcomes: { pc1: "failure" }, pick: AREA });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    const [marker] = effectsOf(pcs[0]);
    expect(marker.name).toMatch(/lost memory/);
    expect(marker.system.description.value).toMatch(/last 5 minutes of memory/);
  });

  it("applies a rolled spell effect from the spell-effects pack", async () => {
    rollTotal = 3;
    const doc = { toObject: () => ({ _id: "s", name: "Spell Effect: Sleep", system: { rules: [] }, flags: {} }) };
    globalThis.game.packs.set("pf2e.spell-effects", { getIndex: async () => [{ _id: "s", name: "Spell Effect: Sleep" }], getDocument: async () => doc });
    const { pcs, combat } = setup({ item: dust(), outcomes: { pc1: "failure" }, pick: AREA });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    const [effect] = effectsOf(pcs[0]);
    expect(effect.name).toBe("Spell Effect: Sleep");
    expect(effect.flags[MODULE].saveOutcome).toEqual({ kind: "spellEffect" });
  });

  it("rolls once even when every target is immune", async () => {
    const { pcs, combat } = setup({ item: dust(), outcomes: { pc1: "failure" }, pick: AREA });
    pcs[0].actor.isImmuneTo = vi.fn(() => false);
    let n = 0;
    pcs[0].actor.isImmuneTo = vi.fn(() => ++n > 1);
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(rolledMessages).toHaveLength(1);
    expect(pcs[0].actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("a failed die roll leaves the action unspent and whispers the GM", async () => {
    globalThis.Roll = class { async evaluate() { throw new Error("boom"); } };
    const item = dust();
    const { combat, flags } = setup({ item, outcomes: { pc1: "failure" }, pick: AREA });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(flags.agentTurnState.actionsRemaining).toBe(3);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("roll failed") }));
  });
});

// #1105: the compendium path through the real executor (the effects pack has no Charm/Sleep).
describe("randomTable spell outcomes through the compendium (#1105)", () => {
  const real = JSON.parse(readFileSync(new URL("./fixtures/spells-charm-sleep-8.7.2.json", import.meta.url), "utf8")).spells;
  const equivalents = loadSpellEquivalents(JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8")));
  beforeEach(() => {
    setSpellEffectIndex([]);
    clearSpellOutcomeResolutions();
    setSpellOutcomeResolution("charm", "reviewed");
    setSpellOutcomeResolution("sleep", "reviewed");
    configureSpellOutcome({ getDocument: async (_u, slug) => real[slug] ?? null, equivalents, parse: (t) => parseDegreeBlock(t, { effects: true }) });
  });

  const cardText = (result) => JSON.stringify(result) + globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");

  it("entry 1 (Charm): the ability's save is rolled once, the failure applies the reviewed Charm marker with the DC and rank, the die is posted once", async () => {
    rollTotal = 1;
    const { pcs, combat } = setup({ item: dust(), outcomes: { pc1: "failure", pc2: "success" }, pick: AREA });
    const result = await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(pcs[0].actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(pcs[1].actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(rolledMessages).toHaveLength(1);
    const [marker] = effectsOf(pcs[0]);
    expect(marker.flags[MODULE].saveOutcome).toMatchObject({ kind: "hostileActionBlock", spell: "charm", via: "reviewed", counteractDC: 17, counteractRank: 3, sourceActorUuid: "Actor.hag" });
    expect(effectsOf(pcs[1])).toEqual([]);
    // The card names the roll and where the outcome came from.
    expect(cardText(result)).toMatch(/rolled 1 on the d4/);
    expect(cardText(result)).toMatch(/Charm spell \(via reviewed equivalent\)/);
  });

  it("entry 3 (Sleep): a timed Unconscious that wakes on damage", async () => {
    rollTotal = 3;
    const { pcs, combat } = setup({ item: dust(), outcomes: { pc1: "criticalFailure" }, pick: AREA });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    const [effect] = effectsOf(pcs[0]);
    expect(effect.system.rules[0]).toMatchObject({ key: "GrantItem" });
    expect(effect.flags[MODULE].saveOutcome).toMatchObject({ kind: "spellEffect", spell: "sleep", wakesOnDamage: true });
    // rank 3 (hag level 5): the 1-minute base duration (1 round only from rank 4).
    expect(effect.system.duration).toMatchObject({ value: 1, unit: "minutes" });
  });

  it("one target's failed application is reported and the others still get the effect", async () => {
    rollTotal = 1;
    const { pcs, combat } = setup({ item: dust(), outcomes: { pc1: "failure", pc2: "failure" }, pick: AREA });
    pcs[0].actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    const result = await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(effectsOf(pcs[1])).toHaveLength(1);
    expect(cardText(result)).toMatch(/FAILED -- apply by hand/);
  });

  it("a die roll failure still leaves the action unspent (regression)", async () => {
    globalThis.Roll = class { async evaluate() { throw new Error("boom"); } };
    const { combat, flags } = setup({ item: dust(), outcomes: { pc1: "failure" }, pick: AREA });
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(flags.agentTurnState.actionsRemaining).toBe(3);
  });

  it("pack-path entries show no 'via' source text (regression)", async () => {
    setSpellEffectIndex(["Spell Effect: Sleep"]);
    rollTotal = 3;
    const doc = { toObject: () => ({ _id: "s", name: "Spell Effect: Sleep", system: { rules: [] }, flags: {} }) };
    globalThis.game.packs.set("pf2e.spell-effects", { getIndex: async () => [{ _id: "s", name: "Spell Effect: Sleep" }], getDocument: async () => doc });
    const { combat, pcs } = setup({ item: dust(), outcomes: { pc1: "failure" }, pick: AREA });
    const result = await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(effectsOf(pcs[0])[0].name).toBe("Spell Effect: Sleep");
    expect(cardText(result)).not.toMatch(/via reviewed|via compendium/);
  });
});
