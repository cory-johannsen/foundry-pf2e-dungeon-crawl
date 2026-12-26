// #3820: placeToken moves a token with a displace action and marks the operation with the module's own pf2edcScripted option.
import { describe, it, expect, vi } from "vitest";
import { placeToken, SCRIPTED_MOVE_OPTION } from "../scripts/scripted-move.mjs";

describe("placeToken", () => {
  it("names the option pf2edcScripted", () => expect(SCRIPTED_MOVE_OPTION).toBe("pf2edcScripted"));
  it("moves with the displace action and the marker for an x/y change", async () => {
    const token = { move: vi.fn(async () => true), document: { update: vi.fn() } };
    await placeToken(token, { x: 300, y: 400 });
    expect(token.move).toHaveBeenCalledWith({ x: 300, y: 400, action: "displace" }, { pf2edcScripted: true });
    expect(token.document.update).not.toHaveBeenCalled();
  });
  it("forwards extra options and keeps the marker", async () => {
    const token = { move: vi.fn(async () => true) };
    await placeToken(token, { x: 1, y: 2 }, { fromTroopFollow: true });
    expect(token.move).toHaveBeenCalledWith({ x: 1, y: 2, action: "displace" }, { pf2edcScripted: true, fromTroopFollow: true });
  });
  it("a y-only change is still a move", async () => {
    const token = { move: vi.fn(async () => true) };
    await placeToken(token, { y: 200 });
    expect(token.move).toHaveBeenCalledOnce();
  });
  it("an elevation-only change is an update with the marker, never a move", async () => {
    const token = { move: vi.fn(), document: { update: vi.fn(async () => {}) } };
    await placeToken(token, { elevation: 10 });
    expect(token.move).not.toHaveBeenCalled();
    expect(token.document.update).toHaveBeenCalledWith({ elevation: 10 }, { pf2edcScripted: true });
  });
  it("takes a TokenDocument: its own move when it has one, else its object's", async () => {
    const doc = { move: vi.fn(async () => true) };
    await placeToken(doc, { x: 5, y: 5 });
    expect(doc.move).toHaveBeenCalledOnce();
    const object = { move: vi.fn(async () => true) };
    await placeToken({ object, update: vi.fn() }, { x: 5, y: 5 });
    expect(object.move).toHaveBeenCalledOnce();
  });
  it("a token with no move falls back to a marked update on the document", async () => {
    const update = vi.fn(async () => {});
    await placeToken({ update }, { x: 5, y: 6 });
    expect(update).toHaveBeenCalledWith({ x: 5, y: 6 }, { pf2edcScripted: true });
  });
  it("never writes the deprecated teleport option", async () => {
    const token = { move: vi.fn(async () => true), update: vi.fn() };
    await placeToken(token, { x: 1, y: 1 }, { teleport: true });
    expect(JSON.stringify(token.move.mock.calls[0][1])).not.toContain("teleport");
  });
});

// #3820 (dispatcher): v14's displace move ANIMATES and the document keeps its old position until the animation lands; the old teleport write updated the
// document at once. placeToken therefore resolves only when the document holds the destination (or a bounded wait runs out), so a caller that reads the
// token right after `await placeToken` (a swallow follow, a Strike's range and cover, a landing check) sees where it is, as before.
describe("placeToken waits for the document to land", () => {
  const lander = (landAfterMs) => {
    const doc = { x: 0, y: 0, elevation: 0 };
    doc.move = vi.fn(async ({ x, y, elevation }) => { setTimeout(() => { doc.x = x; doc.y = y; if (elevation !== undefined) doc.elevation = elevation; }, landAfterMs); return true; });
    return doc;
  };
  it("resolves at once when the document already holds the destination", async () => {
    const doc = { x: 100, y: 100, elevation: 0, move: vi.fn(async () => true) };
    const t0 = Date.now();
    await placeToken(doc, { x: 100, y: 100 });
    expect(Date.now() - t0).toBeLessThan(50);
  });
  it("waits until the document holds x, y and elevation, however the move animates", async () => {
    vi.useFakeTimers();
    try {
      const doc = lander(300);
      let done = false;
      const p = placeToken(doc, { x: 300, y: 200, elevation: 10 }).then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(100);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(400);
      await p;
      expect(done).toBe(true);
      expect([doc.x, doc.y, doc.elevation]).toEqual([300, 200, 10]);
    } finally { vi.useRealTimers(); }
  });
  it("gives up after the bounded wait: a move that never lands does not hang the caller", async () => {
    vi.useFakeTimers();
    try {
      const info = vi.spyOn(console, "info").mockImplementation(() => {});
      const doc = { x: 0, y: 0, elevation: 0, move: vi.fn(async () => true) };
      let done = false;
      const p = placeToken(doc, { x: 300, y: 200 }, {}, { landTimeoutMs: 1000 }).then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(1500);
      await p;
      expect(done).toBe(true);
      expect(info).toHaveBeenCalledTimes(1);
      expect(String(info.mock.calls[0].join(" "))).toMatch(/#3820 placeToken did not land: the token is at 0, 0.*not at 300, 200/);
    } finally { vi.useRealTimers(); }
  });
  it("an elevation-only update (immediate) and a token with no readable position do not wait", async () => {
    const t0 = Date.now();
    await placeToken({ update: vi.fn(async function (c) { Object.assign(this, c); }), elevation: 0 }, { elevation: 5 });
    await placeToken({ move: vi.fn(async () => true) }, { x: 1, y: 1 });
    expect(Date.now() - t0).toBeLessThan(100);
  });
});
