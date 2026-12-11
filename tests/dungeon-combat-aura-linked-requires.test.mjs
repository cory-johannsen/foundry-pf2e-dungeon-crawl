import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeReadyNpcAbilities } from "../scripts/dungeon-combat.mjs";

// #1795: the Anguished Flame's Focus Gaze end to end (the real Focus Gaze and Solar Flare items) through
// applyAgentDecision: the Solar Flare requirement (offer and execution), the aura's basic 2d6 fire save,
// Dazzled, and Blinded for a target Dazzled by THIS creature's gaze. Harness copied from
// dungeon-combat-aura-linked-focused-gaze.test.mjs.
const MODULE = "pf2e-dungeon-crawl";
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/anguished-flame-items.json", import.meta.url), "utf8"));
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const ME = "Actor.Anguished Flame";

const itemOf = (raw, id) => ({
  id, name: raw.name, slug: null, type: "action", uuid: `Actor.hag.Item.${id}`, img: "icons/x.webp",
  system: { actionType: raw.system.actionType, actions: raw.system.actions, traits: raw.system.traits, frequency: raw.system.frequency, description: raw.system.description },
  update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
});
const conditionItem = (slug, { value = null, flags = {} } = {}) => {
  const item = { slug, value, flags: { [MODULE]: { ...flags } }, setFlag: vi.fn(async (_m, k, v) => { item.flags[MODULE][k] = v; }) };
  return item;
};
const dazzledBy = (actorId, family = "solarFlare") => conditionItem("dazzled", { flags: { sourceFamily: family, sourceActorId: actorId } });

function setup({ outcome = "failure", conditions = [], rollOptions = ["solar-flare"], getRollOptions = null } = {}) {
  const focus = itemOf(FIXTURE.focus, "ab1");
  const aura = itemOf(FIXTURE.aura, "aura1");
  const flags = { agentControlled: true };
  const optionsFn = getRollOptions ?? vi.fn(() => rollOptions);
  const npcActor = {
    id: ME, type: "npc", level: 20, conditions: [], items: [focus, aura],
    itemTypes: { weapon: [], action: [focus, aura], feat: [], effect: [] }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn(() => null), increaseCondition: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async (_t, d) => d),
    uuid: ME, traits: new Set(FIXTURE.traits), isImmuneTo: vi.fn(() => false), getRollOptions: optionsFn,
    saves: {}, applyDamage: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}),
    update: vi.fn(async () => {}), name: "Anguished Flame",
    system: { actions: [], traits: { size: { value: "lg" }, value: FIXTURE.traits }, attributes: { hp: { value: 300, max: 300 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  focus.actor = npcActor;
  aura.actor = npcActor;
  const npc = { id: "hag", name: "Anguished Flame", isDefeated: false, token: { x: 0, y: 0, disposition: -1, width: 1, height: 1, update: vi.fn(), move: vi.fn() }, getFlag: (_m, k) => flags[k], actor: npcActor };
  const madeItems = [];
  const pcActor = {
    type: "npc", level: 5, conditions: [], items: [], itemTypes: { weapon: [], action: [], feat: [], effect: [], condition: conditions }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    increaseCondition: vi.fn(async (slug) => { const item = conditionItem(slug); madeItems.push(item); return item; }), createEmbeddedDocuments: vi.fn(async (_t, d) => d),
    uuid: "Actor.pc1", traits: new Set(["humanoid"]), isImmuneTo: vi.fn(() => false),
    saves: { fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
    applyDamage: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}),
    system: { actions: [], traits: { size: { value: "med" }, value: ["humanoid"] }, attributes: { hp: { value: 40, max: 40 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  const pc = { id: "pc1", name: "pc1", isDefeated: false, token: { x: G, y: 0, disposition: 1, width: 1, height: 1, update: vi.fn(), move: vi.fn() }, getFlag: (_m, k) => ({ agentControlled: true })[k], actor: pcActor };
  const cflags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "hag", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "npcAbility", slug: "focus-gaze", targetId: "pc1", rationale: "r" }], counter: 1 },
  };
  const combatants = [npc, pc];
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => cflags[k], setFlag: async (_m, k, v) => { cflags[k] = v; },
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, regions: [], createEmbeddedDocuments: vi.fn(async (_t, d) => d), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
  return { npc, pc, combat, flags: cflags, madeItems, npcActor, pcActor, focus, optionsFn };
}

let damageRolls;
beforeEach(() => {
  damageRolls = [];
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  class DamageRoll {
    constructor(f) { this.f = f; this.scale = 1; damageRolls.push(this); }
    async evaluate() { this.total = 7; return this; }
    async alter(mult) { const r = new DamageRoll(this.f); r.scale = mult; r.total = 7 * mult; return r; }
  }
  globalThis.CONFIG = { PF2E: { actionTraits: { concentrate: "x", divine: "x", visual: "x" } }, Dice: { rolls: [DamageRoll] } };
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
const applied = (s) => s.pcActor.increaseCondition.mock.calls.map((c) => c[0]);
const offered = (s) => computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities.length;
const damaged = (s) => s.pcActor.applyDamage.mock.calls.map((c) => ({ scale: c[0].damage.scale, formula: c[0].damage.f, outcome: c[0].outcome }));

describe("the Solar Flare requirement (#1795)", () => {
  it("is offered while the solar-flare roll option is on", () => {
    expect(offered(setup())).toBe(1);
  });
  it("is not offered with the option off, missing, or unreadable", () => {
    expect(offered(setup({ rollOptions: [] }))).toBe(0);
    expect(offered(setup({ rollOptions: ["something-else"] }))).toBe(0);
    expect(offered(setup({ getRollOptions: vi.fn(() => { throw new Error("boom"); }) }))).toBe(0);
    const s = setup();
    delete s.npcActor.getRollOptions;
    expect(offered(s)).toBe(0);
  });
  it("switching the aura off between the offer and the use refuses it, spending nothing", async () => {
    const s = setup();
    expect(offered(s)).toBe(1);
    s.npcActor.getRollOptions = vi.fn(() => []);
    const before = s.flags.agentTurnState.actionsRemaining;
    const result = await run(s);
    expect(result).toBeNull();
    expect(s.pcActor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(s.flags.agentTurnState.actionsRemaining).toBe(before);
  });
});

describe("a fresh target: the aura's basic Fortitude save at DC 33 (#1795)", () => {
  it("rolls Fortitude at the sibling aura's DC", async () => {
    const s = setup({ outcome: "success" });
    await run(s);
    expect(s.pcActor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(s.pcActor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(33);
  });
  it.each([
    ["criticalFailure", 2, ["dazzled"]],
    ["failure", 1, ["dazzled"]],
    ["success", 0.5, []],
  ])("%s: 2d6 fire at x%s, conditions %j", async (outcome, scale, conditions) => {
    const s = setup({ outcome });
    await run(s);
    expect(damageRolls[0].f).toBe("2d6[fire]");
    expect(damaged(s)).toEqual([{ scale, formula: "2d6[fire]", outcome }]);
    expect(applied(s)).toEqual(conditions);
  });
  it("a critical success takes no damage and no condition", async () => {
    const s = setup({ outcome: "criticalSuccess" });
    await run(s);
    expect(s.pcActor.applyDamage).not.toHaveBeenCalled();
    expect(s.pcActor.increaseCondition).not.toHaveBeenCalled();
  });
  it("the damage is rolled once per target", async () => {
    const s = setup({ outcome: "failure" });
    await run(s);
    expect(damageRolls).toHaveLength(1);
  });
  it("the Dazzled lasts until the end of its next turn and is flagged with the gaze family and this creature", async () => {
    const s = setup({ outcome: "failure" });
    await run(s);
    expect(s.madeItems[0].setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", "solarFlare");
    expect(s.madeItems[0].setFlag).toHaveBeenCalledWith(MODULE, "sourceActorId", ME);
    expect(JSON.stringify(s.flags)).toMatch(/untilRoundTurn/);
  });
});

describe("a target already Dazzled by THIS creature's Solar Flare (#1795)", () => {
  const own = () => [dazzledBy(ME)];
  it("a failure is also Blinded", async () => {
    const s = setup({ outcome: "failure", conditions: own() });
    await run(s);
    expect(applied(s)).toEqual(["blinded"]);
    expect(damaged(s)[0].scale).toBe(1);
  });
  it("a critical failure is also Blinded, with double damage", async () => {
    const s = setup({ outcome: "criticalFailure", conditions: own() });
    await run(s);
    expect(applied(s)).toEqual(["blinded"]);
    expect(damaged(s)[0].scale).toBe(2);
  });
  it("a success changes nothing but the half damage", async () => {
    const s = setup({ outcome: "success", conditions: own() });
    await run(s);
    expect(s.pcActor.increaseCondition).not.toHaveBeenCalled();
    expect(damaged(s)[0].scale).toBe(0.5);
  });
  it("a Dazzled from a spell (unflagged) or another creature's Solar Flare takes only the normal outcome", async () => {
    for (const conditions of [[conditionItem("dazzled")], [dazzledBy("Actor.someoneElse")], [dazzledBy(ME, "other")]]) {
      const s = setup({ outcome: "failure", conditions });
      await run(s);
      expect(applied(s), JSON.stringify(conditions[0].flags)).not.toContain("blinded");
    }
  });
});

describe("robustness (#1795)", () => {
  it("a target immune to fire damage does not throw", async () => {
    const s = setup({ outcome: "failure" });
    s.pcActor.applyDamage = vi.fn(async () => { throw new Error("immune"); });
    await expect(run(s)).resolves.not.toThrow();
  });
  it("a blinded target is not offered (visual)", () => {
    const s = setup();
    s.pcActor.itemTypes.condition = [conditionItem("blinded")];
    s.pcActor.hasCondition = (slug) => slug === "blinded";
    s.pcActor.getCondition = (slug) => (slug === "blinded" ? { slug } : null);
    const ready = computeReadyNpcAbilities(s.combat, s.npc, [s.pc]).readySingleTargetAbilities;
    expect(ready.length === 0 || ready[0].immuneIds.includes("pc1")).toBe(true);
  });
});
