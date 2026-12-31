import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  rollForActor, physicalRollUserFor, setPhysicalDiceState, resetPhysicalDiceForTests, pendingPhysicalRolls,
  overridePendingRoll, handlePhysicalDiceMessage, physicalDiceStateFor, validReplyJson, registerPhysicalDiceSocket,
} from "../scripts/roll-for-actor.mjs";

// #2863 Task 1: the helper with injected deps. Users and actors carry the LIVE shapes (game.users documents with
// `active`/`isGM`/`id`/`name`; `actor.ownership` = { [userId]: level }, 3 = owner), and rolls are pf2e CheckRoll-like
// objects whose JSON carries `class`, `evaluated`, `total` and dice terms with `results`.
const PLAYER = { id: "u-fighter", name: "Fighter", active: true, isGM: false };
const OTHER = { id: "u-wizard", name: "Wizard", active: true, isGM: false };
const GM = { id: "u-gm", name: "Gamemaster", active: true, isGM: true };
const AGENT = { id: "u-agent", name: "Agent", active: true, isGM: true };
const pc = (ownership = { [PLAYER.id]: 3, [GM.id]: 3 }) => ({ name: "Seraph", ownership });
const sentJson = { class: "CheckRoll", formula: "1d20 + 7", evaluated: false, terms: [{ faces: 20 }] };
const replyJson = (over = {}) => ({ class: "CheckRoll", formula: "1d20 + 7", evaluated: true, total: 21, terms: [{ faces: 20, results: [{ result: 14, active: true }] }], options: { type: "check" }, ...over });
const makeRoll = () => ({ toJSON: () => sentJson, evaluate: vi.fn(async function () { this.total = 12; return this; }), options: { type: "check" } });

let sent, timers, deps, chat;
beforeEach(() => {
  resetPhysicalDiceForTests();
  sent = []; chat = []; timers = [];
  deps = {
    users: () => [GM, AGENT, PLAYER, OTHER],
    stateFor: (id) => id === PLAYER.id,
    agentUserId: () => AGENT.id,
    emit: vi.fn((m) => sent.push(m)),
    timeoutSeconds: () => 60,
    setTimeout: vi.fn((fn, ms) => { timers.push({ fn, ms }); return timers.length; }),
    clearTimeout: vi.fn(),
    randomId: () => "r1",
    now: () => 1_000_000,
    evaluateDigital: vi.fn(async (r) => r.evaluate()),
    rebuild: vi.fn((json) => ({ ...json, options: { ...json.options } })),
    postChat: vi.fn((c) => chat.push(c)),
    noAnswerLine: (u, a) => `${u.name} did not answer; ${a.name}'s roll was made digitally`,
  };
});
const reply = (msg = {}) => handlePhysicalDiceMessage({ type: "physicalDice-response", id: "r1", userId: PLAYER.id, roll: replyJson(), ...msg });

describe("who rolls by hand", () => {
  it("an owner who is online, not GM, not the AI user and opted in", () => expect(physicalRollUserFor(pc(), deps)).toBe(PLAYER));
  it.each([
    ["an AI actor (only GM/agent owners)", pc({ [AGENT.id]: 3, [GM.id]: 3 })],
    ["an owner who has not opted in", pc({ [OTHER.id]: 3 })],
    ["an observer, not an owner", pc({ [PLAYER.id]: 2 })],
    ["an actor with no ownership data", { name: "x" }],
    ["no actor", null],
  ])("nobody for %s", (_n, actor) => expect(physicalRollUserFor(actor, deps)).toBeNull());
  it("nobody when the opted-in owner is offline", () => {
    deps.users = () => [GM, { ...PLAYER, active: false }];
    expect(physicalRollUserFor(pc(), deps)).toBeNull();
  });
  it("never the AI user even when it is flagged opted in and owns the actor", () => {
    deps.stateFor = () => true;
    expect(physicalRollUserFor(pc({ [AGENT.id]: 3 }), deps)).toBeNull();
  });
});

describe("digital paths send nothing over the socket", () => {
  it.each([["an AI actor", pc({ [AGENT.id]: 3 })], ["an opted-out owner", pc({ [OTHER.id]: 3 })], ["no player owner", { name: "Goblin" }]])("%s", async (_n, actor) => {
    const roll = makeRoll();
    expect(await rollForActor(actor, roll, {}, deps)).toBe(roll);
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
    expect(deps.emit).not.toHaveBeenCalled();
    expect(deps.setTimeout).not.toHaveBeenCalled();
  });
  it("a failing eligibility read rolls digitally", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    deps.users = () => { throw new Error("boom"); };
    const roll = makeRoll();
    expect(await rollForActor(pc(), roll, {}, deps)).toBe(roll);
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
  });
});

describe("a physical roll", () => {
  it("sends the unevaluated roll to the owner and returns the rebuilt roll marked as hand-rolled", async () => {
    const roll = makeRoll();
    const p = rollForActor(pc(), roll, { flavor: "Reflex save" }, deps);
    expect(sent).toEqual([{ type: "physicalDice-request", id: "r1", userId: PLAYER.id, roll: sentJson, flavor: "Reflex save", deadline: 1_060_000 }]); // #4376: the request carries the wait's deadline
    expect(roll.evaluate).not.toHaveBeenCalled();
    expect(pendingPhysicalRolls()).toEqual([{ id: "r1", userId: PLAYER.id, userName: "Fighter", actorName: "Seraph" }]);
    reply();
    const out = await p;
    expect(out).toMatchObject({ class: "CheckRoll", total: 21, options: { type: "check", handRolled: true, flavor: "Reflex save" } });
    expect(out.terms[0].results[0].result).toBe(14);
    expect(roll.evaluate).not.toHaveBeenCalled();
    expect(pendingPhysicalRolls()).toEqual([]);
    expect(deps.clearTimeout).toHaveBeenCalledTimes(1);
  });
  it("#4376: the request's deadline is now plus the wait, from the same seconds as the timer", async () => {
    const p = rollForActor(pc(), makeRoll(), { timeoutSeconds: 25 }, deps);
    expect(sent[0].deadline).toBe(1_025_000);
    expect(timers[0].ms).toBe(25_000);
    reply();
    await p;
  });
  it("uses the world timeout setting (minimum 10 seconds) unless the caller overrides it", async () => {
    deps.timeoutSeconds = () => 3;
    const p = rollForActor(pc(), makeRoll(), {}, deps);
    expect(timers[0].ms).toBe(10_000);
    reply();
    await p;
    deps.timeoutSeconds = () => 60;
    const q = rollForActor(pc(), makeRoll(), { timeoutSeconds: 25 }, deps);
    expect(timers[1].ms).toBe(25_000);
    reply();
    await q;
  });
  it("falls back to digital exactly once on timeout, with the chat line, and ignores a late reply", async () => {
    const roll = makeRoll();
    const p = rollForActor(pc(), roll, {}, deps);
    timers[0].fn();
    expect(await p).toBe(roll);
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
    expect(chat).toEqual(["Fighter did not answer; Seraph's roll was made digitally"]);
    reply();
    timers[0].fn();
    await Promise.resolve();
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
    expect(chat).toHaveLength(1);
  });
  it("a closed dialog (a reply with no roll) falls back once with the chat line", async () => {
    const roll = makeRoll();
    const p = rollForActor(pc(), roll, {}, deps);
    reply({ roll: null });
    expect(await p).toBe(roll);
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
    expect(chat).toHaveLength(1);
  });
  it.each([
    ["not evaluated", { evaluated: false }],
    ["no total", { total: undefined }],
    ["another class", { class: "DamageRoll" }],
    ["a die result out of range", { terms: [{ faces: 20, results: [{ result: 21 }] }] }],
    ["a die with no results", { terms: [{ faces: 20, results: [] }] }],
    ["terms missing", { terms: undefined }],
  ])("a malformed reply (%s) is no answer", async (_n, bad) => {
    const roll = makeRoll();
    const p = rollForActor(pc(), roll, {}, deps);
    reply({ roll: replyJson(bad) });
    expect(await p).toBe(roll);
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
    expect(deps.rebuild).not.toHaveBeenCalled();
    expect(chat).toHaveLength(1);
  });
  it("a rebuild that throws is no answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    deps.rebuild = vi.fn(() => { throw new Error("bad class"); });
    const roll = makeRoll();
    const p = rollForActor(pc(), roll, {}, deps);
    reply();
    expect(await p).toBe(roll);
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
  });
  it("ignores a reply for another id or from another user", async () => {
    const roll = makeRoll();
    const p = rollForActor(pc(), roll, {}, deps);
    reply({ id: "other" });
    reply({ userId: OTHER.id });
    expect(pendingPhysicalRolls()).toHaveLength(1);
    reply();
    expect((await p).total).toBe(21);
  });
  it("the GM override rolls digitally once, cancels the prompt and clears the pending line", async () => {
    const roll = makeRoll();
    const p = rollForActor(pc(), roll, {}, deps);
    expect(overridePendingRoll("r1")).toBe(true);
    expect(await p).toBe(roll);
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
    expect(sent.at(-1)).toEqual({ type: "physicalDice-cancel", id: "r1", userId: PLAYER.id });
    expect(chat).toEqual([]);
    expect(overridePendingRoll("r1")).toBe(false);
    reply();
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
  });
  it("a socket error on send rolls digitally and never blocks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    deps.emit = vi.fn(() => { throw new Error("socket down"); });
    const roll = makeRoll();
    expect(await rollForActor(pc(), roll, {}, deps)).toBe(roll);
    expect(roll.evaluate).toHaveBeenCalledTimes(1);
    expect(pendingPhysicalRolls()).toEqual([]);
  });
});

describe("the opt-in table and the socket", () => {
  it("physicalDice-state records and clears who is opted in", () => {
    handlePhysicalDiceMessage({ type: "physicalDice-state", userId: PLAYER.id, on: true });
    expect(physicalDiceStateFor(PLAYER.id)).toBe(true);
    handlePhysicalDiceMessage({ type: "physicalDice-state", userId: PLAYER.id, on: false });
    expect(physicalDiceStateFor(PLAYER.id)).toBe(false);
  });
  it("ignores unrelated and malformed messages", () => {
    expect(() => handlePhysicalDiceMessage(null)).not.toThrow();
    expect(() => handlePhysicalDiceMessage({ type: "choice-response", id: "r1" })).not.toThrow();
    expect(physicalDiceStateFor("r1")).toBe(false);
  });
  it("only the GM's client acts on messages", () => {
    const handlers = [];
    registerPhysicalDiceSocket({ onMessage: (h) => handlers.push(h), isGm: () => false });
    registerPhysicalDiceSocket({ onMessage: (h) => handlers.push(h), isGm: () => true });
    handlers[0]({ type: "physicalDice-state", userId: "a", on: true });
    handlers[1]({ type: "physicalDice-state", userId: "b", on: true });
    expect(physicalDiceStateFor("a")).toBe(false);
    expect(physicalDiceStateFor("b")).toBe(true);
  });
  it("validReplyJson accepts a well-formed reply", () => expect(validReplyJson(replyJson(), sentJson)).toBe(true));
});
