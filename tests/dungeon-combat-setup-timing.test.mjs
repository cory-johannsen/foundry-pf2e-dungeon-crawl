import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getPendingAgentTurn,
  runAgentDecisionLoop,
  decisionDetailFields,
  measureAgentSetup,
} from "../scripts/dungeon-combat.mjs";
import { createSetupTimer } from "../scripts/setup-timing.mjs";

// #1207: per-builder timing inside getPendingAgentTurn and its recording on
// the turn's first record. Stub shape copied from
// dungeon-combat-agent-maneuver-pending.test.mjs.

const G = 100;

beforeEach(() => {
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: async () => {}, getWhisperRecipients: () => [] };
  globalThis.game = {
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    i18n: { format: (k) => k },
    messages: { contents: [] },
    combats: { contents: [], has: () => false },
    modules: { get: () => ({ version: "0" }) },
    time: { worldTime: 1000 },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

function mk(id, gx, gy, disposition, { type = "npc", skills = {}, size = "med", immunities = [], agent = true, held = true } = {}) {
  const flags = { agentControlled: agent };
  const items = held ? [{ type: "weapon", system: { equipped: { carryType: "held" } } }] : [];
  return {
    id,
    name: id,
    isDefeated: false,
    token: { x: gx * G, y: gy * G, disposition, width: 1, height: 1 },
    getFlag: (_m, k) => flags[k],
    actor: {
      type,
      conditions: [],
      items,
      skills,
      itemTypes: { weapon: [] },
      attributes: { immunities },
      system: {
        actions: [],
        traits: { size: { value: size } },
        attributes: { hp: { value: 20, max: 20 } },
        movement: { speeds: { land: { value: 30 } } },
      },
    },
  };
}

function mkCombat(combatants, current) {
  const flags = { dungeonSlot: "slot-1", reactionUsed: {} };
  return {
    id: "c1",
    round: 1,
    turn: 0,
    combatant: current,
    combatants,
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => {
      flags[k] = v;
    },
    scene: {
      id: "s",
      grid: { size: G, distance: 5 },
      width: 10 * G,
      height: 3 * G,
      tokens: [],
      walls: { contents: [] },
      regions: [],
    },
  };
}


const SKILLED = { athletics: {}, intimidation: {} };

function fixture() {
  const me = mk("atk", 0, 0, -1, { skills: SKILLED });
  const opp = mk("opp1", 1, 0, 1, { type: "character" });
  return mkCombat([me, opp], me);
}

describe("getPendingAgentTurn timer (#1207)", () => {
  it("returns a deep-equal result with and without a timer", async () => {
    const plain = await getPendingAgentTurn(fixture());
    const timed = await getPendingAgentTurn(fixture(), { timer: createSetupTimer() });
    expect(plain).not.toBeNull();
    expect(timed).toEqual(plain);
  });

  it("records the builder names and a total", async () => {
    const timer = createSetupTimer();
    await getPendingAgentTurn(fixture(), { timer });
    const names = timer.report().entries.map((e) => e.name);
    for (const n of [
      "maneuvers", "selfEffect", "compositeFeats", "targetedSelfEffect", "targetedActions",
      "npcAbility", "npcMove", "npcStrike", "npcSelf", "npcProse", "npcSummon",
    ]) {
      expect(names).toContain(n);
    }
    expect(timer.report().totalMs).toBeGreaterThanOrEqual(0);
  });

  it("a null pending turn with a timer is still null", async () => {
    const combat = fixture();
    combat.combatant = null;
    expect(await getPendingAgentTurn(combat, { timer: createSetupTimer() })).toBeNull();
  });

  it("a throwing builder rethrows the same error with a timer", async () => {
    const make = () => {
      const c = fixture();
      Object.defineProperty(c.combatant.actor, "itemTypes", {
        get() {
          throw new Error("itemTypes exploded");
        },
      });
      return c;
    };
    await expect(getPendingAgentTurn(make())).rejects.toThrow("itemTypes exploded");
    await expect(getPendingAgentTurn(make(), { timer: createSetupTimer() })).rejects.toThrow("itemTypes exploded");
  });

  it("a timer whose clock throws never changes the result", async () => {
    const plain = await getPendingAgentTurn(fixture());
    const timed = await getPendingAgentTurn(fixture(), {
      timer: createSetupTimer(() => {
        throw new Error("clock");
      }),
    });
    expect(timed).toEqual(plain);
  });

  it("does not write turn state or flags on the read path", async () => {
    const combat = fixture();
    const spy = vi.fn(combat.setFlag);
    combat.setFlag = spy;
    await getPendingAgentTurn(combat, { timer: createSetupTimer() });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("runAgentDecisionLoop setup recording (#1207)", () => {
  const combatant = { id: "atk", name: "Goblin", token: { id: "t", hidden: false, name: "Goblin" } };
  const slowReport = {
    totalMs: 11234,
    entries: [
      { name: "npcAbility", ms: 7810 },
      { name: "selfEffect", ms: 2290 },
      { name: "areaPlacements", ms: 604, count: 3 },
      { name: "d", ms: 5 },
      { name: "e", ms: 4 },
      { name: "f", ms: 3 },
    ],
  };
  const pendingTurn = () => ({ combatantId: "atk", context: { candidates: [], roundNumber: 1 }, candidates: [] });

  function setup(report = slowReport) {
    globalThis.game = {
      settings: { get: (_m, key) => ({ agentServiceUrl: "https://agent.example", agentServiceApiKey: "k" })[key] },
    };
    const timers = [];
    const deps = {
      makeSetupTimer: vi.fn(() => {
        const t = { time: (_n, fn) => fn(), report: () => report };
        timers.push(t);
        return t;
      }),
      fetchCandidates: vi.fn().mockResolvedValue({ picks: [] }),
      fetchDecision: vi.fn().mockResolvedValue({ candidateId: "endTurn" }),
      getPending: vi.fn().mockResolvedValue(pendingTurn()),
      applyDecision: vi.fn().mockResolvedValueOnce(pendingTurn()).mockResolvedValueOnce(pendingTurn()).mockResolvedValueOnce(null),
      armTimeout: vi.fn(),
    };
    return { deps, timers };
  }
  async function run(deps) {
    vi.useFakeTimers();
    const combat = { id: "c-" + Math.random(), round: 1, turn: 0, getFlag: () => undefined, setFlag: async () => {} };
    const p = runAgentDecisionLoop(combat, combatant, deps);
    await vi.runAllTimersAsync();
    await p;
    vi.useRealTimers();
  }

  it("passes a timer on the first getPending call only", async () => {
    const { deps, timers } = setup();
    await run(deps);
    expect(deps.getPending.mock.calls[0][1]).toEqual({ timer: timers[0] });
    for (const call of deps.getPending.mock.calls.slice(1)) expect(call[1]?.timer).toBeUndefined();
    expect(deps.makeSetupTimer).toHaveBeenCalledTimes(1);
  });

  it("puts meta.setup (totalMs + top 5) on the first applied action only", async () => {
    const { deps } = setup();
    await run(deps);
    const calls = deps.applyDecision.mock.calls;
    expect(calls.length).toBe(3);
    expect(calls[0][4].meta.setup).toEqual({
      totalMs: 11234,
      top: [
        { name: "npcAbility", ms: 7810 },
        { name: "selfEffect", ms: 2290 },
        { name: "areaPlacements", ms: 604 },
        { name: "d", ms: 5 },
        { name: "e", ms: 4 },
      ],
    });
    expect(calls[1][4].meta).not.toHaveProperty("setup");
    expect(calls[2][4].meta).not.toHaveProperty("setup");
  });

  it("logs one console line above 2 s and none below", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const slow = setup();
    await run(slow.deps);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      "pf2e-dungeon-crawl: agent setup 11234 ms (npcAbility 7810, selfEffect 2290, areaPlacements 604)",
    );
    log.mockClear();
    const fast = setup({ totalMs: 1500, entries: [{ name: "a", ms: 1500 }] });
    await run(fast.deps);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("a failing timer or report never breaks the turn", async () => {
    const { deps } = setup();
    deps.makeSetupTimer = vi.fn(() => {
      throw new Error("nope");
    });
    await run(deps);
    expect(deps.applyDecision).toHaveBeenCalled();
    expect(deps.applyDecision.mock.calls[0][4].meta).not.toHaveProperty("setup");
  });

  it("the details sanitizer keeps meta.setup through to the stored record", () => {
    const setupInfo = { totalMs: 3000, top: [{ name: "a", ms: 3000 }] };
    const out = decisionDetailFields({ meta: { clientMs: 5, setup: setupInfo } });
    expect(out.meta.setup).toEqual(setupInfo);
  });
});

describe("measureAgentSetup (#1207)", () => {
  let table;
  beforeEach(() => {
    table = vi.spyOn(console, "table").mockImplementation(() => {});
  });

  it("labels run 1 first and the rest warm, defaulting to 3 runs, and prints one table per run", async () => {
    const out = await measureAgentSetup(fixture());
    expect(out.ok).toBe(true);
    expect(out.runs.map((r) => r.label)).toEqual(["first", "warm", "warm"]);
    for (const r of out.runs) {
      expect(r.totalMs).toEqual(expect.any(Number));
      expect(r.entries.length).toBeGreaterThan(0);
    }
    expect(table).toHaveBeenCalledTimes(3);
  });

  it("returns the same data it printed", async () => {
    const out = await measureAgentSetup(fixture(), { runs: 2 });
    expect(table).toHaveBeenCalledTimes(2);
    const printed = table.mock.calls.map((c) => c[0]);
    printed.forEach((rows, i) => expect(rows).toEqual(out.runs[i].entries));
  });

  it("clamps runs to 1..10", async () => {
    expect((await measureAgentSetup(fixture(), { runs: 0 })).runs).toHaveLength(1);
    expect((await measureAgentSetup(fixture(), { runs: 99 })).runs).toHaveLength(10);
    expect((await measureAgentSetup(fixture(), { runs: "x" })).runs).toHaveLength(3);
  });

  it("does nothing for a non-GM", async () => {
    game.user.isGM = false;
    const out = await measureAgentSetup(fixture());
    expect(out).toEqual({ ok: false, message: expect.any(String) });
    expect(table).not.toHaveBeenCalled();
  });

  it("explains when there is no combat", async () => {
    game.combat = null;
    const out = await measureAgentSetup(undefined);
    expect(out).toEqual({ ok: false, message: expect.any(String) });
    expect(out.runs).toBeUndefined();
  });

  it("explains on a player-character turn or a non-AI combatant, with no data", async () => {
    const pc = mk("pc", 0, 0, 1, { type: "character", agent: false });
    const opp = mk("o", 1, 0, -1);
    const out = await measureAgentSetup(mkCombat([pc, opp], pc));
    expect(out.ok).toBe(false);
    expect(out.runs).toBeUndefined();
    const npcNotAi = mk("n", 0, 0, -1, { agent: false });
    expect((await measureAgentSetup(mkCombat([npcNotAi, opp], npcNotAi))).ok).toBe(false);
    expect(table).not.toHaveBeenCalled();
  });

  it("defaults to game.combat", async () => {
    game.combat = fixture();
    const out = await measureAgentSetup();
    expect(out.ok).toBe(true);
  });

  it("never writes turn state or flags, and accepts resetCaches", async () => {
    const combat = fixture();
    const spy = vi.fn(combat.setFlag);
    combat.setFlag = spy;
    const out = await measureAgentSetup(combat, { runs: 2, resetCaches: true });
    expect(out.ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });
});
