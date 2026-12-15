import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";

// #2833: a Trip counts as "knocked a creature Prone" (Bully's Rage) only when the target was NOT already Prone before the Trip resolved
// (dispatcher RAW ruling: you cannot knock down a creature already on the ground). The real path: applyAgentDecision -> executeManeuverCandidate
// (reads the target's Prone state BEFORE applyManeuverOutcome) -> recordCreatureEvent -> buildEvent. Harness shape copied from
// dungeon-combat-agent-decision-display.test.mjs. Live shape: `actor.conditions` is a Collection (iterable of condition items with `slug`);
// the compendium/source shape is an Array of the same items. increaseCondition("prone") adds the condition, so a read AFTER the apply
// would always say Prone.

const G = 100;
const MODULE_ID = "pf2e-dungeon-crawl";
const proneItem = () => ({ slug: "prone", type: "condition", system: { slug: "prone" } });
// Foundry's Collection extends Map but iterates its VALUES (Array.from(collection) gives the items, not [id, item] pairs).
const collectionOf = (items) => {
  const m = new Map(items.map((c, i) => [`c${i}`, c]));
  m[Symbol.iterator] = function () { return this.values(); };
  m.add = (c) => m.set(`c${m.size}`, c);
  return m;
};

function makeToken({ id, x, y, disposition }) {
  const token = { id, x, y, disposition, width: 1, height: 1, hidden: false, name: id };
  token.update = vi.fn(async function (changes) { Object.assign(this, changes); });
  token.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); });
  return token;
}

function makeCombatant({ id, gx, gy, disposition, conditions }) {
  const flags = { agentControlled: true };
  const actor = {
    id: `${id}-actor`, type: "npc", conditions, items: [], itemTypes: { weapon: [] },
    skills: { athletics: {}, intimidation: {} }, attributes: { immunities: [] },
    applyDamage: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async () => {}),
    system: { actions: [], traits: { size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  actor.increaseCondition = vi.fn(async (slug) => {
    if (slug !== "prone") return;
    if (Array.isArray(actor.conditions)) actor.conditions = [...actor.conditions, proneItem()];
    else actor.conditions.add(proneItem());
  });
  return { id, name: id, isDefeated: false, token: makeToken({ id: `${id}-tok`, x: gx * G, y: gy * G, disposition }), getFlag: (_m, key) => flags[key], actor };
}

function setup({ outcome, shape, alreadyProne }) {
  const initial = alreadyProne ? [proneItem()] : [];
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, conditions: [] });
  const opponent = makeCombatant({ id: "opp", gx: 1, gy: 0, disposition: 1, conditions: shape === "collection" ? collectionOf(initial) : initial });
  const flags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "atk", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "maneuver", slug: "trip", targetId: "opp" }], counter: 1 },
  };
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: attacker, combatants: [attacker, opponent], flags,
    getFlag: (_m, key) => flags[key], setFlag: async (_m, key, value) => { flags[key] = value; },
    scene: { grid: { size: G, distance: 5 }, width: 8 * G, height: G, walls: { contents: [] }, regions: [] },
  };
  game.pf2e = { actions: { trip: vi.fn(({ callback }) => callback({ outcome })) } };
  return { combat, opponent };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  let nextId = 1;
  globalThis.ChatMessage = {
    create: vi.fn(async (data) => ({ id: `msg${nextId++}`, ...data, update: vi.fn(async () => {}) })),
    getSpeaker: vi.fn(({ token }) => ({ token: token?.id })),
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  class DamageRoll {
    async evaluate() { this.total = 3; }
  }
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
  globalThis.game = {
    i18n: { format: (key) => key }, user: { flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    combats: { has: () => false }, time: { worldTime: 1000 }, messages: { get: () => undefined },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

const knocked = async (opts) => {
  const { combat } = setup(opts);
  await applyAgentDecision(combat, "atk", "maneuver:trip:opp");
  const events = combat.flags.creatureEvents?.atk?.current ?? [];
  const trip = events.find((e) => e.kind === "other" || e.name === "Trip") ?? events[0];
  expect(trip, "the Trip left an event").toBeTruthy();
  return trip.knockedProneIds ?? [];
};

describe.each(["collection", "array"])("a Trip's knockedProneIds, target conditions as a %s", (shape) => {
  it.each(["success", "criticalSuccess"])("%s against a target that is not Prone counts", async (outcome) => {
    expect(await knocked({ outcome, shape, alreadyProne: false })).toEqual(["opp"]);
  });
  it.each(["success", "criticalSuccess"])("%s against a target already Prone does not count", async (outcome) => {
    expect(await knocked({ outcome, shape, alreadyProne: true })).toEqual([]);
  });
  it.each(["failure", "criticalFailure"])("%s does not count", async (outcome) => {
    expect(await knocked({ outcome, shape, alreadyProne: false })).toEqual([]);
  });
});
