import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn, getAgentTurnState, runAgentDecisionLoop } from "../scripts/dungeon-combat.mjs";
import { recordGrab } from "../scripts/dungeon-strike-riders.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #2332: the once-per-turn candidates call (the model's picks among the turn's vocabulary) was fetched once and kept,
// so an ability that became eligible mid-turn (Haul Away once a grab is recorded) was in the vocabulary but never in
// the picks, and never offered. These run the REAL loop, getPendingAgentTurn, applyAgentDecision and grab recorder; only
// the two agent-service fetches are faked.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const haulAway = () => {
  const f = fixture.entries.find((e) => e.name === "Haul Away" && e.actors.includes("Giant Worker Ant"));
  return {
    id: "Haul Away-id", type: "action", name: "Haul Away",
    system: { actionType: { value: "action" }, actions: { value: 1 }, description: { value: f.item.system.description.value }, traits: { value: [] }, frequency: null },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
};
const gallop = () => ({ id: "g1", name: "Gallop", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: "<p>The riding horse Strides twice. It has a +10-foot circumstance bonus to its Speed during these Strides.</p>" } }, update: vi.fn(), toMessage: vi.fn() });

function mk({ id, gx, gy, disposition, items = [], type = "npc" }) {
  const c = makeCombatant({ id, gx, gy, disposition, type, speed: 50 });
  c.actor.items = items;
  c.actor.itemTypes.action = items.filter((i) => i.type === "action");
  c.token.elevation = 0;
  c.actor.system.traits.size.value = "med";
  c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
  return c;
}

function board() {
  const carrier = mk({ id: "carrier", gx: 1, gy: 1, disposition: -1, items: [haulAway(), gallop()] });
  const pc = mk({ id: "pc", gx: 0, gy: 1, disposition: 1, type: "character" });
  const gob = mk({ id: "gob", gx: 20, gy: 1, disposition: 1 });
  const combat = makeCombat(carrier, [pc, gob], { picks: null, width: 24 });
  combat.turns = [carrier, pc, gob];
  combat.combatants = Object.assign([carrier, pc, gob], { get: (id) => [carrier, pc, gob].find((c) => c.id === id) });
  return { combat, carrier, pc, gob };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "https://agent.example", agentServiceApiKey: "k" })[key] };
  setCarryTable(TABLE);
});
afterEach(() => {
  setCarryTable(null);
  vi.restoreAllMocks();
});

/** Fakes for the two service calls: the candidates call picks every entry it is shown, the decision call follows `script`. */
function services(script) {
  const shown = [];
  const decisions = [];
  const fetchCandidates = vi.fn(async ({ vocabulary }) => {
    shown.push(vocabulary.map((v) => `${v.type}:${v.slug}`));
    return { picks: vocabulary.map((v) => ({ type: v.type, slug: v.slug, targetId: v.targetId ?? null })), meta: {} };
  });
  const fetchDecision = vi.fn(async ({ context }) => {
    decisions.push(context.candidates.map((c) => c.id));
    return script.shift() ?? { candidateId: "endTurn", rationale: "done" };
  });
  return { shown, decisions, fetchCandidates, fetchDecision };
}

describe("an ability that becomes eligible mid-turn is offered at the next decision (#2332)", () => {
  it("Haul Away appears in the candidates after a grab is recorded, without resetting the turn state", async () => {
    const { combat, carrier, pc } = board();
    pc.actor.conditions = [];
    const svc = services([{ candidateId: "npcMove:g1:approach:gob", rationale: "move" }]);
    // the real applyAgentDecision, then the grab the strike (not simulated here) would have recorded through the real recorder
    const applyDecision = async (...args) => {
      const next = await applyAgentDecision(...args);
      pc.actor.conditions = [{ slug: "grabbed" }];
      await recordGrab(combat, carrier, pc, { limb: "jaws" });
      return next ? await getPendingAgentTurn(combat) : next;
    };
    await runAgentDecisionLoop(combat, carrier, { fetchCandidates: svc.fetchCandidates, fetchDecision: svc.fetchDecision, applyDecision, armTimeout: vi.fn() });
    expect(svc.shown[0]).toEqual(expect.arrayContaining(["npcMove:gallop"]));
    expect(svc.shown[0]).not.toContain("npcMove:haul-away");
    // the second decision's candidates carry Haul Away although the turn's picks were already fetched once
    expect(svc.decisions.length).toBeGreaterThan(1);
    expect(svc.decisions[1].some((id) => id.startsWith("npcMove:Haul Away-id:"))).toBe(true);
    expect(svc.shown.at(-1)).toContain("npcMove:haul-away");
  });

  it("asks again only for a vocabulary it has not offered: an unchanged vocabulary fetches picks once per turn", async () => {
    const { combat, carrier } = board();
    const svc = services([{ candidateId: "npcMove:g1:approach:gob", rationale: "move" }]);
    await runAgentDecisionLoop(combat, carrier, { fetchCandidates: svc.fetchCandidates, fetchDecision: svc.fetchDecision, applyDecision: applyAgentDecision, armTimeout: vi.fn() });
    expect(svc.fetchCandidates).toHaveBeenCalledTimes(1);
    expect(getAgentTurnState(combat, "carrier").offeredKeys).toEqual(expect.arrayContaining(["npcMove\u0000gallop\u0000gob"]));
  });
});

describe("a newly eligible feat is offered the same way (#2332)", () => {
  it("fetches the picks again when the feat vocabulary gains an entry, once per new entry", async () => {
    const { combat, carrier } = board();
    const feat = { type: "feat", slug: "reloading-strike", targetId: null };
    const base = { combatId: combat.id, combatantId: "carrier", context: { candidates: [], roundNumber: 1 }, candidates: [], maneuverVocabulary: [], npcMoveVocabulary: [{ type: "npcMove", slug: "gallop", targetId: "gob" }] };
    const first = { ...base, featVocabulary: [] };
    const second = { ...base, featVocabulary: [feat] };
    const getPending = vi.fn().mockResolvedValueOnce(first).mockResolvedValue(second);
    const shown = [];
    const fetchCandidates = vi.fn(async ({ vocabulary }) => { shown.push(vocabulary.map((v) => v.slug)); return { picks: [], meta: {} }; });
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: "x", rationale: "r" });
    const applyDecision = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second).mockResolvedValueOnce(second).mockResolvedValue(null);
    await runAgentDecisionLoop(combat, carrier, { fetchCandidates, fetchDecision, getPending, applyDecision, armTimeout: vi.fn() });
    expect(shown).toEqual([["gallop"], ["reloading-strike", "gallop"]]);
  });
});
