import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { recordOf } from "../scripts/spells-in-play.mjs";
import { makeScene, MID } from "./helpers/spells-in-play-scene.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2346: the spells-in-play Sustain end to end through the real getPendingAgentTurn / applyAgentDecision path (harness from
// dungeon-combat-sustained-save.test.mjs): the dragon controls a sustained fire Region, an enemy stands in it, so its turn
// offers Sustain; taking it moves the record's `until`. The module.mjs hook is pinned by source (the project's idiom for
// module.mjs, tests/module-sustained-effects-entry.test.mjs).
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

const itemList = (arr) => Object.assign([...arr], { contents: arr, get: () => null });
function makeCombatant({ id, gx, gy, disposition, agent = true }) {
  const flags = agent ? { agentControlled: true } : {};
  const conditions = [];
  const actor = {
    type: "npc", level: 1, conditions, items: itemList([]), itemTypes: { weapon: [], action: [], feat: [], effect: [] }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn(() => null), getFlag: () => undefined, update: vi.fn(async () => {}), uuid: `Actor.${id}`, signature: `sig-${id}`, traits: new Set(),
    isImmuneTo: vi.fn(() => false),
    saves: { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf("failure") })) } },
    system: { actions: [], traits: { size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  return {
    id, name: id, tokenId: `tok-${id}`, isDefeated: false,
    token: { id: `tok-${id}`, x: gx * G, y: gy * G, disposition, width: 1, height: 1, update: vi.fn(), move: vi.fn() },
    getFlag: (_m, k) => flags[k], actor,
  };
}
const regionOf = (id) => ({
  id, name: "Wall of Fire", getFlag: () => undefined, behaviors: [], flags: { pf2e: { origin: { type: "spell", actor: "Actor.mage1", uuid: "Actor.mage1.Item.sp1", name: "Wall of Fire", traits: ["fire"], castRank: 4 } } },
  bounds: { x: 3 * G, y: 0, width: G, height: G }, testPoint: (p) => p.x >= 3 * G && p.x < 4 * G && p.y >= 0 && p.y < G,
});

function setup({ pcAt = [4, 0], takenFromEnemy = false } = {}) {
  const npc = makeCombatant({ id: "src", gx: 0, gy: 0, disposition: -1 });
  const pc = makeCombatant({ id: "pc1", gx: pcAt[0], gy: pcAt[1], disposition: 1 });
  const record = {
    sourceId: "region:r1", regionId: "r1", name: "Wall of Fire", rank: 4, controllerTokenId: "tok-src", controllerActorUuid: "Actor.src",
    sustained: true, maxRounds: 10, beganRound: 1, sustainedRound: 1, until: { round: 2, turn: 1 }, takenFromEnemy, since: 1,
  };
  const scene = makeScene({ flags: { spellsInPlay: { "region:r1": record } }, regions: [regionOf("r1")] });
  Object.assign(scene, { id: "s", width: 8 * G, height: 4 * G, walls: { contents: [] }, createEmbeddedDocuments: vi.fn(async (_t, d) => d.map((x, i) => ({ id: `t${i}`, ...x }))) });
  const flags = { dungeonSlot: "slot-1", agentTurnState: { combatantId: "src", round: 2, turn: 0, actionsRemaining: 3, mapIncrement: 0, counter: 1, maneuverPicks: [] } };
  const combatants = [npc, pc];
  const combat = {
    id: "combat-1", round: 2, turn: 0, combatant: npc, combatants, turns: combatants, scene,
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; },
  };
  scene.grid = { size: G, distance: 5 };
  return { npc, pc, combat, scene, flags };
}
const sustainOf = (pending) => pending.candidates.find((c) => c.type === "sustain" && c.spellSourceId);

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: { escapeHTML: (t) => String(t) } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x" } } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = {
    i18n: { format: (k) => k }, user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    users: { activeGM: { isSelf: true }, filter: () => [] }, combats: { has: () => false, contents: [] }, messages: { contents: [] },
    time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } }, packs: new Map(),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("the spell Sustain through the real agent path (#2346)", () => {
  it("offers Sustain to the AI controller of a sustained spell with an enemy in its area, and taking it moves until", async () => {
    const s = setup();
    const candidate = sustainOf(await getPendingAgentTurn(s.combat));
    expect(candidate).toMatchObject({ id: "sustain:spell:region:r1", cost: 1, spellSourceId: "region:r1" });
    await applyAgentDecision(s.combat, "src", candidate.id, "r");
    expect(recordOf(s.scene, "region:r1")).toMatchObject({ sustainedRound: 2, until: { round: 3, turn: 1 }, controllerTokenId: "tok-src" });
  });
  it("is not offered when nobody is near and the spell was not taken from an enemy", async () => {
    const s = setup({ pcAt: [7, 3] });
    expect(sustainOf(await getPendingAgentTurn(s.combat))).toBeUndefined();
  });
  it("is offered for a spell taken from an enemy with nobody near", async () => {
    const s = setup({ pcAt: [7, 3], takenFromEnemy: true });
    expect(sustainOf(await getPendingAgentTurn(s.combat))).toBeTruthy();
  });
  it("an ability Sustain (#1102) still takes the old path (no spellSourceId)", async () => {
    const src = readCombatSource();
    expect(src).toMatch(/candidate\.spellSourceId\s*\n\s*\?\s*await executeSpellSustain\(combat, combatant, candidate\)[^\n]*\n\s*:\s*await executeSustain\(combatant, candidate, sustainDepsFor\(combat, combatant\)\)/);
  });
});

describe("module.mjs wiring (#2346)", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("sweeps the spells in play on the same hook as the sustained-effect sweep, after it", () => {
    expect(src).toMatch(/import \{[^}]*sweepSpellsInPlay[^}]*\} from "\.\/spells-in-play-turn\.mjs"/);
    const a = src.indexOf("await sweepSustainedEffects(combat)");
    const b = src.indexOf("await sweepSpellsInPlay(combat)");
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(src.slice(b, b + 200)).toMatch(/\.catch\(/);
  });
});
