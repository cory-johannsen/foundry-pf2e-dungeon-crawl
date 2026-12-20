// #2586: the shared token-destination module (extracted so the other stale-position hooks, #3178, can reuse it).
import { describe, it, expect, beforeEach } from "vitest";
import { clearArrivals, forgetArrival, movementDestination, noteArrival, positionOf, recordArrival, withArrivals } from "../scripts/token-destination.mjs";

describe("token-destination (#2586)", () => {
  beforeEach(() => clearArrivals());

  it("reads the live updateToken payload shape: top-level x, last history waypoint for y", () => {
    const changes = { x: 0, _movementHistory: [{ x: 5, y: 9 }, { x: 0, y: 11 }], _id: "t" };
    expect(movementDestination(changes)).toEqual({ x: 0, y: 11 });
  });

  it("returns null when the payload carries no position", () => {
    expect(movementDestination({ _id: "t", name: "x" })).toBeNull();
  });

  it("overlays a recorded arrival until the document holds it, then drops it", () => {
    const tok = { id: "t", actor: { id: "a" }, x: 300, y: 1100, width: 1, height: 1 };
    recordArrival("t", { x: 0 });
    expect(withArrivals([tok])[0]).toMatchObject({ id: "t", x: 0, y: 1100 });
    expect(withArrivals([{ ...tok, x: 0 }])[0].x).toBe(0);
    expect(withArrivals([tok])[0]).toBe(tok); // landed: the entry was dropped
  });

  it("forgets a deleted token's arrival", () => {
    const tok = { id: "t", actor: null, x: 300, y: 0, width: 1, height: 1 };
    recordArrival("t", { x: 0 });
    forgetArrival("t");
    expect(withArrivals([tok])[0]).toBe(tok);
  });

  // #3178: the facade every migrated hook uses. Live shape (#2586 capture): `{ x: 0, _movementHistory: [{x, y, action:'walk', movementId, ...}], _id }`
  // in pixels, no y when only x changed, while the token DOCUMENT still holds the old x.
  describe("noteArrival / positionOf (#3178)", () => {
    const stale = () => ({ id: "t", actor: { id: "a" }, x: 300, y: 1100, width: 1, height: 1 });
    const livePayload = { x: 0, _movementHistory: [{ x: 300, y: 1100, action: "walk" }, { x: 0, y: 1100, action: "walk", movementId: "m" }], _id: "t" };

    it("a stale document reads the payload's destination with the document's own other axes", () => {
      noteArrival(stale(), livePayload);
      expect(positionOf(stale())).toEqual({ x: 0, y: 1100, width: 1, height: 1 });
    });
    it("reads a _movementHistory-only and a _movement-only payload", () => {
      noteArrival(stale(), { _movementHistory: [{ x: 0, y: 700 }] });
      expect(positionOf(stale())).toEqual({ x: 0, y: 700, width: 1, height: 1 });
      clearArrivals();
      noteArrival(stale(), { _movement: { m: { destination: { x: 500, y: 100 } } } });
      expect(positionOf(stale())).toEqual({ x: 500, y: 100, width: 1, height: 1 });
    });
    it("a plain {x, y} payload on a document already there reads the document values", () => {
      const doc = { ...stale(), x: 400, y: 200 };
      noteArrival(doc, { x: 400, y: 200 });
      expect(positionOf(doc)).toEqual({ x: 400, y: 200, width: 1, height: 1 });
    });
    it("a token with no pending entry returns its document values", () => {
      expect(positionOf(stale())).toEqual({ x: 300, y: 1100, width: 1, height: 1 });
    });
    it("drops the entry once the document has caught up", () => {
      noteArrival(stale(), livePayload);
      expect(positionOf({ ...stale(), x: 0 })).toEqual({ x: 0, y: 1100, width: 1, height: 1 });
      expect(positionOf(stale())).toEqual({ x: 300, y: 1100, width: 1, height: 1 }); // the entry is gone
    });
    it("a payload with no readable destination leaves the earlier entry alone", () => {
      noteArrival(stale(), livePayload);
      noteArrival(stale(), { name: "renamed", _id: "t" });
      expect(positionOf(stale()).x).toBe(0);
    });
    it("is idempotent, and a newer payload replaces the entry", () => {
      noteArrival(stale(), livePayload);
      noteArrival(stale(), livePayload);
      expect(positionOf(stale()).x).toBe(0);
      noteArrival(stale(), { x: 700, y: 900 });
      expect(positionOf(stale())).toMatchObject({ x: 700, y: 900 });
    });
    it("reading one token does not forget another token's pending entry", () => {
      const other = { id: "u", actor: { id: "b" }, x: 100, y: 100, width: 1, height: 1 };
      noteArrival(stale(), livePayload);
      noteArrival(other, { x: 900 });
      positionOf(stale());
      expect(positionOf(other).x).toBe(900);
    });
    it("forgetArrival clears the entry", () => {
      noteArrival(stale(), livePayload);
      forgetArrival("t");
      expect(positionOf(stale()).x).toBe(300);
    });
  });
});
