import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import { HOLD_AI_FLAG, aiTurnsHeld, markHoldAi, noteHeldOnce, holdAgentTurn } from "../scripts/scratch-hold-ai.mjs";
import { armAgentTimeout, runAgentDecisionLoop, takeAgentPhase, AGENT_TIMEOUT_MS } from "../scripts/dungeon-combat.mjs";
import { AGENT_PHASES } from "../scripts/combat-primitives.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #3082: the holdAi scene flag stops AI-controlled turns from deciding. Fixtures carry the LIVE scene shape
// (scene.flags["pf2e-dungeon-crawl"] plus scene.getFlag, undefined when unset: read-only REST query of a scratch scene,
// 2026-12-19) and the plain-object shape.
const M = "pf2e-dungeon-crawl";
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const liveScene = (flags = {}, extra = {}) => ({ id: "s1", name: "zz", flags: { [M]: { ...flags } }, getFlag: (m, k) => (m === M ? flags[k] : undefined), setFlag: vi.fn(async () => {}), ...extra });
const flagsOnly = (flags) => ({ id: "s2", flags: { [M]: flags } });
let seq = 0;
function makeCombat(scene, over = {}) {
  seq += 1;
  const flags = {};
  return { id: `hc-${seq}`, round: 1, turn: 0, scene, flags, getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }), ...over };
}

describe("aiTurnsHeld", () => {
  it("is true only for holdAi === true, on getFlag-style and flags-only scenes", () => {
    expect(aiTurnsHeld(makeCombat(liveScene({ holdAi: true })))).toBe(true);
    expect(aiTurnsHeld(makeCombat(flagsOnly({ holdAi: true })))).toBe(true);
  });
  it("is false for \"true\", false, unset, other flags and no scene, and never throws", () => {
    expect(aiTurnsHeld(makeCombat(liveScene({ holdAi: "true" })))).toBe(false);
    expect(aiTurnsHeld(makeCombat(liveScene({ holdAi: false })))).toBe(false);
    expect(aiTurnsHeld(makeCombat(liveScene({ noRewards: true })))).toBe(false);
    expect(aiTurnsHeld(makeCombat(flagsOnly({})))).toBe(false);
    expect(aiTurnsHeld(makeCombat(null))).toBe(false);
    expect(aiTurnsHeld(null)).toBe(false);
    expect(aiTurnsHeld(undefined)).toBe(false);
  });
  it("flag name", () => expect(HOLD_AI_FLAG).toBe("holdAi"));
});

describe("markHoldAi", () => {
  it("sets the flag once on a scratch scene", async () => {
    const sc = liveScene();
    globalThis.game = { settings: { get: () => ({}) } };
    await markHoldAi(sc);
    expect(sc.setFlag).toHaveBeenCalledTimes(1);
    expect(sc.setFlag).toHaveBeenCalledWith(M, "holdAi", true);
  });
  it("THROWS on an encounter scene, a dungeon-run scene or no scene, and sets nothing", async () => {
    const enc = liveScene({ encounterScene: { encounterId: "e" } });
    globalThis.game = { settings: { get: () => ({}) } };
    await expect(markHoldAi(enc)).rejects.toThrow(/holdAi:.*real-play.*no combat started/);
    const run = liveScene();
    globalThis.game = { settings: { get: () => ({ s1: { rooms: {} } }) } };
    await expect(markHoldAi(run)).rejects.toThrow(/real-play/);
    await expect(markHoldAi(null)).rejects.toThrow(/no scene/);
    expect(enc.setFlag).not.toHaveBeenCalled();
    expect(run.setFlag).not.toHaveBeenCalled();
  });
});

describe("noteHeldOnce", () => {
  it("whispers once per combat (Combat flag holdAiNoted), again for another combat", async () => {
    globalThis.game = { i18n: { localize: (k) => k } };
    const whisper = vi.fn(async () => {});
    const a = makeCombat(liveScene({ holdAi: true }));
    expect(await noteHeldOnce(a, { whisper })).toBe(true);
    expect(await noteHeldOnce(a, { whisper })).toBe(false);
    expect(a.flags.holdAiNoted).toBe(true);
    expect(whisper).toHaveBeenCalledTimes(1);
    expect(whisper.mock.calls[0][0]).toContain("PF2EDC.Dungeon.HoldAiNote");
    const b = makeCombat(liveScene({ holdAi: true }));
    expect(await noteHeldOnce(b, { whisper })).toBe(true);
    expect(whisper).toHaveBeenCalledTimes(2);
  });
  it("a failing whisper does not throw", async () => {
    globalThis.game = { i18n: { localize: (k) => k } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = makeCombat(liveScene({ holdAi: true }));
    await expect(noteHeldOnce(c, { whisper: async () => { throw new Error("x"); } })).resolves.toBe(true);
  });
});

describe("holdAgentTurn", () => {
  it("held: records phase held, whispers once, returns true; unheld: does nothing and returns false", async () => {
    globalThis.game = { i18n: { localize: (k) => k } };
    const note = vi.fn(); const whisper = vi.fn(async () => {});
    const held = makeCombat(liveScene({ holdAi: true }));
    expect(await holdAgentTurn(held, { id: "g" }, { noteAgentPhase: note, whisper })).toBe(true);
    expect(note).toHaveBeenCalledWith(held, "g", "held");
    expect(await holdAgentTurn(held, { id: "g" }, { noteAgentPhase: note, whisper })).toBe(true);
    expect(whisper).toHaveBeenCalledTimes(1);
    const free = makeCombat(liveScene());
    note.mockClear();
    expect(await holdAgentTurn(free, { id: "g" }, { noteAgentPhase: note, whisper })).toBe(false);
    expect(note).not.toHaveBeenCalled();
    expect(free.flags.holdAiNoted).toBeUndefined();
  });
});

describe("the gates in dungeon-combat.mjs", () => {
  function setup(sceneFlags) {
    const combatant = { id: "atk", name: "Goblin", token: { id: "t", hidden: false, name: "Goblin" } };
    const combat = makeCombat(liveScene(sceneFlags), { combatant, combatants: [combatant] });
    globalThis.ChatMessage = { create: vi.fn(async (d) => ({ id: "m", ...d })), getWhisperRecipients: () => [{ id: "gm1" }] };
    globalThis.ui = { notifications: { warn: vi.fn() } };
    globalThis.game = { combats: { has: () => true }, i18n: { format: (k) => k, localize: (k) => k }, messages: { get: () => undefined }, settings: { get: () => "http://svc" } };
    globalThis.foundry = { utils: {} };
    return { combat, combatant };
  }
  it("armAgentTimeout on a held combat returns at once: no timer, no heuristic, no state write", async () => {
    const { combat, combatant } = setup({ holdAi: true });
    vi.useFakeTimers();
    const playHeuristic = vi.fn(async () => {});
    await armAgentTimeout(combat, combatant, { playHeuristic });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS * 2);
    expect(playHeuristic).not.toHaveBeenCalled();
    expect(combat.setFlag).not.toHaveBeenCalled();
  });
  it("armAgentTimeout on an unflagged combat arms the timer and fires the heuristic as before", async () => {
    const { combat, combatant } = setup({});
    vi.useFakeTimers();
    const playHeuristic = vi.fn(async () => {});
    const p = armAgentTimeout(combat, combatant, { playHeuristic });
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    await p;
    expect(playHeuristic).toHaveBeenCalledTimes(1);
  });
  it("runAgentDecisionLoop on a held combat calls neither getPending nor fetchDecision, notes phase held, whispers once", async () => {
    const { combat, combatant } = setup({ holdAi: true });
    const getPending = vi.fn(); const fetchDecision = vi.fn(); const fetchCandidates = vi.fn(); const armTimeout = vi.fn();
    await runAgentDecisionLoop(combat, combatant, { getPending, fetchDecision, fetchCandidates, armTimeout });
    await runAgentDecisionLoop(combat, combatant, { getPending, fetchDecision, fetchCandidates, armTimeout });
    expect(getPending).not.toHaveBeenCalled();
    expect(fetchDecision).not.toHaveBeenCalled();
    expect(fetchCandidates).not.toHaveBeenCalled();
    expect(armTimeout).not.toHaveBeenCalled();
    expect(takeAgentPhase(combat, combatant.id)).toBe("held");
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toContain("PF2EDC.Dungeon.HoldAiNote");
  });
  it("runAgentDecisionLoop on an unflagged combat reaches getPending as before and whispers nothing", async () => {
    const { combat, combatant } = setup({});
    const getPending = vi.fn(async () => null);
    await runAgentDecisionLoop(combat, combatant, { getPending, makeSetupTimer: () => null });
    expect(getPending).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
  it("\"held\" is a known agent phase", () => expect(AGENT_PHASES.has("held")).toBe(true));
});

describe("seam: only call-through lines and imports are added to dungeon-combat.mjs (#2388)", () => {
  it("the #3082 lines are exactly the two imports, the two gates, the held pending-turn call-through and one cap read", () => {
    const s = readCombatSource();
    const lines = s.split("\n").filter((l) => l.includes("#3082"));
    expect(lines).toEqual([
      // #2728 PR 11: buildHeldPendingTurn's import and its call-through moved to combat-agent-turn.mjs (after the core in the combined source)
      // #2728 PR 9: the cap import and the cap read moved to combat-npc-abilities.mjs, which follows the core in the combined source
      'import { vocabularyCap } from "./vocabulary-caps.mjs"; // #3082',
      "  return entries.slice(0, vocabularyCap(TARGETED_ACTION_VOCABULARY_CAP)); // #3082",
      'import { buildHeldPendingTurn } from "./scratch-hold-ai.mjs"; // #3082',
      '  return buildHeldPendingTurn(combat, () => timer.time("total", () => buildPendingAgentTurn(combat, timer)), { getAgentTurnState, setAgentTurnState, vocabularyKeys }); // #3082 (held: every vocabulary entry is a candidate)',
      // #2728 PR 12: the two gates and their import moved to combat-agent-loop.mjs, which follows combat-agent-turn.mjs in the combined source (same three lines, now last)
      'import { aiTurnsHeld, holdAgentTurn } from "./scratch-hold-ai.mjs"; // #3082',
      "  if (aiTurnsHeld(combat)) return; // #3082",
      "  if (await holdAgentTurn(combat, combatant, { noteAgentPhase, whisper: whisperGmContent })) return; // #3082",
    ]);
  });
});

describe("lang", () => {
  it("HoldAiNote is the exact GM whisper and the held phase has a label", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Dungeon.HoldAiNote"]).toBe("AI turns are held on this scene (holdAi): all vocabulary entries exposed (caps lifted); read the candidates with getPendingAgentTurn and choose one with applyAgentDecision; clear the holdAi flag to let the AI resume.");
    expect(lang["PF2EDC.Dungeon.Combat.AgentPhase.held"]).toBeTruthy();
  });
});
