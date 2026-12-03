import { describe, it, expect, vi, afterEach } from "vitest";
import {
  armAgentTimeout,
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
