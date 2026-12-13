import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  runAgentDecisionLoop,
  armAgentTimeout,
  noteCandidateStageInfo,
  noteCandidateFailureRun,
  takeCandidateStageInfo,
  AGENT_TIMEOUT_MS,
  CANDIDATES_TIMEOUT_MS,
} from "../scripts/dungeon-combat.mjs";
import { AgentServiceError, fetchCombatCandidates } from "../scripts/agent-service-client.mjs";

// #1148: the candidate stage's failure is recorded (status/reason/clientMs)
// without changing turn behavior, and linked to a decision-stage fallback.

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

let seq = 0;
function makeCombat(over = {}) {
  seq += 1;
  const flags = {};
  return {
    id: `cs-combat-${seq}`,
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
function installGame(extra = {}) {
  globalThis.game = {
    settings: { get: (_m, key) => ({ agentServiceUrl: "https://agent.example", agentServiceApiKey: "k" })[key] },
    ...extra,
  };
}
const vocabulary = [{ type: "maneuver", slug: "trip", targetId: "opp1" }];
const pendingTurn = (id = "cs") => ({
  combatId: id, combatantId: "atk", context: { candidates: [], roundNumber: 1 }, candidates: [], maneuverVocabulary: vocabulary,
});
const combatant = { id: "atk", name: "Goblin", token: { id: "tok1", hidden: false, name: "Goblin" } };

function loopDeps(over = {}) {
  return {
    fetchCandidates: vi.fn().mockResolvedValue({ picks: [] }),
    fetchDecision: vi.fn().mockResolvedValue({ candidateId: "endTurn" }),
    getPending: vi.fn().mockResolvedValue(pendingTurn()),
    applyDecision: vi.fn().mockResolvedValueOnce(pendingTurn()).mockResolvedValueOnce(null),
    armTimeout: vi.fn(),
    ...over,
  };
}
async function runLoop(combat, deps) {
  vi.useFakeTimers();
  const p = runAgentDecisionLoop(combat, combatant, deps);
  await vi.runAllTimersAsync();
  await p;
  vi.useRealTimers();
}

describe("candidate stage failure capture (#1148)", () => {
  it("a throwing call records status/reason/clientMs/deterministicUsed, persists [], never retries, re-arms the timer", async () => {
    installGame();
    const combat = makeCombat();
    const err = new AgentServiceError("x", { kind: "http", status: 502, serviceMessage: "boom" });
    const deps = loopDeps({ fetchCandidates: vi.fn().mockRejectedValue(err) });
    await runLoop(combat, deps);

    expect(combat.flags.agentTurnState.maneuverPicks).toEqual([]);
    expect(deps.fetchCandidates).toHaveBeenCalledTimes(1);
    expect(deps.armTimeout).toHaveBeenCalledWith(combat, combatant);
    const stage = deps.applyDecision.mock.calls[0][4].candidateStage;
    expect(stage).toMatchObject({
      status: "http", reason: "boom", httpStatus: 502, fallback: true, deterministicUsed: true,
      meta: { clientMs: expect.any(Number) },
      picks: { returned: 0, accepted: 0, dropped: [], droppedMore: 0 },
    });
    expect(stage.vocabulary.total).toBe(1);
    expect(deps.applyDecision.mock.calls[1][4]).not.toHaveProperty("candidateStage");
  });

  // #2335: LiteLLM now fails a stalled reasoning call at 25 s. The service
  // relays that as a 502 shaped like server.mjs handleCombatCandidates' catch
  // (error + meta from the generator's failure meta); drive the REAL client
  // through it and check the turn still proceeds on the fallback path.
  it("a LiteLLM upstream timeout relayed as the service's real 502 body falls back without an unhandled error (#2335)", async () => {
    installGame();
    const combat = makeCombat();
    const body = {
      error: "combat-candidates: generation failed: request failed (502): litellm Timeout Error: OpenrouterException - The operation was aborted",
      meta: { provider: "litellm", tier: "reasoning", model: "reasoning", serverMs: 25040 },
    };
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => body });
    const deps = loopDeps({
      fetchCandidates: vi.fn((args) => fetchCombatCandidates({ ...args, baseUrl: "https://agent.example", apiKey: "k", fetchImpl })),
    });
    await runLoop(combat, deps);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(combat.flags.agentTurnState.maneuverPicks).toEqual([]);
    const stage = deps.applyDecision.mock.calls[0][4].candidateStage;
    expect(stage).toMatchObject({ status: "http", httpStatus: 502, fallback: true, deterministicUsed: true });
    expect(stage.reason).toContain("generation failed");
    // the decision stage still runs (second applyDecision call) and the timer is re-armed
    expect(deps.applyDecision).toHaveBeenCalledTimes(2);
    expect(deps.armTimeout).toHaveBeenCalledWith(combat, combatant);
  });

  it("a timeout error uses CANDIDATES_TIMEOUT_MS for its text and keeps the log line", async () => {
    installGame();
    const combat = makeCombat();
    const err = new AgentServiceError("agent-service-client: /v1/combat-candidates timeout: aborted", { kind: "timeout" });
    const deps = loopDeps({ fetchCandidates: vi.fn().mockRejectedValue(err) });
    await runLoop(combat, deps);
    const stage = deps.applyDecision.mock.calls[0][4].candidateStage;
    expect(stage.status).toBe("timeout");
    expect(stage.reason).toBe(`no response after ${CANDIDATES_TIMEOUT_MS / 1000} s`);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("timed out after 20 s"));
  });

  it("ok-empty is recorded without a fallback", async () => {
    installGame();
    const combat = makeCombat();
    const deps = loopDeps({ fetchCandidates: vi.fn().mockResolvedValue({ picks: [] }) });
    await runLoop(combat, deps);
    const stage = deps.applyDecision.mock.calls[0][4].candidateStage;
    expect(stage).toMatchObject({ status: "ok-empty", fallback: false, deterministicUsed: false });
  });

  it("a non-array picks response is malformed and a fallback", async () => {
    installGame();
    const combat = makeCombat();
    const deps = loopDeps({ fetchCandidates: vi.fn().mockResolvedValue({ nope: 1 }) });
    await runLoop(combat, deps);
    expect(deps.applyDecision.mock.calls[0][4].candidateStage).toMatchObject({ status: "malformed", fallback: true });
  });

  it("success keeps its picks and is status ok", async () => {
    installGame();
    const combat = makeCombat();
    const good = { type: "maneuver", slug: "trip", targetId: "opp1", rationale: "r" };
    const deps = loopDeps({ fetchCandidates: vi.fn().mockResolvedValue({ picks: [good], meta: { model: "m" } }) });
    await runLoop(combat, deps);
    expect(combat.flags.agentTurnState.maneuverPicks).toEqual([good]);
    expect(deps.applyDecision.mock.calls[0][4].candidateStage).toMatchObject({
      status: "ok", fallback: false, meta: { model: "m", clientMs: expect.any(Number) },
    });
  });

  it("a classification throw is swallowed and the turn continues", async () => {
    installGame();
    const combat = makeCombat();
    const hostile = new Error("bad");
    Object.defineProperty(hostile, "kind", { get() { throw new Error("getter boom"); } });
    const deps = loopDeps({ fetchCandidates: vi.fn().mockRejectedValue(hostile) });
    await runLoop(combat, deps);
    expect(combat.flags.agentTurnState.maneuverPicks).toEqual([]);
    expect(deps.fetchDecision).toHaveBeenCalled();
    expect(deps.applyDecision).toHaveBeenCalled();
    expect(deps.applyDecision.mock.calls[0][4]).not.toHaveProperty("candidateStage");
  });
});

describe("candidate stage link to the decision-stage fallback (#1148)", () => {
  function armSetup(combat) {
    const messages = new Map();
    let n = 0;
    globalThis.ChatMessage = {
      create: vi.fn(async (data) => {
        const m = { id: `m${++n}`, ...data, update: vi.fn() };
        messages.set(m.id, m);
        return m;
      }),
      getWhisperRecipients: () => [{ id: "gm1" }],
    };
    globalThis.ui = { notifications: { warn: vi.fn() } };
    globalThis.game = {
      ...globalThis.game,
      combats: { has: () => true },
      i18n: { format: (key) => key, localize: (key) => key },
      messages: { get: (id) => messages.get(id) },
    };
    globalThis.foundry = { utils: {} };
    combat.combatant = combatant;
    combat.combatants = [combatant];
  }

  it("decision failure after a stage failure: only the FIRST heuristic record carries candidateStage", async () => {
    installGame();
    const combat = makeCombat();
    const deps = loopDeps({
      fetchCandidates: vi.fn().mockRejectedValue(new AgentServiceError("x", { kind: "network" })),
      fetchDecision: vi.fn().mockRejectedValue(new Error("decision down")),
    });
    await runLoop(combat, deps);
    expect(deps.applyDecision).not.toHaveBeenCalled();

    armSetup(combat);
    const playHeuristic = vi.fn(async (_c, _cb, { onAction }) => {
      await onAction({ id: "seek", type: "seek", summary: "Seek", cost: 1 }, []);
      await onAction({ id: "seek2", type: "seek", summary: "Seek again", cost: 1 }, []);
    });
    vi.useFakeTimers();
    const done = armAgentTimeout(combat, combatant, { playHeuristic });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    await done;

    const [first, second] = combat.flags.agentLog;
    expect(first).toMatchObject({ source: "fallback", fallbackReason: "error", candidateStage: { status: "network", fallback: true } });
    expect(second).not.toHaveProperty("candidateStage");
    expect(takeCandidateStageInfo(combat, "atk")).toBeNull();
  });

  it("a successful decision attaches the block to the first model record and clears the side store", async () => {
    installGame();
    const combat = makeCombat();
    const deps = loopDeps({ fetchCandidates: vi.fn().mockRejectedValue(new AgentServiceError("x", { kind: "network" })) });
    await runLoop(combat, deps);
    expect(deps.applyDecision.mock.calls[0][4].candidateStage.status).toBe("network");
    expect(takeCandidateStageInfo(combat, "atk")).toBeNull();
  });

  it("the side store is consumed once, keyed by round/turn, and bounded", () => {
    const combat = makeCombat();
    noteCandidateStageInfo(combat, "atk", { status: "http" });
    expect(takeCandidateStageInfo({ ...combat, turn: 1 }, "atk")).toBeNull();
    expect(takeCandidateStageInfo(combat, "atk")).toEqual({ status: "http" });
    expect(takeCandidateStageInfo(combat, "atk")).toBeNull();

    const first = makeCombat();
    noteCandidateStageInfo(first, "atk", { status: "first" });
    for (let i = 0; i < 250; i += 1) noteCandidateStageInfo(makeCombat(), "atk", { status: "x" });
    expect(takeCandidateStageInfo(first, "atk")).toBeNull();
  });
});

describe("candidate failure GM whisper (#1234)", () => {
  const FLAG = "candidateFailureRun";
  const fail = (status = "timeout", reason = "no response after 20 s") => ({ status, reason, fallback: true });
  const ok = { status: "ok", fallback: false };
  let created;
  function setup({ threshold, activeGm = true, createRejects = false } = {}) {
    created = [];
    globalThis.ChatMessage = {
      getWhisperRecipients: () => [{ id: "gm1" }, { id: "gm2" }],
      create: vi.fn(async (d) => {
        if (createRejects) throw new Error("chat down");
        created.push(d);
      }),
    };
    installGame({
      users: { activeGM: { isSelf: activeGm } },
      i18n: {
        format: (key, data) => `${key}|${data.count}|${data.detail}`,
        localize: (k) => k,
      },
      settings: {
        get: (_m, key) => ({ agentServiceUrl: "https://agent.example", agentServiceApiKey: "k", candidateFailureWhisperThreshold: threshold })[key],
      },
    });
  }
  afterEach(() => {
    delete globalThis.ChatMessage;
  });

  it("whispers the GMs exactly once at the third consecutive failure", async () => {
    setup();
    const combat = makeCombat();
    for (let i = 0; i < 2; i++) await noteCandidateFailureRun(combat, fail());
    expect(created).toHaveLength(0);
    await noteCandidateFailureRun(combat, fail("http", "boom"));
    expect(created).toHaveLength(1);
    expect(created[0].whisper).toEqual(["gm1", "gm2"]);
    expect(created[0].content).toBe("PF2EDC.Dungeon.Combat.CandidateFailureWhisper|3|http: boom");
    await noteCandidateFailureRun(combat, fail());
    await noteCandidateFailureRun(combat, fail());
    expect(created).toHaveLength(1);
    expect(combat.flags[FLAG]).toEqual({ run: 5, notified: true });
  });

  it("an ok stage clears the run and a new run of three whispers again", async () => {
    setup();
    const combat = makeCombat();
    for (let i = 0; i < 3; i++) await noteCandidateFailureRun(combat, fail());
    await noteCandidateFailureRun(combat, ok);
    expect(combat.flags[FLAG]).toEqual({ run: 0, notified: false });
    for (let i = 0; i < 3; i++) await noteCandidateFailureRun(combat, fail());
    expect(created).toHaveLength(2);
  });

  it("failures from different combatants share one run (via the loop)", async () => {
    setup();
    const combat = makeCombat();
    for (const id of ["a", "b", "c"]) {
      const deps = loopDeps({
        fetchCandidates: vi.fn().mockRejectedValue(new AgentServiceError("x", { kind: "network" })),
        getPending: vi.fn().mockResolvedValue({ ...pendingTurn(), combatantId: id }),
        applyDecision: vi.fn().mockResolvedValueOnce({ ...pendingTurn(), combatantId: id }).mockResolvedValueOnce(null),
      });
      await runLoop(combat, deps);
    }
    expect(created).toHaveLength(1);
    expect(created[0].content).toContain("|3|network: ");
  });

  it("threshold 0 never whispers or writes the flag; a lowered threshold applies mid-combat", async () => {
    setup({ threshold: 0 });
    const combat = makeCombat();
    for (let i = 0; i < 4; i++) await noteCandidateFailureRun(combat, fail());
    expect(created).toHaveLength(0);
    setup({ threshold: 2 });
    await noteCandidateFailureRun(combat, fail());
    expect(created).toHaveLength(1);
  });

  it("invalid stored thresholds fall back to 3", async () => {
    for (const bad of [-1, 2.5, "x", null]) {
      setup({ threshold: bad });
      const combat = makeCombat();
      for (let i = 0; i < 2; i++) await noteCandidateFailureRun(combat, fail());
      expect(created).toHaveLength(0);
      await noteCandidateFailureRun(combat, fail());
      expect(created).toHaveLength(1);
    }
  });

  it("a client that is not the active GM neither writes nor whispers", async () => {
    setup({ activeGm: false });
    const combat = makeCombat();
    for (let i = 0; i < 3; i++) await noteCandidateFailureRun(combat, fail());
    expect(created).toHaveLength(0);
    expect(combat.setFlag).not.toHaveBeenCalled();
  });

  it("does not write the flag when the state is unchanged", async () => {
    setup();
    const combat = makeCombat();
    await noteCandidateFailureRun(combat, ok);
    await noteCandidateFailureRun(combat, null);
    expect(combat.setFlag).not.toHaveBeenCalled();
  });

  it("a stored run of 2 whispers on the next failure", async () => {
    setup();
    const combat = makeCombat();
    combat.flags[FLAG] = { run: 2, notified: false };
    await noteCandidateFailureRun(combat, fail());
    expect(created).toHaveLength(1);
  });

  it("escapes HTML in the reason and renders a null reason without a dangling colon", async () => {
    setup({ threshold: 1 });
    await noteCandidateFailureRun(makeCombat(), fail("http", "<b>x</b>"));
    expect(created[0].content).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(created[0].content).not.toContain("<b>");
    setup({ threshold: 1 });
    await noteCandidateFailureRun(makeCombat(), { status: "malformed", reason: null, fallback: true });
    expect(created[0].content.endsWith("|malformed")).toBe(true);
  });

  it("a rejecting setFlag or ChatMessage.create never breaks the turn or loses the stage", async () => {
    setup({ threshold: 1, createRejects: true });
    const combat = makeCombat();
    const realSet = combat.setFlag.getMockImplementation();
    combat.setFlag.mockImplementation(async (m, key, value) => {
      if (key === FLAG) throw new Error("flag down");
      return realSet(m, key, value);
    });
    const deps = loopDeps({ fetchCandidates: vi.fn().mockRejectedValue(new AgentServiceError("x", { kind: "timeout" })) });
    await runLoop(combat, deps);
    expect(deps.applyDecision.mock.calls[0][4].candidateStage).toMatchObject({ status: "timeout", fallback: true });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("agent-service:"), expect.anything());

    setup({ threshold: 1, createRejects: true });
    const combat2 = makeCombat();
    const deps2 = loopDeps({ fetchCandidates: vi.fn().mockRejectedValue(new AgentServiceError("x", { kind: "timeout" })) });
    await runLoop(combat2, deps2);
    expect(deps2.applyDecision.mock.calls[0][4].candidateStage).toMatchObject({ status: "timeout" });
  });

  it("a throwing setting read is swallowed", async () => {
    setup();
    globalThis.game.settings.get = (_m, key) => {
      if (key === "candidateFailureWhisperThreshold") throw new Error("no setting");
      return undefined;
    };
    await expect(noteCandidateFailureRun(makeCombat(), fail())).resolves.toBeUndefined();
  });
});
