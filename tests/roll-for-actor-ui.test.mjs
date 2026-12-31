// @vitest-environment jsdom
// #2863 Task 2: the player-side request handler, the opt-in announcement and the GM's tracker line with its override.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  handlePlayerRequest, showRelayBanner, announcePhysicalDiceState, registerPhysicalDiceSocket, setPendingListener, rollForActor,
  pendingPhysicalRolls, resetPhysicalDiceForTests, physicalDiceStateFor,
} from "../scripts/roll-for-actor.mjs";
import { renderPhysicalDiceLine, registerPhysicalDiceTracker } from "../scripts/ui/physical-dice-tracker.mjs";

const PLAYER = { id: "u-fighter", name: "Fighter", active: true, isGM: false };
const sentJson = { class: "CheckRoll", formula: "1d20 + 7", evaluated: false, terms: [{ faces: 20 }] };
const doneJson = { class: "CheckRoll", formula: "1d20 + 7", evaluated: true, total: 21, terms: [{ faces: 20, results: [{ result: 14, active: true }] }], options: {} };

/** A player-client roll: Roll.fromData(json) evaluated with the player's own configuration (a manual method prompts there). */
const playerDeps = (over = {}) => {
  const emitted = [];
  const evaluate = vi.fn(async function () { return this; });
  return {
    emitted, evaluate,
    userId: () => PLAYER.id,
    rebuild: vi.fn((json) => ({ evaluate, toJSON: () => doneJson, json })),
    emit: (m) => emitted.push(m),
    ...over,
  };
};

beforeEach(() => resetPhysicalDiceForTests());

describe("the player-side request handler", () => {
  const request = (over = {}) => ({ type: "physicalDice-request", id: "r1", userId: PLAYER.id, roll: sentJson, flavor: "Reflex", ...over });

  it("does nothing on a client that is not the target user", async () => {
    const d = playerDeps({ userId: () => "u-other" });
    await handlePlayerRequest(request(), d);
    expect(d.rebuild).not.toHaveBeenCalled();
    expect(d.emitted).toEqual([]);
  });
  it("on the target: rebuilds, evaluates with its own configuration, and replies once with the evaluated JSON", async () => {
    const d = playerDeps();
    await handlePlayerRequest(request(), d);
    expect(d.rebuild).toHaveBeenCalledWith(sentJson);
    expect(d.evaluate).toHaveBeenCalledOnce();
    expect(d.emitted).toEqual([{ type: "physicalDice-response", id: "r1", userId: PLAYER.id, roll: doneJson }]);
  });
  it("a closed dialog or a throwing evaluate replies with no roll (the GM falls back), once", async () => {
    const d = playerDeps({ rebuild: vi.fn(() => ({ evaluate: async () => { throw new Error("closed"); }, toJSON: () => doneJson })) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await handlePlayerRequest(request(), d);
    expect(d.emitted).toEqual([{ type: "physicalDice-response", id: "r1", userId: PLAYER.id, roll: null }]);
  });
  it("a cancel from the GM before the player answers suppresses the reply", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const d = playerDeps({ rebuild: vi.fn(() => ({ evaluate: async () => { await gate; }, toJSON: () => doneJson })) });
    const pending = handlePlayerRequest(request(), d);
    await handlePlayerRequest({ type: "physicalDice-cancel", id: "r1", userId: PLAYER.id }, d);
    release();
    await pending;
    expect(d.emitted).toEqual([]);
  });
  // #4376: the countdown banner for the entry dialog.
  it("a request with a deadline shows the banner while the player rolls and removes it after, even when the roll throws", async () => {
    const calls = [];
    let release;
    const gate = new Promise((r) => { release = r; });
    const hide = vi.fn(() => calls.push("hide"));
    const d = playerDeps({ showBanner: vi.fn((o) => { calls.push(`show:${o.deadline}`); return hide; }), rebuild: vi.fn(() => ({ evaluate: async () => { calls.push("evaluate"); await gate; }, toJSON: () => doneJson })) });
    const p = handlePlayerRequest(request({ deadline: 1_060_000 }), d);
    await Promise.resolve();
    expect(calls).toEqual(["show:1060000", "evaluate"]);
    release();
    await p;
    expect(calls).toEqual(["show:1060000", "evaluate", "hide"]);
    expect(d.emitted).toHaveLength(1);
    const d2 = playerDeps({ showBanner: vi.fn(() => hide), rebuild: vi.fn(() => ({ evaluate: async () => { throw new Error("closed"); }, toJSON: () => doneJson })) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    hide.mockClear();
    await handlePlayerRequest(request({ deadline: 1_060_000 }), d2);
    expect(hide).toHaveBeenCalledTimes(1);
  });
  it("no deadline (an older GM client) shows no banner; a throwing banner never blocks the roll", async () => {
    const d = playerDeps({ showBanner: vi.fn() });
    await handlePlayerRequest(request(), d);
    expect(d.showBanner).not.toHaveBeenCalled();
    expect(d.emitted).toHaveLength(1);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = playerDeps({ showBanner: vi.fn(() => { throw new Error("no dom"); }) });
    await handlePlayerRequest(request({ deadline: 5 }), bad);
    expect(bad.emitted).toEqual([{ type: "physicalDice-response", id: "r1", userId: PLAYER.id, roll: doneJson }]);
    expect(showRelayBanner({ deadline: 5 }, {})()).toBeUndefined();
  });
  it("ignores unrelated message types", async () => {
    const d = playerDeps();
    await handlePlayerRequest({ type: "somethingElse", userId: PLAYER.id }, d);
    expect(d.emitted).toEqual([]);
  });
});

describe("the opt-in announcement", () => {
  it("tells the GM this player's setting, on and off", () => {
    const emitted = [];
    const deps = { userId: () => PLAYER.id, settingOn: () => true, emit: (m) => emitted.push(m) };
    announcePhysicalDiceState(deps);
    announcePhysicalDiceState({ ...deps, settingOn: () => false });
    expect(emitted).toEqual([
      { type: "physicalDice-state", userId: PLAYER.id, on: true },
      { type: "physicalDice-state", userId: PLAYER.id, on: false },
    ]);
  });
});

describe("the socket registration routes by client role", () => {
  function setup(isGm) {
    const handlers = [];
    const emitted = [];
    const player = playerDeps();
    registerPhysicalDiceSocket({ onMessage: (h) => handlers.push(h), isGm: () => isGm, ...player, emit: (m) => emitted.push(m), settingOn: () => true });
    return { handler: handlers[0], emitted, player };
  }
  it("a player client announces itself at registration and answers a state request; it runs requests for itself", async () => {
    const { handler, emitted } = setup(false);
    expect(emitted).toEqual([{ type: "physicalDice-state", userId: PLAYER.id, on: true }]);
    await handler({ type: "physicalDice-state-request" });
    expect(emitted).toHaveLength(2);
    await handler({ type: "physicalDice-request", id: "r9", userId: PLAYER.id, roll: sentJson });
    expect(emitted.at(-1)).toMatchObject({ type: "physicalDice-response", id: "r9" });
  });
  it("the GM client asks the players for their state, records announcements, and never runs a request", async () => {
    const { handler, emitted } = setup(true);
    expect(emitted).toEqual([{ type: "physicalDice-state-request" }]);
    handler({ type: "physicalDice-state", userId: PLAYER.id, on: true });
    expect(physicalDiceStateFor(PLAYER.id)).toBe(true);
    await handler({ type: "physicalDice-request", id: "r9", userId: PLAYER.id, roll: sentJson });
    expect(emitted).toHaveLength(1);
  });
});

describe("the tracker line and the override", () => {
  const OWNER = { id: "u-fighter", name: "Fighter", active: true, isGM: false };
  const actor = { name: "Seraph", ownership: { [OWNER.id]: 3 } };
  const deps = (over = {}) => ({
    users: () => [OWNER], stateFor: () => true, agentUserId: () => null, emit: vi.fn(), timeoutSeconds: () => 60,
    setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(), randomId: () => "r1", evaluateDigital: vi.fn(async (r) => r), rebuild: vi.fn(),
    postChat: vi.fn(), noAnswerLine: () => "x", ...over,
  });
  const roll = () => ({ toJSON: () => sentJson, options: {} });
  const root = () => {
    document.body.innerHTML = '<section id="combat"><ol class="combat-tracker"></ol></section>';
    return document.getElementById("combat");
  };
  const text = { format: (key, data) => `${key}:${data.user}:${data.actor}`, localize: (k) => k };

  it("renders nothing with no pending roll, and nothing for a non-GM", () => {
    const r = root();
    renderPhysicalDiceLine(r, { isGm: true, ...text });
    expect(r.querySelector(".pf2edc-physical-dice")).toBeNull();
    void rollForActor(actor, roll(), {}, deps());
    expect(pendingPhysicalRolls()).toHaveLength(1);
    renderPhysicalDiceLine(r, { isGm: false, ...text });
    expect(r.querySelector(".pf2edc-physical-dice")).toBeNull();
  });
  it("renders a waiting line and an Override button for a pending roll; the click resolves it digitally and the line goes away", async () => {
    const r = root();
    const d = deps();
    const rolled = rollForActor(actor, roll(), {}, d);
    renderPhysicalDiceLine(r, { isGm: true, ...text });
    const line = r.querySelector(".pf2edc-physical-dice");
    expect(line.textContent).toContain("PF2EDC.PhysicalDice.Waiting:Fighter:Seraph");
    const button = line.querySelector("button[data-physical-dice-override]");
    expect(button.dataset.physicalDiceOverride).toBe("r1");
    button.click();
    await rolled;
    expect(d.evaluateDigital).toHaveBeenCalledOnce();
    expect(pendingPhysicalRolls()).toEqual([]);
    renderPhysicalDiceLine(r, { isGm: true, ...text });
    expect(r.querySelector(".pf2edc-physical-dice")).toBeNull();
  });
  it("a re-render replaces the line rather than stacking a second", () => {
    const r = root();
    void rollForActor(actor, roll(), {}, deps());
    renderPhysicalDiceLine(r, { isGm: true, ...text });
    renderPhysicalDiceLine(r, { isGm: true, ...text });
    expect(r.querySelectorAll(".pf2edc-physical-dice")).toHaveLength(1);
  });
  it("registers on renderCombatTracker and re-renders the tracker when the pending list changes", () => {
    const hooks = { on: vi.fn() };
    const rerender = vi.fn();
    registerPhysicalDiceTracker({ hooks, isGm: () => true, rerender, ...text });
    expect(hooks.on).toHaveBeenCalledWith("renderCombatTracker", expect.any(Function));
    void rollForActor(actor, roll(), {}, deps());
    expect(rerender).toHaveBeenCalled();
  });
});
