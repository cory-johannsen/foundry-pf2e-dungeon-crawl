import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";

// #4306 Task 3: an npcAbility emanation (Ghostly Mob's Frightful Chorus shape) run by executeNpcAbilityCandidate prints the #4190 troop geometry note to the GM only
// when a troop is on either side; the affected set and the saves are unchanged. Fixture shape copied from dungeon-combat-npc-ability-execution.test.mjs, with a
// troop made the live way (hp thresholds, flags.pf2e.troop, CombatantPF2e#tokens = own token + every scene token of the troop).
const G = 100;
const MODULE_ID = "pf2e-dungeon-crawl";
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

const CHORUS = '<p>Each creature in an @Template[emanation|distance:30] must attempt a @Check[will|dc:20] save. Regardless of the result, creatures are temporarily immune for 1 minute.</p><hr /><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> The creature is frightened 1.</p><p><strong>Critical Failure</strong> The creature is frightened 2.</p>';

function makeToken({ x, y, disposition }) {
  return { x, y, disposition, width: 1, height: 1, update: vi.fn(), move: vi.fn() };
}

function makeCombatant({ id, gx, gy, disposition, level = 1, outcome = "failure", items = [] }) {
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
    isImmuneTo: vi.fn(() => false),
    saves: {
      will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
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

function abilityItem({ id = "ab1", name = "Hag Touch", description = TOUCH_AUTO, traits = [], frequency = null } = {}) {
  return {
    id, name, slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: traits }, frequency, description: { value: description } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

function setup({ item = abilityItem(), outcomes = { pc1: "failure" }, pick = { type: "npcAbility", slug: "hag-touch", targetId: "pc1", rationale: "r" } } = {}) {
  const npc = makeCombatant({ id: "hag", gx: 0, gy: 0, disposition: -1, level: 5, items: [item] });
  const pcs = Object.entries(outcomes).map(([id, outcome], i) => makeCombatant({ id, gx: 1, gy: i, disposition: 1, outcome }));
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


function abilityItem2() { return abilityItem({ name: "Frightful Chorus", description: CHORUS }); }

function makeTroop(c, cells) {
  const troopId = `troop-${c.id}`;
  c.actor.system.traits = { ...c.actor.system.traits, value: ["animal", "troop"] };
  c.actor.system.attributes.hp = { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] };
  c.flags = { pf2e: { troop: troopId } };
  const tokens = cells.map(([gx, gy], i) => {
    const own = i === 0;
    const actor = own ? c.actor : { ...c.actor, id: `${c.id}-s${i}`, uuid: `Actor.${c.id}-s${i}`, system: { ...c.actor.system, attributes: { ...c.actor.system.attributes } }, increaseCondition: vi.fn(async () => {}), isImmuneTo: vi.fn(() => false) };
    if (!own) actor.saves = c.actor.saves;
    const token = own ? c.token : { ...c.token, id: `${c.token.id ?? "t"}-s${i}` };
    token.id ??= `t-${c.id}`;
    token.x = gx * G; token.y = gy * G; token.width = 2; token.height = 2; token.actor = actor;
    token.flags = { pf2e: { troop: { id: troopId, linked: false } } };
    return token;
  });
  Object.defineProperty(c, "tokens", { get: () => [tokens[0], ...tokens] });
  c.actor.otherSegments = tokens.slice(1).map((t) => t.actor);
  return tokens;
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
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});


const whispers = () => ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
const run = async ({ troopTarget }) => {
  const item = abilityItem2();
  const { npc, pcs, combat } = setup({ item, outcomes: { pc1: "failure", pc2: "failure" }, pick: { type: "npcAbility", slug: "frightful-chorus", targetId: null, rationale: "r" } });
  if (troopTarget) makeTroop(pcs[0], [[1, 0], [1, 6]]);
  await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
  return { npc, pcs, combat };
};

describe("Frightful Chorus (an npcAbility emanation) prints the troop geometry note to the GM only (#4306)", () => {
  it("a troop target: the GM note carries the emanation heading and a row naming the troop's segments", async () => {
    await run({ troopTarget: true });
    const text = whispers();
    expect(text).toMatch(/data-visibility="gm" class="pf2edc-agent-note">[\s\S]*30 ft emanation from/);
    expect(text).toMatch(/segment 1 of 2|segment 2 of 2/);
  });
  it("the note is GM-only: the public part of the card carries no geometry", async () => {
    await run({ troopTarget: true });
    const text = whispers();
    const publicPart = text.replace(/<[^>]*data-visibility="gm"[\s\S]*?<\/[a-z]+>/g, "");
    expect(publicPart).not.toContain("emanation from");
  });
  it("no troop on either side: no geometry line at all", async () => {
    await run({ troopTarget: false });
    expect(whispers()).not.toContain("emanation from");
  });
  it("who is affected and the saves are unchanged by the note (both pcs still roll)", async () => {
    const { pcs } = await run({ troopTarget: true });
    expect(pcs[0].actor.saves.will.roll).toHaveBeenCalled();
    expect(pcs[1].actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
});

// ---- added late (mutant W2 survived): a BURST npcAbility whose candidate carries its centre (computeAreaPlacements gives every placement centerType "opponent" and the aimed
// opponent's id, which buildNpcAbilityCandidates copies) prints the same note, measured from that opponent's token. The executor is called directly with that candidate shape. ----
import { executeNpcAbilityCandidate } from "../scripts/combat-npc-abilities.mjs";
const BURST = CHORUS.replace("Each creature in an @Template[emanation|distance:30]", "Each creature in an @Template[burst|distance:20]{20-foot burst} centered on a point within 60 feet");
describe("an npcAbility burst prints the troop geometry note too (#4306, added late)", () => {
  const burst = async ({ troop }) => {
    const item = abilityItem({ name: "Frightful Burst", description: BURST });
    const { pcs, combat, npc } = setup({ item, outcomes: { pc1: "failure", pc2: "failure" } });
    if (troop) makeTroop(pcs[0], [[1, 0], [1, 6]]);
    return executeNpcAbilityCandidate(combat, npc, { type: "npcAbility", itemId: "ab1", slug: "frightful-burst", affectedIds: ["pc1", "pc2"], centerType: "opponent", centerId: "pc2" });
  };
  it("through the REAL pipeline the rebuilt candidate carries its centre, so the burst note prints and #4242's placement note reaches the AI log", async () => {
    const item = abilityItem({ name: "Frightful Burst", description: BURST });
    const { pcs, combat } = setup({ item, outcomes: { pc1: "failure", pc2: "failure" }, pick: { type: "npcAbility", slug: "frightful-burst", targetId: null, rationale: "r" } });
    makeTroop(pcs[0], [[1, 0], [1, 6]]);
    const { getPendingAgentTurn } = await import("../scripts/dungeon-combat.mjs");
    const cand = (await getPendingAgentTurn(combat)).candidates.find((c) => c.id === "npcAbility:ab1");
    expect(cand.centerType).toBe("opponent");
    expect(typeof cand.centerId).toBe("string");
    expect(cand.placementNote, "the #4242 placement note rides on the rebuilt candidate (added late: mutant C2 survived)").toBeTruthy();
    await applyAgentDecision(combat, "hag", "npcAbility:ab1", "r");
    expect(whispers()).toMatch(/20 ft burst/);
  });
  it("a troop caught by the burst: the GM note carries the burst heading with the centre cell", async () => {
    const r = await burst({ troop: true });
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/20 ft burst/);
    expect(r.gmNote).toMatch(/centre /);
  });
  it("no troop: no geometry line", async () => {
    const r = await burst({ troop: false });
    expect(r.performed).toBe(true);
    expect(r.gmNote).not.toMatch(/ft burst/);
  });
});
