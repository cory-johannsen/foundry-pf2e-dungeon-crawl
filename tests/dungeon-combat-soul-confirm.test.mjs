// tests/dungeon-combat-soul-confirm.test.mjs
// #1188: the hold-for-GM flow for Drain Soul / Trap Soul against a dying PC,
// through the real getPendingAgentTurn / applyAgentDecision rebuild.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  applyAgentDecision, getPendingAgentTurn, requestSoulConfirm, answerSoulConfirm, resolveSoulConfirmTimeout,
  expireSoulConfirmsForCombat, armAgentTimeout, runAgentDecisionLoop, getAgentTurnState, setAgentTurnState,
  AGENT_TIMEOUT_MS,
} from "../scripts/dungeon-combat.mjs";
import { initAgentTurnState, isExcluded, buildCandidateList } from "../scripts/agent-candidates.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-dying-abilities-slice.json", import.meta.url), "utf8"));
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const CAND = "npcSelf:ds1:pc";
const PICKS = [{ type: "npcSelf", slug: "drain-soul", targetId: "pc", rationale: "feed" }];

let settings;
let notices;
/** Fake every timer (beforeEach only fakes Date). */
function allFakeTimers() {
  vi.useRealTimers();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
}
function world({ mode = "confirm", timeoutS, party = ["pc", "pc2"], isGM = true } = {}) {
  settings = { movementStepDelayMs: 0, soulAbilitiesOnPcs: mode, dungeonRuns: {} };
  if (timeoutS !== undefined) settings.soulAbilityConfirmTimeoutS = timeoutS;
  globalThis.game.settings = { get: (_m, key) => settings[key] };
  globalThis.game.actors = { party: { members: party.map((id) => ({ id, type: "character", uuid: `Actor.${id}` })) } };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.user.isGM = isGM;
  globalThis.game.i18n = { format: (key, data) => `${key}|${JSON.stringify(data ?? {})}`, localize: (k) => k };
  notices = { info: vi.fn(), warn: vi.fn() };
  globalThis.ui = { notifications: notices };
}

function victim(id, gx, { dying = 2, outcome = "success", type = "character" } = {}) {
  const c = makeCombatant({ id, gx, gy: 1, disposition: 1, type });
  const cond = { dying: { value: dying } };
  c.actor.getCondition = (slug) => cond[slug] ?? null;
  c.actor.cond = cond;
  c.actor.increaseCondition = vi.fn(async (slug) => { cond[slug] = { value: (cond[slug]?.value ?? 0) + 1 }; });
  c.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } };
  c.actor.setFlag = vi.fn(async () => {});
  c.actor.getFlag = () => undefined;
  c.token.setFlag = vi.fn(async () => {});
  c.token.getFlag = () => undefined;
  return c;
}

function setup({ others, picks = PICKS, actionsRemaining = 3 } = {}) {
  const row = slice["Drain Soul"][0];
  const item = { ...structuredClone(row.item), id: "ds1", slug: null, uuid: "Actor.eater.Item.ds1", update: vi.fn(), toMessage: vi.fn(async () => {}) };
  const eater = makeCombatant({ id: "eater", gx: 2, gy: 1, disposition: -1, action: [item] });
  eater.actor.items = [item];
  eater.actor.getFlag = () => undefined;
  const targets = others ?? [victim("pc", 1)];
  const combat = makeCombat(eater, targets, { picks, actionsRemaining, width: 12 });
  combat.turns = [eater, ...targets];
  combat.nextTurn = vi.fn(async () => {});
  globalThis.game.combats = { get: (id) => (id === combat.id ? combat : undefined), has: (id) => id === combat.id, contents: [combat] };
  return { combat, eater, item, target: targets[0] };
}

const cards = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => m).filter((m) => m?.flags?.[MODULE_ID]?.soulConfirm);
const pendingMap = (combat) => combat.getFlag(MODULE_ID, "pendingReactions") ?? {};
const cardMessage = () => ({ content: cards().at(-1)?.content ?? "", update: vi.fn(async function (d) { this.content = d.content ?? this.content; }) });

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = {
    create: vi.fn(async (data) => ({ id: "m1", ...data })),
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.foundry.utils.escapeHTML = (s) => String(s);
  globalThis.foundry.utils.randomID = () => "conf1";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
  world();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the hold (#1188)", () => {
  it("a needsConfirm candidate posts a GM card and holds: nothing spent, no save, pendingConfirm stored", async () => {
    const { combat, target, item } = setup();
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.find((c) => c.id === CAND)).toMatchObject({ needsConfirm: true });
    const next = await applyAgentDecision(combat, "eater", CAND, "feed", { source: "model", meta: { m: 1 } });
    expect(next).toBeNull(); // the loop stops deciding
    expect(cards()).toHaveLength(1);
    expect(cards()[0].whisper).toEqual(["gm1"]);
    expect(cards()[0].flags[MODULE_ID].soulConfirm).toEqual({ combatId: "combat-1", confirmId: "conf1" });
    expect(cards()[0].content).toContain('data-pf2edc-soul="allow"');
    expect(pendingMap(combat).conf1).toMatchObject({ kind: "soulAbility", abilitySlug: "drain-soul", actorId: "eater", targetId: "pc", candidateId: CAND, status: "pending", round: 1, turn: 0 });
    expect(pendingMap(combat).conf1.expiresAt).toBe(Date.now() + 120_000);
    expect(turnState(combat)).toMatchObject({ pendingConfirm: "conf1", actionsRemaining: 3 });
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });

  it("the card stakes read the real DC and the target's live values", async () => {
    const { combat } = setup({ others: [victim("pc", 1, { dying: 3 })] });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "eater", CAND, null, { source: "model" });
    const html = cards()[0].content;
    expect(html).toContain("Will DC 25");
    expect(html).toContain("dying 3");
  });

  it("uses the configured timeout", async () => {
    world({ timeoutS: 300 });
    const { combat } = setup();
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "eater", CAND, null, { source: "model" });
    expect(pendingMap(combat).conf1.expiresAt).toBe(Date.now() + 300_000);
  });

  it("regression: automatic mode never posts a card and runs the ability as before", async () => {
    world({ mode: "automatic" });
    const { combat, target, item } = setup();
    await applyAgentDecision(combat, "eater", CAND, "feed");
    expect(cards()).toEqual([]);
    expect(pendingMap(combat)).toEqual({});
    expect(target.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 0, pendingConfirm: null });
  });

  it("a monster target needs no card in confirm mode", async () => {
    const monster = victim("orc", 1, { type: "npc" });
    const { combat } = setup({ others: [monster], picks: [{ type: "npcSelf", slug: "drain-soul", targetId: "orc" }] });
    await applyAgentDecision(combat, "eater", "npcSelf:ds1:orc", null);
    expect(cards()).toEqual([]);
    expect(monster.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });

  it("applyAgentDecision does nothing while a card is pending", async () => {
    const { combat, target } = setup();
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "eater", CAND, null, { source: "model" });
    const before = turnState(combat);
    expect(await applyAgentDecision(combat, "eater", "endTurn", null)).toBeNull();
    expect(turnState(combat)).toEqual(before);
    expect(combat.nextTurn).not.toHaveBeenCalled();
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("changed to automatic between listing and execution: proceeds with no card", async () => {
    const { combat, target } = setup();
    await getPendingAgentTurn(combat); // listed under `confirm`
    world({ mode: "automatic" });
    await applyAgentDecision(combat, "eater", CAND, null);
    expect(cards()).toEqual([]);
    expect(target.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });

  it("changed to never between listing and execution: the rebuilt list drops it, nothing runs, nothing is spent", async () => {
    const { combat, target } = setup();
    await getPendingAgentTurn(combat);
    world({ mode: "never" });
    expect(await applyAgentDecision(combat, "eater", CAND, null)).toBeNull();
    expect(cards()).toEqual([]);
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3 });
  });

  it("requestSoulConfirm under never excludes the pair for the turn and returns excluded", async () => {
    const { combat, eater, target } = setup();
    world({ mode: "never" });
    const cand = { id: CAND, slug: "drain-soul", targetId: "pc", family: "dyingDrain", itemId: "ds1" };
    expect(await requestSoulConfirm(combat, eater, cand)).toEqual({ excluded: true });
    expect(cards()).toEqual([]);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3, excludedCandidates: [{ abilitySlug: "drain-soul", targetId: "pc" }] });
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("a card that fails to post excludes the pair, logs a GM-visible error and spends nothing", async () => {
    const { combat, target } = setup();
    await getPendingAgentTurn(combat);
    globalThis.ChatMessage.create = vi.fn(async () => { throw new Error("chat down"); });
    const next = await applyAgentDecision(combat, "eater", CAND, null);
    expect(console.error).toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3, pendingConfirm: null, excludedCandidates: [{ abilitySlug: "drain-soul", targetId: "pc" }] });
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(next.candidates.some((c) => c.id === CAND)).toBe(false);
  });
});

describe("resolution (#1188)", () => {
  async function held(opts) {
    const s = setup(opts);
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "eater", CAND, "feed", { source: "model", meta: { m: 1 } });
    return s;
  }

  it("Allow runs Drain Soul once (no second card), clears the hold and edits the card", async () => {
    const { combat, target, item } = await held();
    const card = cardMessage();
    const resume = vi.fn(async () => {});
    expect(await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: card, resume })).toBe("allowed");
    expect(target.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(cards()).toHaveLength(1);
    expect(pendingMap(combat).conf1.status).toBe("allowed");
    expect(turnState(combat)).toMatchObject({ pendingConfirm: null, actionsRemaining: 0 });
    expect(card.update).toHaveBeenCalledTimes(1);
    expect(card.content).not.toContain("data-pf2edc-soul");
    expect(card.update.mock.calls[0][0][`flags.${MODULE_ID}.soulConfirm.resolved`]).toBe(true);
  });

  it("Allow resumes the AI turn when actions remain", async () => {
    const { combat } = await held();
    const resume = vi.fn(async () => {});
    // Drain Soul costs 3 of 3 actions; give the turn a spare so it stays current.
    await setAgentTurnState(combat, "eater", { ...getAgentTurnState(combat, "eater"), actionsRemaining: 3 });
    const apply = vi.fn(async () => ({ combatId: "combat-1", combatantId: "eater", candidates: [] }));
    await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: cardMessage(), resume, apply });
    expect(apply).toHaveBeenCalledWith(combat, "eater", CAND, "feed", expect.objectContaining({ source: "model", confirmed: true, meta: { m: 1 } }));
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("Decline spends nothing, excludes the pair, re-decides, and does not exclude it on the next turn", async () => {
    const { combat, target } = await held();
    const resume = vi.fn(async () => {});
    expect(await answerSoulConfirm("combat-1", "conf1", "decline", { cardMessage: cardMessage(), resume })).toBe("declined");
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(pendingMap(combat).conf1.status).toBe("declined");
    expect(turnState(combat)).toMatchObject({ pendingConfirm: null, actionsRemaining: 3, excludedCandidates: [{ abilitySlug: "drain-soul", targetId: "pc" }] });
    expect(resume).toHaveBeenCalledWith(combat, expect.objectContaining({ id: "eater" }));
    const again = await getPendingAgentTurn(combat);
    expect(again.candidates.some((c) => c.id === CAND)).toBe(false);
    // The next turn: a new state, the pair is offered again.
    combat.turn = 1;
    expect(getAgentTurnState(combat, "eater").excludedCandidates).toEqual([]);
    combat.turn = 0;
  });

  it("a timeout behaves as a decline (status timedOut)", async () => {
    const { combat, target } = await held();
    const resume = vi.fn(async () => {});
    expect(await resolveSoulConfirmTimeout(combat, "conf1", { resume })).toBe("timedOut");
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(pendingMap(combat).conf1.status).toBe("timedOut");
    expect(turnState(combat)).toMatchObject({ pendingConfirm: null, actionsRemaining: 3, excludedCandidates: [{ abilitySlug: "drain-soul", targetId: "pc" }] });
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("Allow for the rest of this combat sets the flag; a second PC then posts no card; the flag does not leak to another combat", async () => {
    const pc2 = victim("pc2", 3);
    const { combat, eater } = await held({ others: [victim("pc", 1), pc2], picks: [...PICKS, { type: "npcSelf", slug: "drain-soul", targetId: "pc2" }] });
    expect(await answerSoulConfirm("combat-1", "conf1", "always", { cardMessage: cardMessage(), resume: vi.fn(), apply: vi.fn(async () => null) })).toBe("alwaysAllowed");
    expect(combat.getFlag(MODULE_ID, "soulAlwaysAllowed")).toEqual({ "drain-soul": true });
    expect(pendingMap(combat).conf1.status).toBe("alwaysAllowed");
    const second = await requestSoulConfirm(combat, eater, { id: "npcSelf:ds1:pc2", slug: "drain-soul", targetId: "pc2", family: "dyingDrain", itemId: "ds1" });
    expect(second).toEqual({ proceed: true });
    expect(cards()).toHaveLength(1);
    // another combat has no flag
    const other = setup().combat;
    other.id = "combat-2";
    const third = await requestSoulConfirm(other, other.combatant, { id: CAND, slug: "drain-soul", targetId: "pc", family: "dyingDrain", itemId: "ds1" });
    expect(third).toMatchObject({ confirmPending: true });
  });

  it("a click from a non-GM is ignored", async () => {
    const { combat, target } = await held();
    world({ isGM: false });
    expect(await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: cardMessage(), resume: vi.fn() })).toBeNull();
    expect(pendingMap(combat).conf1.status).toBe("pending");
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("a closed or unknown confirmId is ignored with a notice", async () => {
    const { combat } = await held();
    await answerSoulConfirm("combat-1", "conf1", "decline", { cardMessage: cardMessage(), resume: vi.fn() });
    notices.info.mockClear();
    expect(await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: cardMessage(), resume: vi.fn() })).toBeNull();
    expect(await answerSoulConfirm("combat-1", "nope", "allow", { cardMessage: cardMessage(), resume: vi.fn() })).toBeNull();
    expect(await answerSoulConfirm("nope", "conf1", "allow", { cardMessage: cardMessage(), resume: vi.fn() })).toBeNull();
    expect(notices.info).toHaveBeenCalled();
    expect(pendingMap(combat).conf1.status).toBe("declined");
  });

  it("the setting changed to never while the card waited: Allow does not run it", async () => {
    const { combat, target } = await held();
    world({ mode: "never" });
    const card = cardMessage();
    await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: card, resume: vi.fn() });
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ pendingConfirm: null, actionsRemaining: 3 });
    expect(card.content).toContain("SoulConfirmStale");
  });

  it("a PC that stopped dying before the answer aborts unspent and the card says why", async () => {
    const { combat, target, item } = await held();
    delete target.actor.cond.dying;
    const card = cardMessage();
    const resume = vi.fn(async () => {});
    await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: card, resume });
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ pendingConfirm: null, actionsRemaining: 3 });
    expect(card.content).toContain("SoulConfirmStale");
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("an answer after the turn moved on is treated as expired and executes nothing", async () => {
    const { combat, target } = await held();
    combat.turn = 1;
    expect(await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: cardMessage(), resume: vi.fn() })).toBe("expired");
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(pendingMap(combat).conf1.status).toBe("expired");
  });

  it("combat end expires unresolved cards", async () => {
    const { combat } = await held();
    const live = { id: "m1", content: cards()[0].content, flags: { [MODULE_ID]: { soulConfirm: { combatId: "combat-1", confirmId: "conf1" } } }, update: vi.fn(async function (d) { this.content = d.content; }) };
    const done = { id: "m2", content: "x", flags: { [MODULE_ID]: { soulConfirm: { combatId: "combat-1", confirmId: "c0", resolved: true } } }, update: vi.fn() };
    const foreign = { id: "m3", content: "y", flags: { [MODULE_ID]: { soulConfirm: { combatId: "other", confirmId: "c9" } } }, update: vi.fn() };
    globalThis.game.messages = { contents: [live, done, foreign] };
    await expireSoulConfirmsForCombat(combat);
    expect(live.update).toHaveBeenCalledTimes(1);
    expect(live.content).not.toContain("data-pf2edc-soul");
    expect(live.content).toContain("SoulConfirmExpired");
    expect(done.update).not.toHaveBeenCalled();
    expect(foreign.update).not.toHaveBeenCalled();
  });
});

describe("the fallback timer and the pending card (#1148/#1204/#1205 timer, #1188)", () => {
  function timerSetup() {
    const combatant = { id: "atk", name: "Eater", token: { id: "t" } };
    const flags = {};
    const combat = {
      id: "ct", round: 1, turn: 0, combatant, combatants: [combatant],
      getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    };
    globalThis.game.combats = { has: () => true, get: () => combat };
    globalThis.game.i18n = { format: (k) => k, localize: (k) => k };
    globalThis.ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
    return { combat, combatant, flags };
  }
  const hold = (flags, over = {}, status = "pending", expiresAt = Date.now() + 120_000) => {
    flags.agentTurnState = { combatantId: "atk", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, counter: 5, pendingConfirm: "k", excludedCandidates: [], ...over };
    flags.pendingReactions = { k: { kind: "soulAbility", status, expiresAt } };
  };

  it("does not play the heuristic at 45 s while a confirm is pending, and resolves it as timed out at the confirm timeout", async () => {
    allFakeTimers();
    const { combat, combatant, flags } = timerSetup();
    hold(flags);
    const playHeuristic = vi.fn(async () => {});
    const resolveConfirm = vi.fn(async () => "timedOut");
    armAgentTimeout(combat, combatant, { playHeuristic, resolveConfirm });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS + 1000);
    expect(playHeuristic).not.toHaveBeenCalled();
    expect(globalThis.ui.notifications.warn).not.toHaveBeenCalled();
    expect(resolveConfirm).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000); // past 105 s
    expect(playHeuristic).not.toHaveBeenCalled();
    expect(resolveConfirm).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000); // past the 120 s expiry
    expect(resolveConfirm).toHaveBeenCalledTimes(1);
    expect(resolveConfirm).toHaveBeenCalledWith(combat, "k");
    expect(playHeuristic).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(resolveConfirm).toHaveBeenCalledTimes(1);
  });

  it("falls back to the heuristic once the record is closed", async () => {
    allFakeTimers();
    const { combat, combatant, flags } = timerSetup();
    hold(flags, {}, "declined");
    const playHeuristic = vi.fn(async () => {});
    armAgentTimeout(combat, combatant, { playHeuristic, resolveConfirm: vi.fn() });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS + 100);
    expect(playHeuristic).toHaveBeenCalledTimes(1);
  });

  it("normal turns are unchanged: no pending confirm, the fallback fires at 45 s exactly as before", async () => {
    allFakeTimers();
    const { combat, combatant, flags } = timerSetup();
    flags.agentTurnState = { combatantId: "atk", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, counter: 2 };
    const playHeuristic = vi.fn(async () => {});
    const resolveConfirm = vi.fn();
    armAgentTimeout(combat, combatant, { playHeuristic, resolveConfirm });
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS - 1);
    expect(playHeuristic).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(playHeuristic).toHaveBeenCalledTimes(1);
    expect(resolveConfirm).not.toHaveBeenCalled();
  });

  it("a timer armed before the hold's write is superseded silently (the counter moved)", async () => {
    allFakeTimers();
    const { combat, combatant, flags } = timerSetup();
    flags.agentTurnState = { combatantId: "atk", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, counter: 2 };
    const playHeuristic = vi.fn(async () => {});
    const resolveConfirm = vi.fn();
    armAgentTimeout(combat, combatant, { playHeuristic, resolveConfirm });
    hold(flags, { counter: 3 }); // the hold's write
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS + 100);
    expect(playHeuristic).not.toHaveBeenCalled();
    expect(resolveConfirm).not.toHaveBeenCalled();
  });

  it("the hold arms its own watcher: with a real card posted, a pending timer exists and the heuristic never plays", async () => {
    allFakeTimers();
    const { combat } = setup();
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "eater", CAND, null, { source: "model" });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });
});

describe("the decision loop stops while a card is pending (#1188)", () => {
  it("runAgentDecisionLoop does not ask the service for a decision while pendingConfirm is set", async () => {
    globalThis.game.settings = { get: (_m, k) => (k === "agentServiceUrl" ? "http://svc" : k === "agentServiceApiKey" ? "k" : undefined) };
    const { combat, eater } = setup();
    await setAgentTurnState(combat, "eater", { ...getAgentTurnState(combat, "eater"), pendingConfirm: "conf1" });
    const fetchDecision = vi.fn(async () => ({ candidateId: "endTurn" }));
    const getPending = vi.fn(async () => ({ combatId: "combat-1", combatantId: "eater", candidates: [{ id: "endTurn" }], context: {} }));
    const armTimeout = vi.fn();
    await runAgentDecisionLoop(combat, eater, { fetchDecision, getPending, armTimeout, makeSetupTimer: () => null });
    expect(fetchDecision).not.toHaveBeenCalled();
    expect(armTimeout).not.toHaveBeenCalled();
  });

  it("without a pending card the loop decides as before", async () => {
    globalThis.game.settings = { get: (_m, k) => (k === "agentServiceUrl" ? "http://svc" : k === "agentServiceApiKey" ? "k" : undefined) };
    const { combat, eater } = setup();
    const fetchDecision = vi.fn(async () => ({ candidateId: "endTurn", rationale: "r" }));
    const getPending = vi.fn(async () => ({ combatId: "combat-1", combatantId: "eater", candidates: [{ id: "endTurn" }], context: {} }));
    const applyDecision = vi.fn(async () => null);
    await runAgentDecisionLoop(combat, eater, { fetchDecision, getPending, applyDecision, armTimeout: vi.fn(), makeSetupTimer: () => null });
    expect(fetchDecision).toHaveBeenCalledTimes(1);
    expect(applyDecision).toHaveBeenCalledTimes(1);
  });
});

describe("excludedCandidates and pendingConfirm turn state (#1188)", () => {
  it("point 1: initAgentTurnState defaults", () => {
    expect(initAgentTurnState()).toMatchObject({ excludedCandidates: [], pendingConfirm: null });
    expect(initAgentTurnState().excludedCandidates).not.toBe(initAgentTurnState().excludedCandidates);
  });
  it("point 2: getAgentTurnState reads stored values and defaults for state stored before this change", () => {
    const { combat } = setup();
    expect(getAgentTurnState(combat, "eater")).toMatchObject({ excludedCandidates: [], pendingConfirm: null });
    combat.getFlag(MODULE_ID, "agentTurnState").excludedCandidates = [{ abilitySlug: "a", targetId: "t" }];
    combat.getFlag(MODULE_ID, "agentTurnState").pendingConfirm = "k9";
    expect(getAgentTurnState(combat, "eater")).toMatchObject({ excludedCandidates: [{ abilitySlug: "a", targetId: "t" }], pendingConfirm: "k9" });
    expect(getAgentTurnState(combat, "someone-else")).toMatchObject({ excludedCandidates: [], pendingConfirm: null });
  });
  it("point 3: setAgentTurnState persists both and defaults them when absent", async () => {
    const { combat } = setup();
    await setAgentTurnState(combat, "eater", { actionsRemaining: 2, mapIncrement: 0 });
    expect(turnState(combat)).toMatchObject({ excludedCandidates: [], pendingConfirm: null });
    await setAgentTurnState(combat, "eater", { actionsRemaining: 2, mapIncrement: 0, excludedCandidates: [{ abilitySlug: "a", targetId: "t" }], pendingConfirm: "k1" });
    expect(turnState(combat)).toMatchObject({ excludedCandidates: [{ abilitySlug: "a", targetId: "t" }], pendingConfirm: "k1", counter: 3 });
  });
  it("the fields do not disturb the others (a full round trip)", async () => {
    const { combat } = setup();
    const full = { ...initAgentTurnState(), actionsRemaining: 1, mapIncrement: 2, flourishUsed: true, commanded: ["x"], excludedCandidates: [{ abilitySlug: "a", targetId: "t" }], pendingConfirm: "k" };
    await setAgentTurnState(combat, "eater", full);
    expect(getAgentTurnState(combat, "eater")).toMatchObject({ actionsRemaining: 1, mapIncrement: 2, flourishUsed: true, commanded: ["x"], excludedCandidates: full.excludedCandidates, pendingConfirm: "k" });
  });
});

describe("isExcluded and the candidate join point (#1188)", () => {
  const ex = [{ abilitySlug: "drain-soul", targetId: "pc" }];
  it("matches on ability slug and target", () => {
    expect(isExcluded({ slug: "drain-soul", targetId: "pc" }, ex)).toBe(true);
    expect(isExcluded({ slug: "drain-soul", targetId: "pc2" }, ex)).toBe(false);
    expect(isExcluded({ slug: "trap-soul", targetId: "pc" }, ex)).toBe(false);
    expect(isExcluded({ slug: "drain-soul", targetId: "pc" }, [])).toBe(false);
    expect(isExcluded({ slug: "drain-soul", targetId: "pc" }, undefined)).toBe(false);
    expect(isExcluded({ type: "endTurn" }, ex)).toBe(false);
  });
  it("buildCandidateList drops an excluded npcSelf candidate and keeps the rest", () => {
    const vocab = [
      { family: "dyingDrain", itemId: "i", slug: "drain-soul", name: "Drain Soul", cost: 1, targetId: "pc", traits: [], summary: "s" },
      { family: "dyingDrain", itemId: "i", slug: "drain-soul", name: "Drain Soul", cost: 1, targetId: "pc2", traits: [], summary: "s" },
    ];
    const picks = [{ type: "npcSelf", slug: "drain-soul", targetId: "pc" }, { type: "npcSelf", slug: "drain-soul", targetId: "pc2" }];
    const base = { opponents: [], readyActions: [], npcSelfVocabulary: vocab, maneuverPicks: picks };
    const ids = (turnState) => buildCandidateList({ ...base, turnState }).map((c) => c.id);
    expect(ids({ ...initAgentTurnState() })).toEqual(expect.arrayContaining(["npcSelf:i:pc", "npcSelf:i:pc2"]));
    const filtered = ids({ ...initAgentTurnState(), excludedCandidates: ex });
    expect(filtered).not.toContain("npcSelf:i:pc");
    expect(filtered).toContain("npcSelf:i:pc2");
  });
});

describe("AI history records the confirmation (#1188)", () => {
  const log = (combat) => combat.getFlag(MODULE_ID, "agentLog") ?? [];
  async function held() {
    const s = setup();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "eater", CAND, "feed", { source: "model", meta: { m: 1 } });
    return s;
  }
  it("Allow: the executed action's record carries confirmation {requested, answer, answeredBy, ms}", async () => {
    const { combat } = await held();
    vi.setSystemTime(1_000_000 + 4_000);
    await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: cardMessage(), resume: vi.fn() });
    const record = log(combat).at(-1);
    expect(record).toMatchObject({ type: "npcSelf", summary: "Drain Soul", confirmation: { requested: true, answer: "allowed", ms: 4000 } });
    expect(record.visibility).toBe("all");
  });
  it("Allow for the combat records alwaysAllowed", async () => {
    const { combat } = await held();
    await answerSoulConfirm("combat-1", "conf1", "always", { cardMessage: cardMessage(), resume: vi.fn() });
    expect(log(combat).at(-1).confirmation.answer).toBe("alwaysAllowed");
  });
  it("Decline leaves a GM-only record naming the excluded (ability, target); nothing public", async () => {
    const { combat } = await held();
    vi.setSystemTime(1_000_000 + 9_000);
    await answerSoulConfirm("combat-1", "conf1", "decline", { cardMessage: cardMessage(), resume: vi.fn() });
    const record = log(combat).at(-1);
    expect(record).toMatchObject({
      visibility: "gm", type: "npcSelf",
      confirmation: { requested: true, answer: "declined", ms: 9000, excluded: { abilitySlug: "drain-soul", targetId: "pc", abilityName: "Drain Soul", targetName: "pc" } },
    });
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
  it("a timeout records timedOut", async () => {
    const { combat } = await held();
    await resolveSoulConfirmTimeout(combat, "conf1", { resume: vi.fn() });
    expect(log(combat).at(-1)).toMatchObject({ visibility: "gm", confirmation: { answer: "timedOut" } });
  });
  it("automatic mode records no confirmation field", async () => {
    world({ mode: "automatic" });
    const { combat } = setup();
    await applyAgentDecision(combat, "eater", CAND, "feed");
    expect(log(combat).at(-1)).not.toHaveProperty("confirmation");
  });
});
