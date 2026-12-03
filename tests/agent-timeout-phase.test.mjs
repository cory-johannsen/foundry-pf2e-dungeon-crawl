import { describe, it, expect, vi, afterEach } from "vitest";
import {
  armAgentTimeout,
  runAgentDecisionLoop,
  noteAgentPhase,
  takeAgentPhase,
  nextAgentTimerGeneration,
  isLatestAgentTimer,
  AGENT_TIMEOUT_MS,
} from "../scripts/dungeon-combat.mjs";

// #1205: per-turn timer generation and phase tracking.

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let seq = 0;
function makeCombat(over = {}) {
  seq += 1;
  const flags = {};
  return {
    id: `pc-${seq}`,
    round: 1,
    turn: 0,
    flags,
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => {
      flags[key] = value;
    }),
    ...over,
  };
}

function setup() {
  const combatant = { id: "atk", name: "Goblin", token: { id: "tok1", hidden: false, name: "Goblin" } };
  const combat = makeCombat({ combatant, combatants: [combatant] });
  globalThis.ChatMessage = {
    create: vi.fn(async (data) => ({ id: "m", ...data, update: vi.fn() })),
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.game = {
    combats: { has: () => true },
    i18n: { format: (key) => key, localize: (key) => key },
    messages: { get: () => undefined },
  };
  globalThis.foundry = { utils: {} };
  return { combat, combatant };
}

describe("timer generation (#1205)", () => {
  it("a re-arm supersedes the earlier timer without any turn-state write", async () => {
    const { combat, combatant } = setup();
    const playHeuristic = vi.fn(async () => {});
    vi.useFakeTimers();
    const first = armAgentTimeout(combat, combatant, { playHeuristic });
    await vi.advanceTimersByTimeAsync(10000);
    const second = armAgentTimeout(combat, combatant, { playHeuristic });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS - 10000);
    await first;
    expect(playHeuristic).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10000);
    await second;
    expect(playHeuristic).toHaveBeenCalledOnce();
    expect(combat.setFlag).not.toHaveBeenCalled();
  });

  it("a lone timer still fires; the combatant/round/turn checks still bail", async () => {
    const { combat, combatant } = setup();
    const playHeuristic = vi.fn(async () => {});
    vi.useFakeTimers();
    const a = armAgentTimeout(combat, combatant, { playHeuristic });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    await a;
    expect(playHeuristic).toHaveBeenCalledTimes(1);

    const b = armAgentTimeout(combat, combatant, { playHeuristic });
    combat.turn = 1;
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    await b;
    expect(playHeuristic).toHaveBeenCalledTimes(1);

    const c = armAgentTimeout(combat, combatant, { playHeuristic });
    combat.combatant = { id: "other" };
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    await c;
    expect(playHeuristic).toHaveBeenCalledTimes(1);
  });

  it("generations are per-turn: another turn's arm does not supersede", () => {
    const combat = makeCombat();
    const g1 = nextAgentTimerGeneration(combat, "a");
    const other = nextAgentTimerGeneration(combat, "b");
    expect(isLatestAgentTimer(combat, "a", g1)).toBe(true);
    expect(isLatestAgentTimer(combat, "b", other)).toBe(true);
    const g2 = nextAgentTimerGeneration(combat, "a");
    expect(g2).toBeGreaterThan(g1);
    expect(isLatestAgentTimer(combat, "a", g1)).toBe(false);
    expect(isLatestAgentTimer(combat, "a", g2)).toBe(true);
    combat.round = 2;
    expect(isLatestAgentTimer(combat, "a", g1)).toBe(true); // different turn key, no entry
  });

  it("the generation map is bounded", () => {
    const combat = makeCombat();
    const first = nextAgentTimerGeneration(combat, "c0");
    for (let i = 1; i < 300; i += 1) nextAgentTimerGeneration(combat, `c${i}`);
    // oldest entry evicted: fails open (an evicted live timer still fires)
    expect(isLatestAgentTimer(combat, "c0", first)).toBe(true);
    const last = nextAgentTimerGeneration(combat, "c299");
    expect(isLatestAgentTimer(combat, "c299", last)).toBe(true);
  });
});

describe("phase tracking (#1205)", () => {
  it("notes and consumes a phase, keyed by the exact turn", () => {
    const combat = makeCombat();
    noteAgentPhase(combat, "a", "candidates");
    combat.round = 2;
    expect(takeAgentPhase(combat, "a")).toBeNull();
    combat.round = 1;
    expect(takeAgentPhase(combat, "a")).toBe("candidates");
    expect(takeAgentPhase(combat, "a")).toBeNull();
  });

  it("later notes overwrite earlier ones", () => {
    const combat = makeCombat();
    noteAgentPhase(combat, "a", "setup");
    noteAgentPhase(combat, "a", "decision");
    expect(takeAgentPhase(combat, "a")).toBe("decision");
  });

  it("ignores invalid phase names", () => {
    const combat = makeCombat();
    noteAgentPhase(combat, "a", "setup");
    noteAgentPhase(combat, "a", "bogus");
    noteAgentPhase(combat, "a", undefined);
    expect(takeAgentPhase(combat, "a")).toBe("setup");
  });

  it("is bounded", () => {
    const combat = makeCombat();
    for (let i = 0; i < 300; i += 1) noteAgentPhase(combat, `c${i}`, "setup");
    expect(takeAgentPhase(combat, "c0")).toBeNull();
    expect(takeAgentPhase(combat, "c299")).toBe("setup");
  });
});

describe("phase budgets through runAgentDecisionLoop (#1205)", () => {
  const vocabulary = [{ type: "maneuver", slug: "trip", targetId: "opp1" }];
  const pendingTurn = (withVocab = true) => ({
    combatId: "x",
    combatantId: "atk",
    context: { candidates: [], roundNumber: 1 },
    candidates: [],
    ...(withVocab ? { maneuverVocabulary: vocabulary } : {}),
  });
  const never = () => new Promise(() => {});
  const delayed = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

  function harness({ hang }) {
    const { combat, combatant } = setup();
    globalThis.game.settings = {
      get: (_m, key) => ({ agentServiceUrl: "https://agent.example", agentServiceApiKey: "k" })[key],
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    const playHeuristic = vi.fn(async (_c, _cb, { onAction }) => {
      await onAction({ id: "seek", type: "seek", summary: "Seek", cost: 1 }, []);
    });
    const armTimeout = vi.fn((c, cb) => armAgentTimeout(c, cb, { playHeuristic }));
    // Turn start (as in the dispatcher): phase setup, timer armed, loop launched un-awaited.
    noteAgentPhase(combat, "atk", "setup");
    armAgentTimeout(combat, combatant, { playHeuristic });
    const deps = {
      fetchCandidates: hang === "candidates" ? vi.fn(never) : vi.fn().mockResolvedValue({ picks: [] }),
      fetchDecision: hang === "decision" ? vi.fn(never) : vi.fn().mockResolvedValue({ candidateId: "endTurn" }),
      armTimeout,
      applyDecision: vi.fn().mockResolvedValue(null),
    };
    return { combat, combatant, playHeuristic, armTimeout, deps };
  }

  it("a hang in setup fires 45 s after setup began and says setup", async () => {
    const { combat, combatant, playHeuristic, deps } = harness({ hang: "setup" });
    runAgentDecisionLoop(combat, combatant, { ...deps, getPending: vi.fn(never) });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS - 1);
    expect(playHeuristic).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(playHeuristic).toHaveBeenCalledOnce();
    expect(combat.flags.agentLog[0]).toMatchObject({
      fallbackReason: "timeout",
      meta: { provider: "heuristic", timeoutMs: AGENT_TIMEOUT_MS, timeoutPhase: "setup" },
    });
    expect(globalThis.ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Dungeon.Combat.AgentTimeoutWarningPhase");
  });

  it("a hang in the candidates call fires 45 s after the call began, not after turn start", async () => {
    const { combat, combatant, playHeuristic, deps } = harness({ hang: "candidates" });
    runAgentDecisionLoop(combat, combatant, {
      ...deps,
      getPending: vi.fn(async () => {
        await delayed(30000);
        return pendingTurn();
      }),
    });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS + 29999);
    expect(playHeuristic).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(playHeuristic).toHaveBeenCalledOnce();
    expect(combat.flags.agentLog[0].meta).toMatchObject({ timeoutPhase: "candidates" });
    expect(combat.flags.agentLog[0].fallbackReason).toBe("timeout");
  });

  it("a hang in the decision call fires 45 s after it began and says decision", async () => {
    const { combat, combatant, playHeuristic, deps } = harness({ hang: "decision" });
    runAgentDecisionLoop(combat, combatant, {
      ...deps,
      getPending: vi.fn(async () => {
        await delayed(30000);
        return pendingTurn();
      }),
    });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS + 29999);
    expect(playHeuristic).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(playHeuristic).toHaveBeenCalledOnce();
    expect(combat.flags.agentLog[0].meta).toMatchObject({ timeoutPhase: "decision" });
  });

  it("a turn with no candidates stage re-arms at the decision boundary and never reports candidates", async () => {
    const { combat, combatant, playHeuristic, armTimeout, deps } = harness({ hang: "decision" });
    runAgentDecisionLoop(combat, combatant, {
      ...deps,
      getPending: vi.fn(async () => {
        await delayed(30000);
        return pendingTurn(false);
      }),
    });
    await vi.advanceTimersByTimeAsync(30000);
    expect(armTimeout).toHaveBeenCalledTimes(1);
    expect(deps.fetchCandidates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS - 1);
    expect(playHeuristic).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(playHeuristic).toHaveBeenCalledOnce();
    expect(combat.flags.agentLog[0].meta.timeoutPhase).toBe("decision");
  });

  it("does not double-arm at the candidates-to-decision boundary", async () => {
    const { combat, combatant, armTimeout, deps } = harness({ hang: "decision" });
    runAgentDecisionLoop(combat, combatant, { ...deps, getPending: vi.fn().mockResolvedValue(pendingTurn()) });
    await vi.advanceTimersByTimeAsync(1000);
    // before the candidates call + after the picks write; none before the decision call
    expect(armTimeout).toHaveBeenCalledTimes(2);
  });

  it("a fresh-turn timer with no phase noted keeps today's wording and omits timeoutPhase", async () => {
    const { combat, combatant } = setup();
    const playHeuristic = vi.fn(async (_c, _cb, { onAction }) => {
      await onAction({ id: "seek", type: "seek", summary: "Seek", cost: 1 }, []);
    });
    vi.useFakeTimers();
    const done = armAgentTimeout(combat, combatant, { playHeuristic });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    await done;
    expect(globalThis.ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Dungeon.Combat.AgentTimeoutWarning");
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toBe("PF2EDC.Dungeon.Combat.AgentTimeoutChat");
    expect(combat.flags.agentLog[0].meta).toEqual({ provider: "heuristic", timeoutMs: AGENT_TIMEOUT_MS });
  });

  it("the warning and chat carry the localized phase label", async () => {
    const { combat, combatant } = setup();
    const format = vi.fn((key) => key);
    globalThis.game.i18n = { format, localize: (key) => `L(${key})` };
    noteAgentPhase(combat, "atk", "candidates");
    vi.useFakeTimers();
    const done = armAgentTimeout(combat, combatant, { playHeuristic: vi.fn(async () => {}) });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    await done;
    const phaseLabel = "L(PF2EDC.Dungeon.Combat.AgentPhase.candidates)";
    expect(format).toHaveBeenCalledWith("PF2EDC.Dungeon.Combat.AgentTimeoutWarningPhase", { name: "Goblin", phase: phaseLabel });
    expect(format).toHaveBeenCalledWith("PF2EDC.Dungeon.Combat.AgentTimeoutChatPhase", { name: "Goblin", phase: phaseLabel });
  });

  it("a noted error reason keeps its reason and drops no phase info silently", async () => {
    const { combat, combatant } = setup();
    noteAgentPhase(combat, "atk", "decision");
    const playHeuristic = vi.fn(async (_c, _cb, { onAction }) => {
      await onAction({ id: "seek", type: "seek", summary: "Seek", cost: 1 }, []);
    });
    vi.useFakeTimers();
    const done = armAgentTimeout(combat, combatant, { playHeuristic });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    await done;
    expect(combat.flags.agentLog[0].fallbackReason).toBe("timeout");
  });
});
