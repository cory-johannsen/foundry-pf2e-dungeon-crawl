import { describe, it, expect, vi } from "vitest";
import { isScriptedMove, guardTrackerMoveHooks, TRACKER_HOOK_MARK } from "../scripts/tracker-scripted-moves.mjs";

// #3492: pf2e-auto-action-tracker (0.19.1) treats the module's own scripted token moves as a player's movement undo
// (its updateToken handler, in native mode, pops the last logged action when the token's movement history is empty or
// shrinks: "Undo Correction: Movement undo detected. Reverted: Occultism Check" after Accelerating Inquest's Step).
// The module's moves are token.move({ action: "displace" }); a player's are walk/stride/etc.

// LIVE shape of an updateToken payload for a move (token-destination.mjs): { x, y, _movementHistory: [..., { x, y, action, movementId }], _id }
const payload = (action, extra = {}) => ({ _id: "t1", x: 200, y: 300, _movementHistory: [{ x: 100, y: 300, action: "walk", movementId: "m0" }, { x: 200, y: 300, action, movementId: "m1" }], ...extra });

// the tracker's registered updateToken function, verbatim from pf2e-auto-action-tracker 0.19.1 main.js (the part the guard keys on)
const trackerFn = vi.fn();
const trackerSource = '(u, e, t, s) => { var n; if (!re || game.user.id !== s || !("x" in e || "y" in e || e.movementAction)) return; const i = u.combatant; i != null && i.id && fe(i.id, async () => await se.handleTokenUpdate(u, e, t)); }';
function entryWithSource(src, fn) {
  const f = (...a) => fn(...a);
  f.toString = () => src; // the real fn's source is read by String(fn)
  return { hook: "updateToken", id: 71, fn: f, once: false };
}
const makeHooks = () => {
  const other = vi.fn();
  const entries = [entryWithSource("(token, data) => { game.partyOverview.render(false); }", other), entryWithSource(trackerSource, trackerFn)];
  return { hooks: { events: { updateToken: entries } }, entries, other };
};

describe("isScriptedMove", () => {
  it("is true for the module's displace and blink moves, by the history's last entry or the _movement waypoints", () => {
    expect(isScriptedMove(payload("displace"))).toBe(true);
    expect(isScriptedMove(payload("blink"))).toBe(true);
    expect(isScriptedMove({ _id: "t1", x: 1, _movement: { t1: { waypoints: [{ x: 0, y: 0, action: "walk" }, { x: 5, y: 5, action: "displace" }] } } })).toBe(true);
  });
  it("is false for a player's walk/stride/climb and for a payload with no movement", () => {
    for (const a of ["walk", "stride", "climb", "fly", "swim", "burrow"]) expect(isScriptedMove(payload(a)), a).toBe(false);
    expect(isScriptedMove({ _id: "t1", hidden: true })).toBe(false);
    expect(isScriptedMove(null)).toBe(false);
    expect(isScriptedMove({ _id: "t1", x: 1, _movement: { t1: { waypoints: [{ x: 5, y: 5, action: "walk" }] } } })).toBe(false);
  });
  it("judges the LAST move, not an earlier displace in the same turn's history", () => {
    expect(isScriptedMove({ _id: "t1", _movementHistory: [{ x: 1, y: 1, action: "displace" }, { x: 2, y: 2, action: "walk" }] })).toBe(false);
  });
});

// LIVE capture (#3492, ops-verifier, v0.134.465): the AI's Step arrives as changes { x, y, _id } with no history, options { teleport: true, diff: false }. #3820: the module marks its own moves with pf2edcScripted instead.
const LIVE_STEP = { changes: { x: 600, y: 400, _id: "t1" }, options: { pf2edcScripted: true, diff: false } };
describe("the live Step payload (teleport option, no movement history in the changes)", () => {
  it("is a scripted move", () => {
    expect(isScriptedMove(LIVE_STEP.changes, LIVE_STEP.options)).toBe(true);
  });
  it("a player's drag (no teleport option, even with the same changes) is not", () => {
    expect(isScriptedMove(LIVE_STEP.changes, { diff: false })).toBe(false);
    expect(isScriptedMove(LIVE_STEP.changes, { pf2edcScripted: false })).toBe(false);
    expect(isScriptedMove(LIVE_STEP.changes, undefined)).toBe(false);
    expect(isScriptedMove(LIVE_STEP.changes, null)).toBe(false);
  });
  it("the deprecated teleport option is no longer read: it does not make a move scripted (#3820; Foundry 15 removes it)", () => {
    expect(isScriptedMove(LIVE_STEP.changes, { teleport: true, diff: false })).toBe(false);
  });
  it("the wrapped tracker hook never runs for it, and runs for a player's move (control)", () => {
    const { hooks, entries } = makeHooks();
    guardTrackerMoveHooks(hooks);
    trackerFn.mockClear();
    entries[1].fn({ id: "t1" }, LIVE_STEP.changes, LIVE_STEP.options, "gm1");
    expect(trackerFn).not.toHaveBeenCalled();
    entries[1].fn({ id: "t1" }, LIVE_STEP.changes, { diff: false }, "p1");
    expect(trackerFn).toHaveBeenCalledTimes(1);
    expect(trackerFn.mock.calls[0][2]).toEqual({ diff: false });
    expect(trackerFn.mock.calls[0][3]).toBe("p1");
  });
});

describe("guardTrackerMoveHooks", () => {
  it("skips the tracker's handler for a scripted move and runs it for a player's (control)", () => {
    const { hooks, entries } = makeHooks();
    expect(guardTrackerMoveHooks(hooks)).toBe(1);
    trackerFn.mockClear();
    const tracker = entries[1].fn;
    tracker({ id: "t1" }, payload("displace"), {}, "u1");
    expect(trackerFn).not.toHaveBeenCalled();
    tracker({ id: "t1" }, payload("walk"), {}, "u1");
    expect(trackerFn).toHaveBeenCalledTimes(1);
    expect(trackerFn.mock.calls[0][3]).toBe("u1");
  });
  it("leaves every other updateToken hook alone", () => {
    const { hooks, entries, other } = makeHooks();
    const before = entries[0].fn;
    guardTrackerMoveHooks(hooks);
    expect(entries[0].fn).toBe(before);
    entries[0].fn({ id: "t1" }, payload("displace"));
    expect(other).toHaveBeenCalledTimes(1);
  });
  it("is idempotent: a second call wraps nothing and does not nest", () => {
    const { hooks, entries } = makeHooks();
    expect(guardTrackerMoveHooks(hooks)).toBe(1);
    const wrapped = entries[1].fn;
    expect(wrapped[TRACKER_HOOK_MARK]).toBe(true);
    expect(guardTrackerMoveHooks(hooks)).toBe(0);
    expect(entries[1].fn).toBe(wrapped);
  });
  it("wraps nothing when the tracker is absent or the hook table is unreadable", () => {
    expect(guardTrackerMoveHooks({ events: { updateToken: [] } })).toBe(0);
    expect(guardTrackerMoveHooks({ events: {} })).toBe(0);
    expect(guardTrackerMoveHooks(null)).toBe(0);
    expect(guardTrackerMoveHooks({ events: { updateToken: [{ hook: "updateToken", id: 1, fn: 5 }] } })).toBe(0);
  });
  it("fails open: a payload the predicate cannot read still reaches the tracker", () => {
    const { hooks, entries } = makeHooks();
    guardTrackerMoveHooks(hooks);
    const hostile = { get _movementHistory() { throw new Error("boom"); } };
    trackerFn.mockClear();
    entries[1].fn({ id: "t1" }, hostile, {}, "u1");
    expect(trackerFn).toHaveBeenCalledTimes(1);
  });
});
