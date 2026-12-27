import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeAreaMoveEntries } from "../scripts/dungeon-combat.mjs";

// #2857 follow-up. Pack text (pf2e 8.7.2), Tattoo Guardian, Bond with Ward: "The tattoo guardian occupies the same space as its ward and moves with its ward ...
// Area effects apply to both the guardian and the ward, as normal for an area effect." (Chakanaj, Bond with Host: the same with "host".) Hurricane Blast's save
// only decides whether a creature is MOVED, so a hidden bonded guardian is left out of its set (it travels with its host, never on its own), exactly like the
// Overflowing Tide push. A FREE guardian is an ordinary creature. Harness adapted from dungeon-combat-area-move-execute.test.mjs (real ability texts).
const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const MODULE = "pf2e-dungeon-crawl";

function blastItem(creature, { value = 1 } = {}) {
  const e = entries.find((x) => x.actor === creature && x.name === "Hurricane Blast");
  return {
    id: "hb1", name: "Hurricane Blast", slug: "hurricane-blast", type: "action", uuid: "Actor.dj.Item.hb1", img: "icons/x.webp",
    system: { ...e.item.system, frequency: { ...e.item.system.frequency, value } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

function makeCombatant({ id, gx, gy, disposition, outcome = "failure", items = [], traits = [], type = "npc", sceneDocFlags = {} }) {
  const flags = { agentControlled: true };
  const conditions = [];
  const actor = {
    type, level: 5, conditions, items,
    itemTypes: { weapon: [], action: items, feat: [], effect: [] },
    skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn(() => null),
    increaseCondition: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, data) => data),
    uuid: `Actor.${id}`,
    traits: new Set(traits),
    isImmuneTo: vi.fn(() => false),
    applyDamage: vi.fn(async () => {}),
    saves: {
      fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
      reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
      will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
    },
    getFlag: () => undefined,
    system: { actions: [], traits: { value: traits, size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  return {
    id, name: id, isDefeated: false,
    token: {
      x: gx * G, y: gy * G, disposition, width: 1, height: 1,
      update: vi.fn(async function (c) { Object.assign(this, c); }),
      move: vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); }),
    },
    getFlag: (_m, k) => flags[k], actor,
  };
}

function setup({ source = { gx: 10, gy: 10 }, pcs: pcSpecs, item = blastItem("Djinni"), dropOffs = null, sceneRegions = [] }) {
  const npc = makeCombatant({ id: "djinni", gx: source.gx, gy: source.gy, disposition: -1, items: [item], traits: ["air", "elemental"] });
  const pcs = pcSpecs.map((p) => makeCombatant({ disposition: 1, type: "character", ...p }));
  const flags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "djinni", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "areaMove", slug: "hurricane-blast", rationale: "scatter them" }], counter: 1 },
  };
  const combatants = [npc, ...pcs];
  const sceneFlags = dropOffs ? { dropOffs } : {};
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: {
      id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, regions: sceneRegions, tokens: [],
      getFlag: (_m, k) => sceneFlags[k],
      createEmbeddedDocuments: vi.fn(async (_t, data) => data),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    },
  };
  return { npc, pcs, combat, item, flags };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { arcane: "x", air: "x" } }, Dice: { rolls: [class DamageRoll { constructor(f) { this.f = f; } async evaluate() { this.total = Number.parseInt(this.f, 10); return this; } }] } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = {
    i18n: { format: (k) => k },
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    combats: { has: () => false }, messages: { contents: [] }, time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } }, packs: new Map(),
    actors: { party: { members: [] } },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers();
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });


const bond = (c, hostTokenId, { hidden = true, state = "bonded" } = {}) => {
  c.actor.getFlag = (m, k) => (m === MODULE && k === "bond" ? { hostTokenId, state } : undefined);
  c.token.hidden = hidden;
};

async function decide(combat, id = "areaMove:hb1") {
  const p = applyAgentDecision(combat, "djinni", id, "r");
  await vi.runAllTimersAsync();
  return p;
}
const at = (c) => [c.token.x / G, c.token.y / G];

describe("Hurricane Blast leaves a hidden bonded guardian with its host (#2857)", () => {
  const board = () => setup({ pcs: [{ id: "host", gx: 12, gy: 10 }, { id: "guard", gx: 12, gy: 10 }] });
  it("the offer counts and lists only the host", () => {
    const { npc, combat, pcs } = board();
    bond(pcs[1], "t-host");
    pcs[0].token.id = "t-host";
    const [entry] = computeAreaMoveEntries(combat, npc, 3);
    expect(entry.affectedIds).toEqual(["host"]);
  });
  it("using it pushes the host, rolls no save for the guardian and never touches the guardian's token", async () => {
    const { combat, pcs } = board();
    bond(pcs[1], "t-host");
    pcs[0].token.id = "t-host";
    const before = at(pcs[0]);
    await decide(combat);
    expect(at(pcs[0])).not.toEqual(before);
    expect(pcs[0].actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(pcs[1].actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(pcs[1].token.move).not.toHaveBeenCalled();
    expect(at(pcs[1])).toEqual([12, 10]);
  });
  it("a FREE (visible) guardian is an ordinary creature: it saves and is pushed on its own", async () => {
    const { combat, pcs } = board();
    bond(pcs[1], "t-host", { hidden: false, state: "free" });
    await decide(combat);
    expect(pcs[1].actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(at(pcs[1])).not.toEqual([12, 10]);
  });
  it("a bonded guardian whose token is not hidden is not dropped (only the hidden one rides with its host)", async () => {
    const { combat, pcs } = board();
    bond(pcs[1], "t-host", { hidden: false });
    await decide(combat);
    expect(pcs[1].actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });
});
