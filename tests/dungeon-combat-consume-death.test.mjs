import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeReadyNpcAbilities } from "../scripts/dungeon-combat.mjs";

// #1784: Consume Death end to end (the real Vrolikai, Ziberae and Nabasu items and their own Death-Stealing
// Gaze aura for the DC) through applyAgentDecision: the raise of an existing Drained, the 10 temporary HP,
// the immunity, and the Nabasu's critical-success self damage. Harness copied from
// dungeon-combat-npc-save-outcomes.test.mjs.
const MODULE = "pf2e-dungeon-crawl";
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/consume-death-items.json", import.meta.url), "utf8"));
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

const itemOf = (raw, id) => ({
  id, name: raw.name, slug: null, type: "action", uuid: `Actor.hag.Item.${id}`, img: "icons/x.webp",
  system: { actionType: raw.system.actionType, actions: raw.system.actions, traits: raw.system.traits, frequency: raw.system.frequency, description: raw.system.description },
  update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
});

function conditionItem({ value, flags = {} }) {
  const item = { slug: "drained", value, flags: { [MODULE]: { ...flags } }, setFlag: vi.fn(async (_m, k, v) => { item.flags[MODULE][k] = v; }) };
  return item;
}

function setup(creature, { outcome = "failure", drained = null, temp = 0, hp = 60 } = {}) {
  const row = FIXTURE.find((r) => r.creature === creature);
  const gaze = itemOf(row.gaze, "ab1");
  const aura = itemOf(row.sibling, "aura1");
  const flags = { agentControlled: true };
  const npcActor = {
    id: `Actor.${creature}`, type: "npc", level: 9, conditions: [], items: [gaze, aura],
    itemTypes: { weapon: [], action: [gaze, aura], feat: [], effect: [] }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn(() => null), increaseCondition: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async (_t, d) => d),
    uuid: `Actor.${creature}`, traits: new Set(), isImmuneTo: vi.fn(() => false),
    saves: {}, applyDamage: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}),
    update: vi.fn(async () => {}), name: creature,
    system: { actions: [], traits: { size: { value: "med" } }, attributes: { hp: { value: hp, max: 60, temp } }, movement: { speeds: { land: { value: 30 } } } },
  };
  gaze.actor = npcActor;
  aura.actor = npcActor;
  const npc = { id: "hag", name: creature, isDefeated: false, token: { x: 0, y: 0, disposition: -1, width: 1, height: 1, update: vi.fn(), move: vi.fn() }, getFlag: (_m, k) => flags[k], actor: npcActor };
  const existing = drained ? conditionItem(drained) : null;
  const made = conditionItem({ value: 1 });
  const pcActor = {
    type: "npc", level: 5, conditions: [], items: [], itemTypes: { weapon: [], action: [], feat: [], effect: [] }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn((slug) => (slug === "drained" ? existing : null)),
    increaseCondition: vi.fn(async () => made), createEmbeddedDocuments: vi.fn(async (_t, d) => d),
    uuid: "Actor.pc1", traits: new Set(), isImmuneTo: vi.fn(() => false),
    saves: { fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
    applyDamage: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}),
    system: { actions: [], traits: { size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  const pc = { id: "pc1", name: "pc1", isDefeated: false, token: { x: G, y: 0, disposition: 1, width: 1, height: 1, update: vi.fn(), move: vi.fn() }, getFlag: (_m, k) => ({ agentControlled: true })[k], actor: pcActor };
  const cflags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "hag", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "npcAbility", slug: "consume-death", targetId: "pc1", rationale: "r" }], counter: 1 },
  };
  const combatants = [npc, pc];
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => cflags[k], setFlag: async (_m, k, v) => { cflags[k] = v; },
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, regions: [], createEmbeddedDocuments: vi.fn(async (_t, d) => d), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
  return { npc, pc, combat, flags: cflags, existing, made, npcActor, pcActor };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  class DamageRoll { constructor(f) { this.f = f; } async evaluate() { this.total = 14; return this; } }
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x" } }, Dice: { rolls: [DamageRoll] } };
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

const run = (s) => applyAgentDecision(s.combat, "hag", "npcAbility:ab1:pc1", "r");
const drainedCalls = (s) => s.pcActor.increaseCondition.mock.calls.filter((c) => c[0] === "drained").map((c) => c[1]?.value);
const ME = (creature) => `Actor.${creature}`;

describe.each(["Vrolikai", "Ziberae", "Nabasu"])("Consume Death: %s", (creature) => {
  it("rolls the Fortitude save against its own Death-Stealing Gaze DC", async () => {
    const s = setup(creature, { outcome: "success" });
    await run(s);
    expect(s.pcActor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(s.pcActor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(creature === "Nabasu" ? 23 : 38);
  });
  it("a fresh target: Drained 1 on a failure, flagged with the gaze family and this creature; +10 temporary HP", async () => {
    const s = setup(creature, { outcome: "failure" });
    await run(s);
    expect(drainedCalls(s)).toEqual([1]);
    expect(s.made.setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", "deathStealingGaze");
    expect(s.made.setFlag).toHaveBeenCalledWith(MODULE, "sourceActorId", ME(creature));
    expect(s.npcActor.update).toHaveBeenCalledWith({ "system.attributes.hp.temp": 10 });
  });
  it("a fresh target: Drained 2 on a critical failure", async () => {
    const s = setup(creature, { outcome: "criticalFailure" });
    await run(s);
    expect(drainedCalls(s)).toEqual([2]);
    expect(s.npcActor.update).toHaveBeenCalledWith({ "system.attributes.hp.temp": 10 });
  });
  it("a success never touches the target and grants no temporary HP", async () => {
    const s = setup(creature, { outcome: "success" });
    await run(s);
    expect(s.pcActor.increaseCondition).not.toHaveBeenCalled();
    expect(s.npcActor.update).not.toHaveBeenCalled();
    expect(s.npcActor.applyDamage).not.toHaveBeenCalled();
  });
  it("a target Drained 1 by this creature's gaze goes to 2 on a failure and 3 on a critical failure", async () => {
    const own = { value: 1, flags: { sourceFamily: "deathStealingGaze", sourceActorId: ME(creature) } };
    const a = setup(creature, { outcome: "failure", drained: own });
    await run(a);
    expect(a.pcActor.increaseCondition).toHaveBeenCalledWith("drained", { value: 1 }); // 1 -> 2: a delta of 1
    const b = setup(creature, { outcome: "criticalFailure", drained: own });
    await run(b);
    expect(b.pcActor.increaseCondition).toHaveBeenCalledWith("drained", { value: 2 }); // 1 -> 3
  });
  it("never rises above Drained 4", async () => {
    const at3 = setup(creature, { outcome: "criticalFailure", drained: { value: 3, flags: { sourceFamily: "deathStealingGaze", sourceActorId: ME(creature) } } });
    await run(at3);
    expect(at3.pcActor.increaseCondition).toHaveBeenCalledWith("drained", { value: 1 }); // 3 -> 4
    const at4 = setup(creature, { outcome: "failure", drained: { value: 4, flags: { sourceFamily: "deathStealingGaze", sourceActorId: ME(creature) } } });
    await run(at4);
    expect(at4.pcActor.increaseCondition).not.toHaveBeenCalled();
    expect(at4.npcActor.update).toHaveBeenCalledWith({ "system.attributes.hp.temp": 10 }); // the grant is independent of the raise
  });
  it("a Drained 2 from another source is not raised and is not flagged", async () => {
    const s = setup(creature, { outcome: "failure", drained: { value: 2 } });
    await run(s);
    expect(s.pcActor.increaseCondition).not.toHaveBeenCalled();
    expect(s.existing.setFlag).not.toHaveBeenCalled();
  });
  it("a Drained flagged by a different creature of the same family is not raised by this one", async () => {
    const s = setup(creature, { outcome: "failure", drained: { value: 1, flags: { sourceFamily: "deathStealingGaze", sourceActorId: "Actor.someoneElse" } } });
    await run(s);
    expect(s.pcActor.increaseCondition).not.toHaveBeenCalled();
    expect(s.existing.setFlag).not.toHaveBeenCalled();
  });
  it("the aura's own unflagged Drained 1 is raised and claimed, so the next use sees it as this creature's", async () => {
    const s = setup(creature, { outcome: "failure", drained: { value: 1 } });
    await run(s);
    expect(s.pcActor.increaseCondition).toHaveBeenCalledWith("drained", { value: 1 });
    expect(s.existing.setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", "deathStealingGaze");
    expect(s.existing.setFlag).toHaveBeenCalledWith(MODULE, "sourceActorId", ME(creature));
  });
  it("existing temporary HP is never lowered", async () => {
    const s = setup(creature, { outcome: "failure", temp: 15 });
    await run(s);
    expect(s.npcActor.update).not.toHaveBeenCalled();
  });
  it("the target is immune until the start of the user's next turn, so it is not offered again", async () => {
    const s = setup(creature, { outcome: "failure" });
    await run(s);
    expect(s.flags.npcAbilityTurnImmunity.ab1.pc1).toEqual({ round: 2, turn: 0 });
    expect(computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities[0].immuneIds).toEqual(["pc1"]);
    s.combat.round = 2;
    expect(computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities[0].immuneIds).toEqual([]);
  });
  it("a successful save also starts the immunity", async () => {
    const s = setup(creature, { outcome: "success" });
    await run(s);
    expect(s.flags.npcAbilityTurnImmunity.ab1.pc1).toEqual({ round: 2, turn: 0 });
  });
});

describe("the Nabasu's Starvation Vulnerability (#1784)", () => {
  it("a critical success costs it 4d6 mental damage, applied once", async () => {
    const s = setup("Nabasu", { outcome: "criticalSuccess" });
    await run(s);
    expect(s.npcActor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.npcActor.applyDamage.mock.calls[0][0].damage.f).toBe("4d6[mental]");
    expect(s.pcActor.increaseCondition).not.toHaveBeenCalled();
    expect(s.npcActor.update).not.toHaveBeenCalled();
  });
  it("the Vrolikai and Ziberae critical success deal no damage to themselves", async () => {
    for (const creature of ["Vrolikai", "Ziberae"]) {
      const s = setup(creature, { outcome: "criticalSuccess" });
      await run(s);
      expect(s.npcActor.applyDamage, creature).not.toHaveBeenCalled();
    }
  });
  it("a failure costs the Nabasu nothing", async () => {
    const s = setup("Nabasu", { outcome: "failure" });
    await run(s);
    expect(s.npcActor.applyDamage).not.toHaveBeenCalled();
  });
});
