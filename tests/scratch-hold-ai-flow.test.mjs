import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, autoPlayCombatantTurnIfDue, AGENT_TIMEOUT_MS } from "../scripts/dungeon-combat.mjs";

// #3082 Task 2: a held AI turn can still be stepped by an explicit applyAgentDecision (the verifier flow). Real
// getPendingAgentTurn candidate generation and real applyAgentDecision execution over a live-shaped AI combatant
// (agentControlled flag, scene.flags[MODULE_ID] + getFlag, undefined when unset).
// Re-arm sites (the post-action armAgentTimeout) all call the gated function, so a fake-timer count of 0 proves silence.

const GRID = 100;
const M = "pf2e-dungeon-crawl";

function makeToken({ x, y, disposition }) {
  const t = { x, y, disposition };
  t.update = vi.fn(async function (c) { Object.assign(this, c); });
  t.move = vi.fn(async function ({ x: nx, y: ny }) { Object.assign(this, { x: nx, y: ny }); });
  return t;
}
function makeCombatant({ id, gx, gy, disposition, ai = false }) {
  const flags = ai ? { agentControlled: true } : {};
  return {
    id, name: id, isDefeated: false,
    token: makeToken({ x: gx * GRID, y: gy * GRID, disposition }),
    getFlag: (_m, k) => flags[k],
    actor: { id: `a-${id}`, system: { actions: [], attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } } },
  };
}
const armed = [];
const serviceCalls = () => globalThis.fetch.mock.calls.filter(([u]) => String(u).startsWith("http://svc"));
function setup(sceneFlags) {
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, ai: true });
  const opponent = makeCombatant({ id: "opp", gx: 8, gy: 0, disposition: 1 });
  const flags = { dungeonSlot: "slot-1" };
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: attacker, combatants: [attacker, opponent],
    getFlag: (_m, k) => flags[k],
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    nextTurn: vi.fn(async () => {}),
    scene: {
      id: "s1", grid: { size: GRID, distance: 5 }, walls: { contents: [] }, regions: [], width: 12 * GRID, height: GRID,
      flags: { [M]: { ...sceneFlags } }, getFlag: (_m, k) => sceneFlags[k],
    },
  };
  return { combat, attacker, opponent };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.fetch = vi.fn(async () => { throw new Error("no network in tests"); }); // table loads reject quietly; the agent service is asserted separately
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  globalThis.game = {
    user: { isGM: true }, combats: { has: () => true },
    i18n: { format: (k) => k, localize: (k) => k },
    settings: { get: (_m, k) => (k === "agentServiceUrl" ? "http://svc" : "") },
    scenes: { get: () => undefined }, messages: { get: () => undefined },
  };
  // The agent fallback timer (delay AGENT_TIMEOUT_MS) is recorded and never scheduled; every other delay (action pacing) runs at 0.
  armed.length = 0;
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation((fn, ms, ...rest) => {
    if (ms >= AGENT_TIMEOUT_MS) { armed.push(ms); return 0; }
    return real(fn, 0, ...rest);
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("held turn flow (#3082)", () => {
  it("turn start on a held combat arms no timer and starts no loop; getPendingAgentTurn still lists real candidates", async () => {
    const { combat } = setup({ holdAi: true });
    await autoPlayCombatantTurnIfDue(combat);
        expect(armed).toEqual([]);
    expect(serviceCalls()).toEqual([]);
    const turn = await getPendingAgentTurn(combat);
    expect(turn.candidates.find((c) => c.id === "stride:approach:opp")).toBeDefined();
    // the GM was told once
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toContain("PF2EDC.Dungeon.HoldAiNote");
  });

  it("applyAgentDecision applies the chosen candidate and the post-action re-arm stays silent, twice in a row", async () => {
    const { combat, attacker } = setup({ holdAi: true });
    await autoPlayCombatantTurnIfDue(combat);
    const first = await getPendingAgentTurn(combat);
    const stride = first.candidates.find((c) => c.id === "stride:approach:opp");
    const next = await applyAgentDecision(combat, "atk", stride.id);
    expect(attacker.token.move).toHaveBeenCalled();
    expect(armed).toEqual([]);
    expect(next?.candidates?.length).toBeGreaterThan(0); // the next candidate list is still real
    const again = next.candidates.find((c) => c.id.startsWith("stride:") || c.id.startsWith("strike") ) ?? next.candidates[0];
    await applyAgentDecision(combat, "atk", again.id);
    expect(armed).toEqual([]);
    expect(serviceCalls()).toEqual([]);
  });

  it("the same fixture with the flag unset arms the timer at turn start and again after an applied action", async () => {
    const { combat } = setup({});
    globalThis.game.settings.get = () => "";
    await autoPlayCombatantTurnIfDue(combat);
    expect(armed.length).toBeGreaterThan(0);
    armed.length = 0;
    const turn = await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", turn.candidates.find((c) => c.id === "stride:approach:opp").id);
    expect(armed.length).toBeGreaterThan(0);
    expect(globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content).join()).not.toContain("HoldAiNote");
  });
});

describe("resume flow (#3082)", () => {
  it("clearing the flag restarts the held turn through the real turn-start calls: timer armed, loop reaches the service", async () => {
    const { handleHoldCleared } = await import("../scripts/scratch-hold-ai.mjs");
    const { noteAgentPhase, armAgentTimeout, runAgentDecisionLoop } = await import("../scripts/dungeon-combat.mjs");
    const { combat } = setup({ holdAi: true });
    await autoPlayCombatantTurnIfDue(combat);
    expect(armed).toEqual([]);
    expect(serviceCalls()).toEqual([]);
    // the GM clears the flag: the scene now reads unheld and updateScene fires with the change
    combat.scene.getFlag = () => undefined;
    combat.scene.flags[M] = {};
    const loops = [];
    const resume = (c, cb) => { noteAgentPhase(c, cb.id, "setup"); armAgentTimeout(c, cb); loops.push(runAgentDecisionLoop(c, cb)); };
    expect(await handleHoldCleared(combat.scene, { flags: { [M]: { "-=holdAi": null } } }, { combats: [combat], isGm: () => true, resume })).toBe(true);
    await Promise.allSettled(loops);
    expect(armed.length).toBeGreaterThan(0);
    expect(serviceCalls().length).toBeGreaterThan(0);
  });
});
