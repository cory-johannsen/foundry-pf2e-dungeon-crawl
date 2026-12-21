import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { RELAY_TYPE, SOCKET, SETTLE_MS, sendCurseRest, validateCurseRest, handleCurseRest, registerCurseRestSocket, registerCurseRestHook } from "../scripts/curse-rest-relay.mjs";
import { handledRecently, markHandled, onRest, onConditionDeleted, registerCurseHooks, RECENT_MS } from "../scripts/curse-hooks.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const curseFx = { id: "fx1", name: "Wasting Curse", type: "effect", flags: { [MODULE_ID]: { wastingCurse: { dc: 26 } } } };

/** Plain shape: an actor with `itemTypes.effect` as an Array. Live shape: `items` a Collection-like (iterable, not an Array) and itemTypes a getter. */
function actorOf({ id = "a1", type = "character", cursed = true, live = false, drained = 1, owner = true } = {}) {
  const effects = cursed ? [curseFx] : [];
  const state = { drained };
  const a = {
    id, type, hasPlayerOwner: owner, state, deleted: [],
    getCondition: (slug) => (slug === "drained" && state.drained > 0 ? { value: state.drained } : null),
    deleteEmbeddedDocuments: vi.fn(async (_k, ids) => { a.deleted.push(...ids); }),
    testUserPermission: (user, level) => level === "OWNER" && user?.ownedIds?.includes(id) === true,
  };
  if (live) {
    const col = new Map(effects.map((e) => [e.id, e]));
    a.items = { [Symbol.iterator]: () => col.values(), get size() { return col.size; } };
    Object.defineProperty(a, "itemTypes", { get: () => ({ effect: effects }) });
  } else {
    a.itemTypes = { effect: effects };
  }
  return a;
}
const userOf = (id, { isGM = false, ownedIds = [] } = {}) => ({ id, isGM, ownedIds });

function world({ actor, users = [], activeGm = true } = {}) {
  const actors = new Map(actor ? [[actor.id, actor]] : []);
  const userMap = new Map(users.map((u) => [u.id, u]));
  return { actors, users: Object.assign(userMap, { activeGM: activeGm ? { isSelf: true } : { isSelf: false } }) };
}

describe("sendCurseRest (player side)", () => {
  const mk = (over = {}) => ({ game: { user: userOf("p1"), socket: {} }, emit: vi.fn(), ...over });
  it("a player with a cursed character emits one closed message on the module channel and returns true", () => {
    for (const live of [false, true]) {
      const deps = mk();
      expect(sendCurseRest(actorOf({ live }), deps)).toBe(true);
      expect(deps.emit).toHaveBeenCalledTimes(1);
      expect(deps.emit).toHaveBeenCalledWith({ type: "curse-rest", actorId: "a1" });
    }
    expect(RELAY_TYPE).toBe("curse-rest");
    expect(SOCKET).toBe("module.pf2e-dungeon-crawl");
  });
  it("sends nothing for a GM, no curse, a non-character or a missing socket", () => {
    const cases = [
      [actorOf(), mk({ game: { user: userOf("g", { isGM: true }), socket: {} } })],
      [actorOf({ cursed: false }), mk()],
      [actorOf({ type: "npc" }), mk()],
      [actorOf(), mk({ game: { user: userOf("p1"), socket: null } })],
      [null, mk()],
    ];
    for (const [actor, deps] of cases) {
      expect(sendCurseRest(actor, deps)).toBe(false);
      expect(deps.emit).not.toHaveBeenCalled();
    }
  });
  it("a throwing emit is swallowed", () => {
    expect(sendCurseRest(actorOf(), mk({ emit: () => { throw new Error("x"); } }))).toBe(false);
  });
});

describe("validateCurseRest (pure)", () => {
  const good = () => ({ msg: { type: "curse-rest", actorId: "a1" }, actor: actorOf(), sender: userOf("p1", { ownedIds: ["a1"] }), handledRecently: () => false });
  it("a valid message from an owner passes (plain and live actor shape)", () => {
    expect(validateCurseRest(good().msg, good())).toEqual({ ok: true });
    expect(validateCurseRest(good().msg, { ...good(), actor: actorOf({ live: true }) })).toEqual({ ok: true });
  });
  it.each([
    ["an extra field", (g) => { g.msg = { ...g.msg, hp: 0 }; }],
    ["a non-string actorId", (g) => { g.msg = { type: "curse-rest", actorId: 5 }; }],
    ["a wrong type", (g) => { g.msg = { type: "other", actorId: "a1" }; }],
    ["an unknown actor", (g) => { g.actor = null; }],
    ["an NPC", (g) => { g.actor = actorOf({ type: "npc" }); }],
    ["an observer only", (g) => { g.sender = userOf("p1", { ownedIds: [] }); }],
    ["an unknown sender", (g) => { g.sender = null; }],
    ["no wasting curse", (g) => { g.actor = actorOf({ cursed: false }); }],
    ["a duplicate", (g) => { g.handledRecently = () => true; }],
  ])("%s fails with a reason", (_n, mutate) => {
    const g = good();
    mutate(g);
    const r = validateCurseRest(g.msg, g);
    expect(r.ok).toBe(false);
    expect(typeof r.reason).toBe("string");
  });
});

describe("recent-handled record (curse-hooks)", () => {
  it("markHandled / handledRecently respect RECENT_MS and are separate from the Drained record", async () => {
    const a = actorOf({ id: "r1" });
    let t = 1000;
    const deps = { now: () => t };
    expect(handledRecently(a, deps)).toBe(false);
    markHandled(a, deps);
    expect(handledRecently(a, deps)).toBe(true);
    t += RECENT_MS + 1;
    expect(handledRecently(a, deps)).toBe(false);
    // the Drained-recovery record does not count as handled
    const b = actorOf({ id: "r2" });
    await onConditionDeleted({ type: "condition", slug: "drained", actor: b }, { isActiveGm: () => true, now: () => 1 });
    expect(handledRecently(b, { now: () => 1 })).toBe(false);
  });
  it("the GM's own rest hook marks the actor handled after onRest", async () => {
    const hooks = { on: vi.fn() };
    registerCurseHooks(hooks, { isActiveGm: () => true, whisper: vi.fn(), now: () => 5 });
    const handler = hooks.on.mock.calls.find((c) => c[0] === "pf2e.restForTheNight")[1];
    const a = actorOf({ id: "r3" });
    await handler(a);
    expect(handledRecently(a, { now: () => 5 })).toBe(true);
  });
});

describe("handleCurseRest (GM side)", () => {
  let actor, users, onRestSpy, d, msg, id, n = 0; // the handled record is module state: a fresh actor id per test
  const setup = (over = {}) => {
    id = `g${++n}`;
    msg = { type: "curse-rest", actorId: id };
    actor = over.actor ?? actorOf({ id, live: true });
    users = [userOf("p1", { ownedIds: [id] }), userOf("p2", { ownedIds: [] })];
    onRestSpy = vi.fn(async () => ({}));
    d = { game: world({ actor, users, activeGm: over.activeGm ?? true }), settle: vi.fn(async () => {}), onRest: onRestSpy, whisper: vi.fn(), isActiveGm: () => over.activeGm ?? true, now: () => 1000, log: { error: vi.fn() }, ...over.deps };
  };
  beforeEach(() => { setup(); markHandled({ id: "zz" }, { now: () => 0 }); });

  it("not the active GM: nothing runs", async () => {
    setup({ activeGm: false });
    expect(await handleCurseRest(msg, "p1", d)).toEqual({ ran: false });
    expect(d.settle).not.toHaveBeenCalled();
    expect(onRestSpy).not.toHaveBeenCalled();
  });
  it("a valid message waits the settle delay, re-reads the actor, runs onRest once and marks it handled", async () => {
    const order = [];
    d.settle = vi.fn(async () => { order.push("settle"); });
    d.onRest = vi.fn(async (a) => { order.push("onRest"); expect(a).toBe(actor); return {}; });
    expect(await handleCurseRest(msg, "p1", d)).toEqual({ ran: true });
    expect(order).toEqual(["settle", "onRest"]);
    expect(handledRecently(actor, d)).toBe(true);
  });
  it("a forged message (non-owner, unknown sender, NPC, unknown actor, no curse) does nothing", async () => {
    for (const [m, sender] of [[msg, "p2"], [msg, "ghost"], [msg, undefined], [{ ...msg, actorId: "nope" }, "p1"]]) {
      setup();
      expect(await handleCurseRest(m, sender, d)).toEqual({ ran: false });
      expect(onRestSpy).not.toHaveBeenCalled();
    }
    setup({ actor: actorOf({ id: `g${n + 1}`, type: "npc" }) });
    expect((await handleCurseRest(msg, "p1", d)).ran).toBe(false);
    setup({ actor: actorOf({ id: `g${n + 1}`, cursed: false }) });
    expect((await handleCurseRest(msg, "p1", d)).ran).toBe(false);
    expect(d.whisper).not.toHaveBeenCalled();
  });
  it("a second identical message does nothing (also while the first still waits)", async () => {
    const [r1, r2] = await Promise.all([handleCurseRest(msg, "p1", d), handleCurseRest(msg, "p1", d)]);
    expect([r1.ran, r2.ran].sort()).toEqual([false, true]);
    expect(await handleCurseRest(msg, "p1", d)).toEqual({ ran: false });
    expect(onRestSpy).toHaveBeenCalledTimes(1);
  });
  it("skips a rest the GM's own hook already handled", async () => {
    markHandled(actor, d);
    expect((await handleCurseRest(msg, "p1", d)).ran).toBe(false);
  });
  it("an actor deleted during the delay does nothing", async () => {
    d.settle = vi.fn(async () => { d.game.actors.delete(id); });
    expect((await handleCurseRest(msg, "p1", d)).ran).toBe(false);
    expect(onRestSpy).not.toHaveBeenCalled();
  });
  it("onRest throwing is swallowed", async () => {
    d.onRest = vi.fn(async () => { throw new Error("boom"); });
    await expect(handleCurseRest(msg, "p1", d)).resolves.toEqual({ ran: false });
    expect(d.log.error).toHaveBeenCalled();
  });
  it("the race: Drained removed by a deleteItem during the delay still rolls the save (whisper) and does not end the curse", async () => {
    d.onRest = onRest;
    d.settle = vi.fn(async () => {
      actor.state.drained = 0;
      await onConditionDeleted({ type: "condition", slug: "drained", actor }, d);
    });
    expect(await handleCurseRest(msg, "p1", d)).toEqual({ ran: true });
    expect(d.whisper).toHaveBeenCalledTimes(1);
    expect(actor.deleted).toEqual([]);
  });
  it("control for the race: with no recorded recovery a stale curse is ended", async () => {
    d.onRest = onRest;
    actor.state.drained = 0;
    await handleCurseRest(msg, "p1", d);
    expect(actor.deleted).toEqual(["fx1"]);
  });
  it("the default settle waits SETTLE_MS of real time", async () => {
    vi.useFakeTimers();
    try {
      delete d.settle;
      const p = handleCurseRest(msg, "p1", d);
      await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
      expect(onRestSpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toEqual({ ran: true });
      expect(onRestSpy).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
});

describe("registerCurseRestSocket / registerCurseRestHook", () => {
  it("registers exactly one listener on the module channel that dispatches only curse-rest", async () => {
    const socket = { on: vi.fn() };
    const handle = vi.fn(async () => ({ ran: true }));
    registerCurseRestSocket(socket, { handle });
    expect(socket.on).toHaveBeenCalledTimes(1);
    expect(socket.on.mock.calls[0][0]).toBe(SOCKET);
    const fn = socket.on.mock.calls[0][1];
    fn({ type: "other", actorId: "a1" }, "p1");
    expect(handle).not.toHaveBeenCalled();
    fn({ type: "curse-rest", actorId: "a1" }, "p1");
    expect(handle).toHaveBeenCalledTimes(1);
  });
  it("with no socket it logs and returns", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => registerCurseRestSocket(undefined)).not.toThrow();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it("the player-side hook registers one pf2e.restForTheNight listener that sends only for a cursed character", () => {
    const hooks = { on: vi.fn() };
    const deps = { game: { user: userOf("p1"), socket: {} }, emit: vi.fn() };
    registerCurseRestHook(hooks, deps);
    expect(hooks.on).toHaveBeenCalledTimes(1);
    expect(hooks.on.mock.calls[0][0]).toBe("pf2e.restForTheNight");
    hooks.on.mock.calls[0][1](actorOf({ cursed: false }));
    expect(deps.emit).not.toHaveBeenCalled();
    hooks.on.mock.calls[0][1](actorOf());
    expect(deps.emit).toHaveBeenCalledTimes(1);
  });
});

describe("module.mjs wiring", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("registers the socket at ready and the hook at top level, each through safeRegister, exactly once", () => {
    const sock = src.split("\n").filter((l) => l.includes("registerCurseRestSocket("));
    expect(sock).toHaveLength(1);
    expect(sock[0]).toMatch(/Hooks\.once\("ready", \(\) => safeRegister\("registerCurseRestSocket"/);
    const hook = src.split("\n").filter((l) => l.includes("registerCurseRestHook("));
    expect(hook).toHaveLength(1);
    expect(hook[0]).toMatch(/^safeRegister\("registerCurseRestHook"/);
  });
  it("SETTLE_MS is a named constant whose comment records the live measurement (#3229)", () => {
    const rel = readFileSync(new URL("../scripts/curse-rest-relay.mjs", import.meta.url), "utf8");
    expect(rel).toMatch(/Measured live on 2026-12-21 \(#3229\).*26-53 ms/);
    expect(rel).not.toMatch(/pending live measurement|placeholder/);
    expect(SETTLE_MS).toBe(1500);
  });
});
