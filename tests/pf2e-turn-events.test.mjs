import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { watchPf2eTurnEvents, PF2E_TURN_EVENTS_FAILSAFE_MS } from "../scripts/pf2e-turn-events.mjs";

// #4370: pf2e 8.7.2 processes a turn change detached from nextTurn: `_onStartTurn` -> `combatant.onStartTurn()` (an unconditional `actor.update`, then Hooks.callAll("pf2e.startTurn", combatant, encounter, userId))
// and `_onEndTurn` -> `combatant.onEndTurn()` (Hooks.callAll("pf2e.endTurn", ...)); pf2e SKIPS the start when combatant.roundOfLastTurn === round and the end when roundOfLastTurnEnd === round
// (or the turn was skipped). The watcher waits for exactly the events pf2e will fire. Live shapes: combatant flags under flags.pf2e (roundOfLastTurn / roundOfLastTurnEnd, numbers or null),
// `combat.previous` { round, turn, combatantId, tokenId } and `combat.combatant`.
const mkHooks = () => {
  const reg = new Map(); let id = 0;
  return {
    on: (n, fn) => { const k = ++id; reg.set(k, [n, fn]); return k; },
    off: (n, k) => { reg.delete(typeof k === "number" ? k : undefined); },
    fire: (n, ...a) => { for (const [name, fn] of [...reg.values()]) if (name === n) fn(...a); },
    count: () => reg.size,
  };
};
const cmb = (id, { start = null, end = null, defeated = false } = {}) => ({ id, isDefeated: defeated, flags: { pf2e: { roundOfLastTurn: start, roundOfLastTurnEnd: end } }, roundOfLastTurn: start });
const combatOf = ({ current = cmb("cur"), prev = cmb("prev"), round = 3, prevRound = 3, skipDefeated = false } = {}) => ({
  id: "c1", round, started: true, combatant: current, previous: { round: prevRound, combatantId: prev?.id ?? null },
  combatants: { get: (i) => [current, prev].find((c) => c?.id === i), contents: [current, prev].filter(Boolean) }, settings: { skipDefeated },
});

describe("watchPf2eTurnEvents (#4370)", () => {
  let warn;
  beforeEach(() => { vi.useFakeTimers(); warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("waits for both pf2e.startTurn (new current combatant) and pf2e.endTurn (previous), whichever order and timing", async () => {
    const hooks = mkHooks();
    const w = watchPf2eTurnEvents(combatOf(), { hooks });
    let done = false; const p = w.settled().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toBe(false);
    hooks.fire("pf2e.endTurn", { id: "prev" }, {}, "u");
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toBe(false);
    hooks.fire("pf2e.startTurn", { id: "cur" }, {}, "u");
    await p; expect(done).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });
  it("events that fired BEFORE settled() is asked are remembered (no stall)", async () => {
    const hooks = mkHooks();
    const w = watchPf2eTurnEvents(combatOf(), { hooks });
    hooks.fire("pf2e.startTurn", { id: "cur" }); hooks.fire("pf2e.endTurn", { id: "prev" });
    await w.settled();
    expect(warn).not.toHaveBeenCalled();
  });
  it("hooks for another combatant are ignored", async () => {
    const hooks = mkHooks();
    const w = watchPf2eTurnEvents(combatOf(), { hooks });
    hooks.fire("pf2e.startTurn", { id: "other" }); hooks.fire("pf2e.endTurn", { id: "other" });
    let done = false; w.settled().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(PF2E_TURN_EVENTS_FAILSAFE_MS - 1);
    expect(done).toBe(false);
    w.dispose();
  });
  it("pf2e SKIPS both (roundOfLastTurn === round, roundOfLastTurnEnd === previous round): nothing is registered and settled() resolves with ZERO fake time", async () => {
    const hooks = mkHooks();
    const w = watchPf2eTurnEvents(combatOf({ current: cmb("cur", { start: 3 }), prev: cmb("prev", { end: 3 }) }), { hooks });
    expect(hooks.count()).toBe(0);
    const t0 = Date.now(); await w.settled(); expect(Date.now() - t0).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("only the start is skipped: waits for the end only; only the end is skipped: waits for the start only", async () => {
    let hooks = mkHooks();
    let w = watchPf2eTurnEvents(combatOf({ current: cmb("cur", { start: 3 }) }), { hooks });
    let done = false; w.settled().then(() => { done = true; });
    hooks.fire("pf2e.endTurn", { id: "prev" }); await vi.advanceTimersByTimeAsync(1); expect(done).toBe(true);
    hooks = mkHooks();
    w = watchPf2eTurnEvents(combatOf({ prev: cmb("prev", { end: 3 }) }), { hooks });
    done = false; w.settled().then(() => { done = true; });
    hooks.fire("pf2e.startTurn", { id: "cur" }); await vi.advanceTimersByTimeAsync(1); expect(done).toBe(true);
  });
  it("a defeated previous combatant on a skipDefeated combat is a skipped turn: no end wait; a defeated one with skipDefeated off still waits", async () => {
    let hooks = mkHooks();
    watchPf2eTurnEvents(combatOf({ prev: cmb("prev", { defeated: true }), skipDefeated: true }), { hooks });
    expect(hooks.count()).toBe(1); // the start only
    hooks = mkHooks();
    watchPf2eTurnEvents(combatOf({ prev: cmb("prev", { defeated: true }), skipDefeated: false }), { hooks });
    expect(hooks.count()).toBe(2);
  });
  it("no previous combatant / no current combatant: waits for nothing it cannot name", async () => {
    const hooks = mkHooks();
    const c = combatOf({ prev: null }); c.previous = { round: 3, combatantId: null };
    const w = watchPf2eTurnEvents(c, { hooks });
    expect(hooks.count()).toBe(1);
    w.dispose();
    const w2 = watchPf2eTurnEvents({ ...combatOf(), combatant: null, previous: null }, { hooks });
    await w2.settled();
  });
  it("the hook never fires: the end proceeds after the ONE failsafe constant, with one #4370 console.warn", async () => {
    const hooks = mkHooks();
    const w = watchPf2eTurnEvents(combatOf(), { hooks });
    let done = false; w.settled().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(PF2E_TURN_EVENTS_FAILSAFE_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("#4370");
    expect(hooks.count()).toBe(0);
  });
  it("the listeners are removed once settled, and no timer is left running", async () => {
    const hooks = mkHooks();
    const w = watchPf2eTurnEvents(combatOf(), { hooks });
    const p = w.settled();
    hooks.fire("pf2e.startTurn", { id: "cur" }); hooks.fire("pf2e.endTurn", { id: "prev" });
    await p;
    expect(hooks.count()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("a hostile combat shape never throws", async () => {
    const hooks = mkHooks();
    const w = watchPf2eTurnEvents({ get combatant() { throw new Error("x"); } }, { hooks });
    await w.settled();
  });
});
