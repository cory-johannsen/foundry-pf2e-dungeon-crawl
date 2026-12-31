import { describe, it, expect, vi, beforeEach } from "vitest";
import { withModuleRoll, isModuleRolling } from "../scripts/module-roll-marker.mjs";
import { resetPhysicalDiceForTests, overridePendingRoll, pendingPhysicalRolls, handlePlayerRequest } from "../scripts/roll-for-actor.mjs";
import {
  rollStatisticForActor, markCardHandRolled, wasRolledByHand, outcomeOfRoll, relayWaitMs, serialiseStatisticArgs, relayedRollFromReply, handleStatisticReply, handleStatisticRequest, registerStatisticRollSocket, statisticFor,
} from "../scripts/roll-statistic-for-actor.mjs";

// #2863 Task 5: the whole-system-roll relay with injected deps. Live shapes (checked by the ops-verifier, noted on the ticket): `actor.uuid` is a
// string ("Actor.<id>"), `modifier.toObject()` a plain object, `degreeOfSuccess` a number 0-3, `actor.ownership` { [userId]: 3 }.
const PLAYER = { id: "u-fighter", name: "Fighter", active: true, isGM: false };
const GM = { id: "u-gm", name: "Gamemaster", active: true, isGM: true };
const AGENT = { id: "u-agent", name: "Agent", active: true, isGM: true };
const digitalRoll = { total: 9, degreeOfSuccess: 1, dice: [], local: true };
const mkActor = (over = {}) => ({
  name: "Seraph",
  uuid: "Actor.seraph",
  ownership: { [PLAYER.id]: 3, [GM.id]: 3 },
  saves: { reflex: { roll: vi.fn(async () => digitalRoll) } },
  skills: { athletics: { roll: vi.fn(async () => digitalRoll) } },
  perception: { roll: vi.fn(async () => digitalRoll) },
  ...over,
});
const aiActor = () => mkActor({ uuid: "Actor.goblin", ownership: { [AGENT.id]: 3, [GM.id]: 3 } });
const modifier = { toObject: () => ({ slug: "map", label: "Map", modifier: -5, type: "untyped" }) };
const reply = (over = {}) => ({ total: 21, degreeOfSuccess: 2, natural: 14, messageId: "m1", ...over });

let sent, timers, deps, chat;
beforeEach(() => {
  resetPhysicalDiceForTests();
  sent = []; chat = []; timers = [];
  deps = {
    users: () => [GM, AGENT, PLAYER],
    stateFor: (id) => id === PLAYER.id,
    agentUserId: () => AGENT.id,
    emit: vi.fn((m) => sent.push(m)),
    timeoutSeconds: () => 60,
    setTimeout: vi.fn((fn, ms) => { timers.push({ fn, ms }); return timers.length; }),
    clearTimeout: vi.fn(),
    randomId: () => "s1",
    now: () => 1_000_000,
    postChat: vi.fn((c) => chat.push(c)),
    noAnswerLine: (u, a) => `${u.name} did not answer; ${a.name}'s roll was made digitally`,
  };
});
const answer = (result, over = {}) => handleStatisticReply({ type: "statisticRollResponse", id: "s1", userId: PLAYER.id, result, ...over });
const args = { dc: { value: 20 }, createMessage: true, skipDialog: true };

describe("the request carries only UUIDs and plain data", () => {
  it("a save of a player-owned actor sends one statisticRollRequest and waits", async () => {
    const actor = mkActor();
    const p = rollStatisticForActor(actor, "save:reflex", { ...args, extraRollOptions: ["area-effect"], modifiers: [modifier], origin: { uuid: "Actor.hazard" }, item: { uuid: "Actor.hazard.Item.x" }, token: { document: { uuid: "Scene.s.Token.t" } } }, deps);
    expect(sent).toEqual([{
      type: "statisticRollRequest", id: "s1", userId: PLAYER.id, actorUuid: "Actor.seraph", statistic: "save:reflex", moduleRolled: false,
      dc: 20, skipDialog: true, extraRollOptions: ["area-effect"], modifiers: [{ slug: "map", label: "Map", modifier: -5, type: "untyped" }],
      originUuid: "Actor.hazard", itemUuid: "Actor.hazard.Item.x", tokenUuid: "Scene.s.Token.t", deadline: 1_060_000, // #4376
    }]);
    expect(() => JSON.stringify(sent[0])).not.toThrow();
    expect(JSON.parse(JSON.stringify(sent[0]))).toEqual(sent[0]);
    expect(actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(pendingPhysicalRolls()).toEqual([{ id: "s1", userId: PLAYER.id, userName: "Fighter", actorName: "Seraph" }]);
    answer(reply());
    await p;
  });
  it("a numeric dc stays a number", () => expect(serialiseStatisticArgs({ dc: { value: 15 }, createMessage: true }).dc).toBe(15));
});

describe("the module-roll marker travels with the request (#2543)", () => {
  it("a request made inside withModuleRoll says so, one made outside does not", async () => {
    const inside = withModuleRoll(() => { const p = rollStatisticForActor(mkActor(), "save:reflex", args, deps); return Promise.resolve(p); });
    await Promise.resolve();
    expect(sent.at(-1).moduleRolled).toBe(true);
    answer(reply());
    await inside;
  });
  it("the player's client rolls inside withModuleRoll only for such a request", async () => {
    const seen = [];
    const stat = { roll: vi.fn(async () => { seen.push(isModuleRolling()); return { total: 5, degreeOfSuccess: 1, dice: [] }; }) };
    const pd = { userId: () => PLAYER.id, emit: vi.fn(), fromUuid: async () => ({ id: "a", saves: { reflex: stat } }), buildModifier: (o) => o, cardIdFor: () => null };
    const base = { type: "statisticRollRequest", id: "s9", userId: PLAYER.id, actorUuid: "Actor.seraph", statistic: "save:reflex", dc: 20 };
    await handleStatisticRequest({ ...base, moduleRolled: true }, pd);
    await handleStatisticRequest({ ...base, moduleRolled: false }, pd);
    expect(seen).toEqual([true, false]);
    expect(isModuleRolling()).toBe(false);
  });
});

describe("the relayed roll is readable like a roll", () => {
  it("a reply resolves to total, degreeOfSuccess, natural, messageId and a d20 the natural-roll readers find", async () => {
    const actor = mkActor();
    const p = rollStatisticForActor(actor, "skill:athletics", args, deps);
    answer(reply());
    const roll = await p;
    expect(roll).toMatchObject({ total: 21, degreeOfSuccess: 2, natural: 14, messageId: "m1", handRolled: true, relayed: true });
    expect(roll.options).toEqual({ degreeOfSuccess: 2, handRolled: true });
    expect(roll.dice[0]).toEqual({ faces: 20, total: 14, results: [{ result: 14, active: true }] });
    expect(actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(pendingPhysicalRolls()).toEqual([]);
  });
  it("a reply read by id: another request's reply is ignored", async () => {
    const p = rollStatisticForActor(mkActor(), "perception", args, deps);
    answer(reply({ total: 99 }), { id: "other" });
    expect(pendingPhysicalRolls()).toHaveLength(1);
    answer(reply());
    expect((await p).total).toBe(21);
  });
  it("a reply from another user is ignored", async () => {
    const p = rollStatisticForActor(mkActor(), "perception", args, deps);
    answer(reply(), { userId: "u-someone-else" });
    expect(pendingPhysicalRolls()).toHaveLength(1);
    answer(reply());
    await p;
  });
  it.each([
    ["a missing total", { total: undefined }],
    ["a degree outside 0-3", { degreeOfSuccess: 4 }],
    ["a non-number degree", { degreeOfSuccess: "success" }],
  ])("%s is not a reply", (_n, over) => expect(relayedRollFromReply(reply(over))).toBeNull());
  it("a natural outside 1-20 or a missing card id is dropped to null, the rest kept", () => {
    expect(relayedRollFromReply(reply({ natural: 25, messageId: "" }))).toMatchObject({ natural: null, messageId: null, dice: [], total: 21 });
  });
});

describe("everything else is one digital statistic.roll with the same arguments", () => {
  it.each([
    ["an AI actor", aiActor],
    ["an actor with no player owner", () => mkActor({ ownership: {} })],
  ])("%s never sends", async (_n, make) => {
    const actor = make();
    expect(await rollStatisticForActor(actor, "save:reflex", args, deps)).toBe(digitalRoll);
    expect(actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(actor.saves.reflex.roll).toHaveBeenCalledWith(args);
    expect(deps.emit).not.toHaveBeenCalled();
  });
  it("an owner who has not opted in rolls digitally", async () => {
    deps.stateFor = () => false;
    const actor = mkActor();
    expect(await rollStatisticForActor(actor, "perception", args, deps)).toBe(digitalRoll);
    expect(deps.emit).not.toHaveBeenCalled();
  });
  it.each([
    ["a blind roll", { ...args, rollMode: "blindroll" }],
    ["traits that are not strings", { ...args, traits: [1] }],
    ["a roll with no card", { ...args, createMessage: false }],
    ["an unknown argument", { ...args, target: { uuid: "x" } }],
    ["a dc that is not {value}", { ...args, dc: { value: 20, label: "x" } }],
    ["a modifier without toObject", { ...args, modifiers: [{ slug: "x" }] }],
    ["an origin with no uuid", { ...args, origin: { name: "hazard" } }],
    ["a non-string extra roll option", { ...args, extraRollOptions: [1] }],
  ])("%s runs digitally with the arguments untouched and sends nothing", async (_n, a) => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const actor = mkActor();
    expect(await rollStatisticForActor(actor, "save:reflex", a, deps)).toBe(digitalRoll);
    expect(actor.saves.reflex.roll).toHaveBeenCalledWith(a);
    expect(deps.emit).not.toHaveBeenCalled();
    expect(info.mock.calls.filter((c) => String(c[0]).includes("#2863"))).toHaveLength(1);
    info.mockRestore();
  });
  it("an AI actor with a non-plain argument rolls digitally without even a console note", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const actor = aiActor();
    await rollStatisticForActor(actor, "save:reflex", { ...args, target: { uuid: "x" } }, deps);
    expect(info.mock.calls.filter((c) => String(c[0]).includes("#2863"))).toHaveLength(0);
    info.mockRestore();
  });
  it("an actor with no uuid (the compendium shape) rolls digitally", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const actor = mkActor({ uuid: undefined });
    expect(await rollStatisticForActor(actor, "save:reflex", args, deps)).toBe(digitalRoll);
    expect(deps.emit).not.toHaveBeenCalled();
  });
  it("a statistic the actor does not have makes no relay", async () => {
    const actor = mkActor({ perception: undefined });
    expect(await rollStatisticForActor(actor, "perception", args, deps)).toBeUndefined();
    expect(deps.emit).not.toHaveBeenCalled();
  });
});

describe("fallbacks happen exactly once", () => {
  it("a timeout rolls digitally once, says so in chat, and a late reply is ignored", async () => {
    const actor = mkActor();
    const p = rollStatisticForActor(actor, "save:reflex", args, deps);
    expect(timers[0].ms).toBe(60000);
    timers[0].fn();
    expect(await p).toBe(digitalRoll);
    expect(actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(actor.saves.reflex.roll).toHaveBeenCalledWith(args);
    expect(chat).toEqual(["Fighter did not answer; Seraph's roll was made digitally"]);
    expect(sent.at(-1)).toEqual({ type: "physicalDice-cancel", id: "s1", userId: PLAYER.id });
    answer(reply());
    expect(actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("a closed dialog (result null) rolls digitally once", async () => {
    const actor = mkActor();
    const p = rollStatisticForActor(actor, "save:reflex", args, deps);
    answer(null);
    expect(await p).toBe(digitalRoll);
    expect(actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("a malformed reply rolls digitally once", async () => {
    const actor = mkActor();
    const p = rollStatisticForActor(actor, "save:reflex", args, deps);
    answer({ total: "21" });
    expect(await p).toBe(digitalRoll);
    expect(actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("the GM Override rolls digitally once and cancels the prompt", async () => {
    const actor = mkActor();
    const p = rollStatisticForActor(actor, "save:reflex", args, deps);
    expect(overridePendingRoll("s1")).toBe(true);
    expect(await p).toBe(digitalRoll);
    expect(actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(sent.at(-1)).toEqual({ type: "physicalDice-cancel", id: "s1", userId: PLAYER.id });
    expect(chat).toEqual([]);
  });
  it("a socket error rolls digitally once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    deps.emit = vi.fn(() => { throw new Error("socket"); });
    const actor = mkActor();
    expect(await rollStatisticForActor(actor, "save:reflex", args, deps)).toBe(digitalRoll);
    expect(actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("a failing digital fallback rejects like the plain call would", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const actor = mkActor();
    actor.saves.reflex.roll = vi.fn(async () => { throw new Error("pf2e failed"); });
    const p = rollStatisticForActor(actor, "save:reflex", args, deps);
    timers[0].fn();
    await expect(p).rejects.toThrow("pf2e failed");
  });
});

describe("the player's client", () => {
  let out, pdeps, stat, rolled;
  beforeEach(() => {
    out = [];
    rolled = { total: 21, degreeOfSuccess: 2, dice: [{ faces: 20, results: [{ result: 14, active: true }] }] };
    stat = { roll: vi.fn(async () => rolled) };
    const docs = { "Actor.seraph": { id: "seraph", saves: { reflex: stat } }, "Actor.hazard": { id: "hazard" }, "Scene.s.Token.t": { object: { id: "t-object" } } };
    pdeps = {
      userId: () => PLAYER.id,
      emit: vi.fn((m) => out.push(m)),
      fromUuid: vi.fn(async (u) => docs[u] ?? null),
      buildModifier: vi.fn((o) => ({ built: o })),
      cardIdFor: vi.fn(() => "m1"),
    };
  });
  const request = (over = {}) => ({ type: "statisticRollRequest", id: "s1", userId: PLAYER.id, actorUuid: "Actor.seraph", statistic: "save:reflex", dc: 20, skipDialog: true, extraRollOptions: ["area-effect"], modifiers: [{ slug: "map" }], originUuid: "Actor.hazard", tokenUuid: "Scene.s.Token.t", ...over });
  it("rolls the same statistic with createMessage, rebuilt modifiers and resolved documents, and replies once", async () => {
    await handleStatisticRequest(request(), pdeps);
    expect(stat.roll).toHaveBeenCalledTimes(1);
    expect(stat.roll).toHaveBeenCalledWith({ createMessage: true, skipDialog: true, dc: { value: 20 }, extraRollOptions: ["area-effect"], modifiers: [{ built: { slug: "map" } }], origin: { id: "hazard" }, token: { id: "t-object" } });
    expect(out).toEqual([{ type: "statisticRollResponse", id: "s1", userId: PLAYER.id, result: { total: 21, degreeOfSuccess: 2, natural: 14, messageId: "m1" } }]);
  });
  it("#4376: shows the banner for a request with a deadline for the whole roll and removes it after; none without", async () => {
    const calls = [];
    const hide = vi.fn(() => calls.push("hide"));
    pdeps.showBanner = vi.fn((o) => { calls.push(`show:${o.deadline}`); return hide; });
    stat.roll = vi.fn(async () => { calls.push("roll"); return rolled; });
    await handleStatisticRequest(request({ deadline: 1_060_000 }), pdeps);
    expect(calls).toEqual(["show:1060000", "roll", "hide"]);
    pdeps.showBanner.mockClear();
    await handleStatisticRequest(request(), pdeps);
    expect(pdeps.showBanner).not.toHaveBeenCalled();
    stat.roll = vi.fn(async () => { throw new Error("closed"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    hide.mockClear();
    await handleStatisticRequest(request({ deadline: 1_060_000 }), pdeps);
    expect(hide).toHaveBeenCalledTimes(1);
  });
  const MANUAL_TERMS = [{ constructor: { name: "Die" }, faces: 20, method: "manual", _id: "x", results: [{ result: 13, active: true }] }, { constructor: { name: "OperatorTerm" }, method: null, operator: "+" }, { constructor: { name: "Die" }, faces: 6, method: "manual", results: [{ result: 4, active: true }] }];
  const DIGITAL_TERMS = [{ constructor: { name: "Die" }, faces: 20, method: null, results: [{ result: 14, active: true }] }, { constructor: { name: "OperatorTerm" }, method: null }];
  it("wasRolledByHand: Die terms with method manual (live shape) yes; digital (method null), no terms, or a manual operator-only no", () => {
    expect(wasRolledByHand({ terms: MANUAL_TERMS })).toBe(true);
    expect(wasRolledByHand({ terms: DIGITAL_TERMS })).toBe(false);
    expect(wasRolledByHand({ terms: [] })).toBe(false);
    expect(wasRolledByHand({})).toBe(false);
    expect(wasRolledByHand(null)).toBe(false);
    expect(wasRolledByHand({ terms: [{ method: "manual" }] })).toBe(false);
  });
  it("an opted-in player's DIGITAL roll is not marked: no card update, reply unchanged (#2863 live check)", async () => {
    rolled = { ...rolled, terms: DIGITAL_TERMS };
    stat.roll = vi.fn(async () => rolled);
    pdeps.markHandRolled = vi.fn();
    await handleStatisticRequest(request(), pdeps);
    expect(pdeps.markHandRolled).not.toHaveBeenCalled();
    expect(out).toHaveLength(1);
  });
  it("marks the player's own card as rolled by hand before replying (#2863 live check)", async () => {
    rolled = { ...rolled, terms: MANUAL_TERMS };
    stat.roll = vi.fn(async () => rolled);
    const calls = [];
    const card = { flavor: "<h4>Reflex Save</h4>", update: vi.fn(async (d) => { calls.push(d); }) };
    pdeps.markHandRolled = (id) => markCardHandRolled(id, { get: (i) => (i === "m1" ? card : null) }, "rolled by hand");
    await handleStatisticRequest(request(), pdeps);
    expect(card.update).toHaveBeenCalledTimes(1);
    expect(calls[0].flavor).toBe('<h4>Reflex Save</h4> <span class="pf2edc-hand-rolled">(rolled by hand)</span>');
    expect(calls[0]["flags.pf2e-dungeon-crawl.handRolled"]).toBe(true);
    expect(out).toHaveLength(1);
  });
  it("the player's default deps mark the card through markCardHandRolled (source pin)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/roll-statistic-for-actor.mjs", import.meta.url), "utf8");
    expect(src).toContain("markHandRolled: (messageId) => markCardHandRolled(messageId),");
  });
  it("a card that cannot be marked or found does not stop the reply", async () => {
    rolled = { ...rolled, terms: MANUAL_TERMS };
    stat.roll = vi.fn(async () => rolled);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = { update: vi.fn(async () => { throw new Error("denied"); }) };
    expect(await markCardHandRolled("m1", { get: () => bad }, "x")).toBe(false);
    expect(await markCardHandRolled("nope", { get: () => null }, "x")).toBe(false);
    expect(await markCardHandRolled(null, { get: () => bad }, "x")).toBe(false);
    pdeps.markHandRolled = (id) => markCardHandRolled(id, { get: () => bad }, "x");
    await handleStatisticRequest(request(), pdeps);
    expect(out[0].result.total).toBe(21);
  });
  it("does nothing on a client that is not the target user", async () => {
    await handleStatisticRequest(request({ userId: "u-other" }), pdeps);
    expect(stat.roll).not.toHaveBeenCalled();
    expect(out).toEqual([]);
  });
  it("ignores other message types", async () => {
    await handleStatisticRequest({ type: "physicalDice-request", id: "s1", userId: PLAYER.id }, pdeps);
    expect(out).toEqual([]);
  });
  it("replies result null when the roll is closed (null) or throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stat.roll = vi.fn(async () => null);
    await handleStatisticRequest(request(), pdeps);
    stat.roll = vi.fn(async () => { throw new Error("closed"); });
    await handleStatisticRequest(request({ id: "s2" }), pdeps);
    expect(out.map((m) => m.result)).toEqual([null, null]);
  });
  it("reads the degree from options when the roll carries it there", async () => {
    stat.roll = vi.fn(async () => ({ total: 12, options: { degreeOfSuccess: 1 }, dice: [] }));
    await handleStatisticRequest(request(), pdeps);
    expect(out[0].result).toMatchObject({ degreeOfSuccess: 1, natural: null });
  });
  it("a request the GM cancelled before the answer is not answered", async () => {
    let release;
    stat.roll = vi.fn(() => new Promise((r) => { release = () => r(rolled); }));
    const run = handleStatisticRequest(request(), pdeps);
    await handlePlayerRequest({ type: "physicalDice-cancel", id: "s1", userId: PLAYER.id }, { userId: () => PLAYER.id });
    await vi.waitFor(() => expect(stat.roll).toHaveBeenCalled());
    release();
    await run;
    expect(out).toEqual([]);
  });
  it("the register function routes by role: the GM takes replies, a player runs requests", async () => {
    const handlers = [];
    const mk = (isGm) => ({ ...pdeps, isGm: () => isGm, onMessage: (h) => handlers.push(h) });
    registerStatisticRollSocket(mk(true));
    registerStatisticRollSocket(mk(false));
    const p = rollStatisticForActor(mkActor(), "save:reflex", args, deps);
    await handlers[0]({ type: "statisticRollResponse", id: "s1", userId: PLAYER.id, result: reply() });
    expect((await p).total).toBe(21);
    await handlers[1](request());
    expect(stat.roll).toHaveBeenCalledTimes(1);
  });
});

describe("statisticFor", () => {
  it("names perception, skills (also by getStatistic) and saves; unknown is null", () => {
    const actor = { perception: "P", saves: { will: "W" }, skills: { athletics: "A" }, getStatistic: (s) => (s === "lore" ? "L" : null) };
    expect(["perception", "save:will", "skill:athletics", "skill:lore", "skill:nope", "save:nope", "x:y", "perception:x"].map((s) => statisticFor(actor, s))).toEqual(["P", "W", "A", "L", null, null, null, null]);
  });
});

describe("serialising traits (#2863 Task 6: the trap save passes them)", () => {
  it("traits travel as plain strings and the player's client passes them on", async () => {
    expect(serialiseStatisticArgs({ dc: { value: 15 }, createMessage: true, traits: ["fire", "trap"] }).traits).toEqual(["fire", "trap"]);
    const stat = { roll: vi.fn(async () => ({ total: 5, degreeOfSuccess: 1, dice: [] })) };
    const pd = { userId: () => PLAYER.id, emit: vi.fn(), fromUuid: async () => ({ id: "a", saves: { reflex: stat } }), buildModifier: (o) => o, cardIdFor: () => null };
    await handleStatisticRequest({ type: "statisticRollRequest", id: "t1", userId: PLAYER.id, actorUuid: "Actor.x", statistic: "save:reflex", dc: 15, traits: ["fire"] }, pd);
    expect(stat.roll.mock.calls[0][0].traits).toEqual(["fire"]);
  });
});

describe("outcomeOfRoll", () => {
  const messages = (cards, last) => ({ get: (id) => cards[id], contents: last ? [last] : [] });
  const card = (outcome) => ({ flags: { pf2e: { context: { outcome } } } });
  it("a relayed roll is read from its own card, not the newest message", () => {
    expect(outcomeOfRoll({ relayed: true, messageId: "m1", degreeOfSuccess: 1 }, messages({ m1: card("success") }, card("criticalFailure")))).toBe("success");
  });
  it("a relayed roll whose card is not there yet falls back to the reported degree", () => {
    expect(outcomeOfRoll({ relayed: true, messageId: "m9", degreeOfSuccess: 3 }, messages({}, card("failure")))).toBe("criticalSuccess");
    expect(outcomeOfRoll({ relayed: true, messageId: null, degreeOfSuccess: 0 }, messages({}))).toBe("criticalFailure");
  });
  it("a local roll keeps reading the newest chat message", () => {
    expect(outcomeOfRoll({ degreeOfSuccess: 3 }, messages({}, card("failure")))).toBe("failure");
    expect(outcomeOfRoll(undefined, messages({}))).toBeNull();
  });
});

describe("relayWaitMs: a caller's own timeout must outlast a pending relay", () => {
  it("0 for an AI actor, an opted-out owner and an actor with no owner; the table timeout plus ten seconds for a relayed one", () => {
    expect(relayWaitMs(aiActor(), deps)).toBe(0);
    expect(relayWaitMs({ name: "x" }, deps)).toBe(0);
    expect(relayWaitMs(mkActor(), deps)).toBe(70000);
    deps.timeoutSeconds = () => 120;
    expect(relayWaitMs(mkActor(), deps)).toBe(130000);
    deps.timeoutSeconds = () => 3;
    expect(relayWaitMs(mkActor(), deps)).toBe(20000);
    deps.users = () => { throw new Error("boom"); };
    expect(relayWaitMs(mkActor(), deps)).toBe(0);
  });
});
