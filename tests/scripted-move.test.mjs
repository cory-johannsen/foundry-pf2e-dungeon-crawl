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
