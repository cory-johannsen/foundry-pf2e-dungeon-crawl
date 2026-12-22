import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setSaveOverridesTable, validateSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { registerNaturalInvisibilityHooks, setNaturalInvisibilityTable, validateNaturalInvisibilityTable } from "../scripts/natural-invisibility.mjs";

// #2874 Task 4: the whole poltergeist, end to end with the REAL pf2e 8.7.2 item texts, the shipped tables and the real hooks: Invisible
// on joining a combat, Frighten offered only then, used (a 30-foot Will save for Frightened 2), the poltergeist appears, and the start
// of its next turn hides it again. Saves are scripted; the actor keeps real condition and flag state.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FRIGHTEN = load("tests/fixtures/poltergeist-frighten-items.json").Poltergeist;
const PASSIVE = load("tests/fixtures/natural-invisibility-items.json").naturalInvisibility;
const OVERRIDES = validateSaveOverridesTable(load("data/npc-save-overrides.json")).entries;
const NI = validateNaturalInvisibilityTable(load("data/npc-natural-invisibility.json")).entries;
const G = 100;
const M = "pf2e-dungeon-crawl";
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

const token = ({ x, y, disposition }) => ({ x, y, disposition, width: 1, height: 1, update: vi.fn(), move: vi.fn() });

function pcCombatant(id, gx, outcome) {
  const flags = { agentControlled: true };
  const actor = {
    type: "character", level: 5, conditions: [], items: [], itemTypes: { weapon: [], action: [], feat: [], effect: [] }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn(() => null), increaseCondition: vi.fn(async () => {}), isImmuneTo: vi.fn(() => false),
    saves: { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
    system: { actions: [], traits: { size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 25 } } } },
  };
  return { id, name: id, isDefeated: false, token: token({ x: gx * G, y: 0, disposition: 1 }), getFlag: (_m, k) => flags[k], actor };
}

function poltergeist() {
  const flags = { agentControlled: true };
  const aflags = {};
  const conds = new Set();
  const item = { id: "ab1", name: "Frighten", slug: null, type: "action", system: structuredClone(FRIGHTEN.system), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
  const passive = { id: "ni1", ...structuredClone(PASSIVE), slug: null };
  const actor = {
    type: "npc", level: 5, items: [item, passive], itemTypes: { weapon: [], action: [item, passive], feat: [], effect: [] }, skills: {}, attributes: { immunities: [] },
    hasCondition: (s) => conds.has(s), getCondition: (s) => (conds.has(s) ? { slug: s } : null),
    getRollOptions: () => [...conds].map((s) => `self:condition:${s}`),
    increaseCondition: vi.fn(async (s) => { conds.add(s); }),
    decreaseCondition: vi.fn(async (s, o) => { if (o?.forceRemove) conds.delete(s); }),
    getFlag: (m, k) => aflags[`${m}.${k}`], setFlag: async (m, k, v) => { aflags[`${m}.${k}`] = structuredClone(v); }, unsetFlag: async (m, k) => { delete aflags[`${m}.${k}`]; },
    isImmuneTo: vi.fn(() => false), saves: {},
    system: { actions: [], traits: { size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 0 } } } },
  };
  const c = { id: "pg", name: "Poltergeist", isDefeated: false, token: token({ x: 0, y: 0, disposition: -1 }), getFlag: (_m, k) => flags[k], actor };
  return { c, actor, conds, item };
}

function board({ near = "failure", far = "failure" } = {}) {
  const pg = poltergeist();
  const pcNear = pcCombatant("near", 3, near);
  const pcFar = pcCombatant("far", 12, far); // 60 ft: outside the 30-foot emanation
  const flags = { dungeonSlot: "slot-1", agentTurnState: { combatantId: "pg", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "npcAbility", slug: "frighten", targetId: null, rationale: "r" }], counter: 1 } };
  const combatants = [pg.c, pcNear, pcFar];
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: pg.c, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 16 * G, height: 4 * G, walls: { contents: [] }, regions: [], createEmbeddedDocuments: vi.fn(async (_t, d) => d), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
  for (const c of combatants) c.parent = combat;
  return { ...pg, pcNear, pcFar, combat, flags };
}

let hooks;
beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x" } } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= 6 * G } }) } }; // the 30-foot emanation, in pixels
  globalThis.game = { i18n: { format: (k) => k }, user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) }, users: { activeGM: { isSelf: true } }, combats: { has: () => false }, messages: { contents: [] }, time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  setSaveOverridesTable(OVERRIDES);
  setNaturalInvisibilityTable(NI);
  const on = {};
  registerNaturalInvisibilityHooks({ on: (n, f) => { on[n] = f; } }, { isGm: () => true });
  hooks = on;
});
afterEach(() => { setSaveOverridesTable([]); setNaturalInvisibilityTable(null); vi.restoreAllMocks(); });

const gmText = () => ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
const frightenOffers = async (b) => ((await getPendingAgentTurn(b.combat)).npcAbilityVocabulary ?? []).filter((v) => /frighten/i.test(v.name ?? v.label ?? v.summary ?? ""));

describe("a poltergeist in a combat", () => {
  it("is Invisible when it joins, so Frighten is offered; visible, it is not", async () => {
    const b = board();
    expect(await frightenOffers(b)).toHaveLength(0); // outside a combat, as the GM left it: visible, nothing offered
    await hooks.createCombatant(b.c);
    expect(b.conds.has("invisible")).toBe(true);
    expect(await frightenOffers(b)).not.toHaveLength(0);
  });
  it("Frighten: the 30-foot save, Frightened 2 on a failure, the poltergeist appears, and its next turn hides it again", async () => {
    const b = board();
    await hooks.createCombatant(b.c);
    const r = await applyAgentDecision(b.combat, "pg", "npcAbility:ab1", "r");
    expect(b.pcNear.actor.saves.will.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 21 } }));
    expect(b.pcFar.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(b.pcNear.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 2 });
    expect(b.conds.has("invisible")).toBe(false);
    expect(b.actor.getFlag(M, "frightenRevealed")).toEqual({ combatantId: "pg", round: 1 });
    expect(JSON.stringify(b.combat.getFlag(M, "agentLog"))).toMatch(/appears/);
    expect(await frightenOffers(b)).toHaveLength(0); // visible: no second Frighten
    b.combat.round = 2;
    await hooks.updateCombat(b.combat, { turn: 0, round: 2 });
    expect(b.conds.has("invisible")).toBe(true);
    expect(b.actor.getFlag(M, "frightenRevealed")).toBeUndefined();
  });
  it("#3328 an Invisible already on the poltergeist (the pack's shipped item) is adopted: Frighten reveals it and its next turn restores it", async () => {
    const b = board();
    b.conds.add("invisible"); // the shipped condition, before the poltergeist joins
    await hooks.createCombatant(b.c);
    expect(b.actor.getFlag(M, "naturalInvisibility")).toEqual({ addedByModule: false, adopted: true, combatId: expect.anything() });
    await applyAgentDecision(b.combat, "pg", "npcAbility:ab1", "r");
    expect(b.conds.has("invisible")).toBe(false);
    b.combat.round = 2;
    await hooks.updateCombat(b.combat, { turn: 0, round: 2 });
    expect(b.conds.has("invisible")).toBe(true);
  });
});
