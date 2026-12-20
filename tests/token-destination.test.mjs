// #2586: the shared token-destination module (extracted so the other stale-position hooks, #3178, can reuse it).
import { describe, it, expect, beforeEach } from "vitest";
import { clearArrivals, forgetArrival, movementDestination, recordArrival, withArrivals } from "../scripts/token-destination.mjs";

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
});
