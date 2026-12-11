import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeReadyNpcAbilities } from "../scripts/dungeon-combat.mjs";

// #1785: Focused Gaze end to end (the real Hatched Shemhazian, Shemhazian and Inkmaster items and their own
// Paralyzing Gaze aura for the base-branch DC) through applyAgentDecision: the two saves by branch, the
// "slowed by THIS creature's gaze" check, the once-per-round-per-target limit and the offer filters.
// Harness copied from dungeon-combat-consume-death.test.mjs.
const MODULE = "pf2e-dungeon-crawl";
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/focused-gaze-items.json", import.meta.url), "utf8"));
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
// The aura's DC is rewritten to 33 so the base branch (aura DC) and the affected branch (the item's own
// inline DC, 31 or 35) are told apart by the DC the save is rolled at.
const AURA_DC = 33;

const itemOf = (raw, id, text = null) => ({
  id, name: raw.name, slug: null, type: "action", uuid: `Actor.hag.Item.${id}`, img: "icons/x.webp",
  system: { actionType: raw.system.actionType, actions: raw.system.actions, traits: raw.system.traits, frequency: raw.system.frequency, description: text ? { value: text } : raw.system.description },
  update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
});

const conditionItem = (slug, { value = 1, flags = {} } = {}) => {
  const item = { slug, value, flags: { [MODULE]: { ...flags } }, setFlag: vi.fn(async (_m, k, v) => { item.flags[MODULE][k] = v; }) };
  return item;
};

function pcOf(id, { outcome, conditions = [], traits = [] }, made) {
  const actor = {
    type: "npc", level: 5, conditions: [], items: [], itemTypes: { weapon: [], action: [], feat: [], effect: [], condition: conditions }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    increaseCondition: vi.fn(async (slug) => made(slug)), createEmbeddedDocuments: vi.fn(async (_t, d) => d),
    uuid: `Actor.${id}`, traits: new Set(traits), isImmuneTo: vi.fn(() => false),
    saves: { fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
    applyDamage: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}),
    system: { actions: [], traits: { size: { value: "med" }, value: traits }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  const token = { x: G, y: 0, disposition: 1, width: 1, height: 1, update: vi.fn(), move: vi.fn() };
  return { id, name: id, isDefeated: false, token, getFlag: (_m, k) => ({ agentControlled: true })[k], actor };
}

function setup(creature, { outcome = "failure", conditions = [], traits = [], round = 1, memory = null, extraPc = null } = {}) {
  const row = FIXTURE.find((r) => r.creature === creature);
  const focused = itemOf(row.focused, "ab1");
  const aura = itemOf(row.aura, "aura1", row.aura.system.description.value.replace(/dc:\d+/, `dc:${AURA_DC}`));
  const flags = { agentControlled: true };
  const npcActor = {
    id: `Actor.${creature}`, type: "npc", level: 19, conditions: [], items: [focused, aura],
    itemTypes: { weapon: [], action: [focused, aura], feat: [], effect: [] }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn(() => null), increaseCondition: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async (_t, d) => d),
    uuid: `Actor.${creature}`, traits: new Set(row.traits), isImmuneTo: vi.fn(() => false),
    saves: {}, applyDamage: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}),
    update: vi.fn(async () => {}), name: creature,
    system: { actions: [], traits: { size: { value: "lg" }, value: row.traits }, attributes: { hp: { value: 300, max: 300 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  focused.actor = npcActor;
  aura.actor = npcActor;
  const npc = { id: "hag", name: creature, isDefeated: false, token: { x: 0, y: 0, disposition: -1, width: 1, height: 1, update: vi.fn(), move: vi.fn() }, getFlag: (_m, k) => flags[k], actor: npcActor };
  const madeItems = [];
  const made = (slug) => { const item = conditionItem(slug); madeItems.push(item); return item; };
  const pc = pcOf("pc1", { outcome, conditions, traits }, made);
  const combatants = [npc, pc];
  if (extraPc) combatants.push(pcOf("pc2", { outcome, conditions: [], traits: [] }, made));
  const cflags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "hag", round, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: ["pc1", ...(extraPc ? ["pc2"] : [])].map((targetId) => ({ type: "npcAbility", slug: "focused-gaze", targetId, rationale: "r" })), counter: 1 },
    ...(memory ? { abilityMemory: memory } : {}),
  };
  const combat = {
    id: "combat-1", round, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => cflags[k], setFlag: async (_m, k, v) => { cflags[k] = v; },
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, regions: [], createEmbeddedDocuments: vi.fn(async (_t, d) => d), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
  return { npc, pc, pc2: combatants[2] ?? null, combat, flags: cflags, madeItems, npcActor, pcActor: pc.actor, focused };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", concentrate: "x", divine: "x", visual: "x" } }, Dice: { rolls: [] } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = {
    i18n: { format: (k) => k }, user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    combats: { has: () => false }, messages: { contents: [] }, time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } }, packs: new Map(),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const run = (s, target = "pc1") => applyAgentDecision(s.combat, "hag", `npcAbility:ab1:${target}`, "r");
const rolledDc = (s) => s.pcActor.saves.fortitude.roll.mock.calls[0][0].dc.value;
const rolledOptions = (s) => s.pcActor.saves.fortitude.roll.mock.calls[0][0].extraRollOptions;
const applied = (s) => s.pcActor.increaseCondition.mock.calls.map((c) => c[0]);
const ME = (creature) => `Actor.${creature}`;
const slowedBy = (actorId, family = "paralyzingGaze") => conditionItem("slowed", { flags: { sourceFamily: family, sourceActorId: actorId } });
const CREATURES = [["Hatched Shemhazian", 31], ["Shemhazian", 35], ["The Inkmaster", 35]];

describe.each(CREATURES)("Focused Gaze: %s (item DC %i)", (creature, itemDc) => {
  describe("a target not Slowed by this creature's gaze saves against the aura", () => {
    it("rolls Fortitude at the aura's DC, not the item's", async () => {
      const s = setup(creature, { outcome: "success" });
      await run(s);
      expect(s.pcActor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
      expect(rolledDc(s)).toBe(AURA_DC);
      expect(rolledOptions(s)).toContain("item:trait:incapacitation");
      expect(rolledOptions(s)).not.toContain("area-effect");
    });
    it("a failure is Slowed 1, flagged with the gaze family and this creature", async () => {
      const s = setup(creature, { outcome: "failure" });
      await run(s);
      expect(applied(s)).toEqual(["slowed"]);
      expect(s.pcActor.increaseCondition).toHaveBeenCalledWith("slowed", { value: 1 });
      expect(s.madeItems[0].setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", "paralyzingGaze");
      expect(s.madeItems[0].setFlag).toHaveBeenCalledWith(MODULE, "sourceActorId", ME(creature));
    });
    it("a critical failure is Paralyzed", async () => {
      const s = setup(creature, { outcome: "criticalFailure" });
      await run(s);
      expect(applied(s)).toEqual(["paralyzed"]);
    });
    it("a success and a critical success change nothing", async () => {
      for (const outcome of ["success", "criticalSuccess"]) {
        const s = setup(creature, { outcome });
        await run(s);
        expect(s.pcActor.increaseCondition, outcome).not.toHaveBeenCalled();
      }
    });
    it("a Slowed from a spell (unflagged) takes this branch, and is neither raised nor retro-tagged", async () => {
      const spell = conditionItem("slowed", { value: 1 });
      const s = setup(creature, { outcome: "failure", conditions: [spell] });
      await run(s);
      expect(rolledDc(s)).toBe(AURA_DC);
      expect(s.pcActor.increaseCondition).not.toHaveBeenCalled();
      expect(spell.setFlag).not.toHaveBeenCalled();
    });
    it("a Slowed flagged by ANOTHER creature's gaze takes this branch", async () => {
      const s = setup(creature, { outcome: "criticalFailure", conditions: [slowedBy("Actor.someoneElse")] });
      await run(s);
      expect(rolledDc(s)).toBe(AURA_DC);
      expect(applied(s)).toEqual(["paralyzed"]);
    });
    it("a Slowed flagged by this creature but another family takes this branch", async () => {
      const s = setup(creature, { outcome: "failure", conditions: [slowedBy(ME(creature), "petrifyingGaze")] });
      await run(s);
      expect(rolledDc(s)).toBe(AURA_DC);
    });
  });

  describe("a target already Slowed by THIS creature's gaze makes the item's own Fortitude save", () => {
    const own = (creature) => [slowedBy(ME(creature))];
    it("rolls at the item's own DC with the inflicts:paralyzed option", async () => {
      const s = setup(creature, { outcome: "success", conditions: own(creature) });
      await run(s);
      expect(rolledDc(s)).toBe(itemDc);
      expect(rolledOptions(s)).toContain("inflicts:paralyzed");
      expect(rolledOptions(s)).toContain("item:trait:incapacitation");
    });
    it("a failure is Paralyzed", async () => {
      const s = setup(creature, { outcome: "failure", conditions: own(creature) });
      await run(s);
      expect(applied(s)).toEqual(["paralyzed"]);
    });
    it("a critical failure is Paralyzed too, not worse", async () => {
      const s = setup(creature, { outcome: "criticalFailure", conditions: own(creature) });
      await run(s);
      expect(applied(s)).toEqual(["paralyzed"]);
    });
    it("a success and a critical success leave it unaffected", async () => {
      for (const outcome of ["success", "criticalSuccess"]) {
        const s = setup(creature, { outcome, conditions: own(creature) });
        await run(s);
        expect(s.pcActor.increaseCondition, outcome).not.toHaveBeenCalled();
      }
    });
  });

  describe("once per round per target", () => {
    it("a second use against the same target in the same round is refused and the action is not spent", async () => {
      const s = setup(creature, { outcome: "success" });
      await run(s);
      expect(s.pcActor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
      expect(s.flags.abilityMemory.hag).toBeDefined();
      const before = s.flags.agentTurnState.actionsRemaining;
      const second = await run(s);
      expect(s.pcActor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
      expect(second).toBeNull();
      expect(s.flags.agentTurnState.actionsRemaining).toBe(before);
    });
    it("the next round allows it again", async () => {
      const s = setup(creature, { outcome: "success" });
      await run(s);
      s.combat.round = 2;
      s.flags.agentTurnState = { ...s.flags.agentTurnState, round: 2, actionsRemaining: 3 };
      await run(s);
      expect(s.pcActor.saves.fortitude.roll).toHaveBeenCalledTimes(2);
    });
    it("a different target in the same round is allowed", async () => {
      const s = setup(creature, { outcome: "success", extraPc: true });
      await run(s);
      await run(s, "pc2");
      expect(s.pc2.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    });
    it("the use is stored only after a save was rolled", async () => {
      const s = setup(creature, { outcome: "success" });
      s.pcActor.saves.fortitude.roll = vi.fn(async () => undefined);
      await run(s).catch(() => {});
      expect(s.flags.abilityMemory ?? {}).toEqual({});
    });
    it("a target already used this round is reported as immune in the offer, others and later rounds are not", async () => {
      const s = setup(creature, { outcome: "success", memory: { hag: { "focused-gaze:pc1": 1 } } });
      expect(computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities[0].immuneIds).toEqual(["pc1"]);
      s.combat.round = 2;
      expect(computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities[0].immuneIds).toEqual([]);
    });
  });

  describe("who is offered", () => {
    it("a demon is never offered (the Inkmaster excludes the evil instead)", () => {
      const demon = creature === "The Inkmaster" ? "evil" : "demon";
      const s = setup(creature, { traits: [demon] });
      expect(computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities[0].immuneIds).toEqual(["pc1"]);
    });
    it("a non-demon is offered", () => {
      const s = setup(creature, { traits: ["humanoid"] });
      expect(computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities[0].immuneIds).toEqual([]);
    });
    it("the Inkmaster still offers a demon that lacks the evil trait, the Shemhazians do not", () => {
      const s = setup(creature, { traits: ["demon"] });
      const immune = computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities[0].immuneIds;
      expect(immune).toEqual(creature === "The Inkmaster" ? [] : ["pc1"]);
    });
  });
});
