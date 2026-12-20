import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleTokenMoved, handleTurnBoundary, registerTroopDefenceHooks } from "../scripts/troop-defence-hooks.mjs";
import { clearArrivals, forgetArrival } from "../scripts/token-destination.mjs";

// #3178: Troop Defence's adjacency removal judges the mover at its DESTINATION. Live shape (#2586 capture, v0.134.354): updateToken `changes` =
// `{ x: 0, _movementHistory: [{x, y, action:'walk', movementId, ...}], _id }` in pixels (grid 100, no y when only x changed), while the token
// DOCUMENT still holds the old x until the animation lands. The plain shape is `{ x, y }` with the document already there.
const MOD = "pf2e-dungeon-crawl";
const G = 100;
const gm = { isActiveGm: () => true };

/** A scene of 1x1 tokens at grid squares; every token's actor carries the effect that names it and `other`. */
function world(squares) {
  const tokens = new (class extends Map { [Symbol.iterator]() { return this.values(); } })(); // a Foundry collection iterates its documents
  const scene = { grid: { size: G }, tokens };
  for (const [id, [gx, gy]] of Object.entries(squares)) {
    tokens.set(id, { id, parent: scene, x: gx * G, y: gy * G, width: 1, height: 1, actor: null });
  }
  const effects = {};
  const link = (holder, source, target) => {
    const eff = { id: `eff-${holder}`, type: "effect", flags: { [MOD]: { endsWhenNotAdjacent: { sourceTokenId: source, targetTokenId: target } } } };
    const actor = { id: `actor-${holder}`, itemTypes: { effect: [eff] }, deleteEmbeddedDocuments: vi.fn(async () => []) };
    tokens.get(holder).actor = actor;
    effects[holder] = actor;
  };
  link("target", "mover", "target"); // Raise Defenses: the ally ("target") keeps it while adjacent to "mover"
  return { scene, tokens, effects, removed: () => effects.target.deleteEmbeddedDocuments.mock.calls.map((c) => c[1]) };
}
const livePayload = (x, y) => ({ x, _movementHistory: [{ x: 300, y, action: "walk", movementId: "m0" }, { x, y, action: "walk", movementId: "m1" }], _id: "mover" });

describe("Troop Defence adjacency at the move's destination (#3178)", () => {
  beforeEach(() => clearArrivals());

  it("a stale document (still adjacent) whose payload lands three squares away removes the effect", async () => {
    const w = world({ mover: [2, 5], target: [3, 5] }); // adjacent now
    await handleTokenMoved(w.tokens.get("mover"), livePayload(6 * G, 5 * G), gm);
    expect(w.removed()).toEqual([["eff-target"]]);
  });
  it("a stale document whose payload stays adjacent keeps the effect", async () => {
    const w = world({ mover: [2, 5], target: [3, 5] });
    await handleTokenMoved(w.tokens.get("mover"), livePayload(2 * G, 4 * G), gm); // still touching (diagonal)
    expect(w.removed()).toEqual([]);
  });
  it("a plain {x, y} move (the document already at the destination) behaves as before", async () => {
    const away = world({ mover: [6, 5], target: [3, 5] });
    await handleTokenMoved(away.tokens.get("mover"), { x: 6 * G, y: 5 * G }, gm);
    expect(away.removed()).toEqual([["eff-target"]]);
    const near = world({ mover: [2, 4], target: [3, 5] });
    await handleTokenMoved(near.tokens.get("mover"), { x: 2 * G, y: 4 * G }, gm);
    expect(near.removed()).toEqual([]);
  });
  it("the other token moving is judged the same way (the target strides away from a stale document)", async () => {
    const w = world({ mover: [2, 5], target: [3, 5] });
    await handleTokenMoved(w.tokens.get("target"), { x: 7 * G, _movementHistory: [{ x: 7 * G, y: 5 * G }], _id: "target" }, gm);
    expect(w.removed()).toEqual([["eff-target"]]);
  });
  it("a payload with no readable destination leaves the judged position at the document", async () => {
    const w = world({ mover: [2, 5], target: [3, 5] });
    await handleTokenMoved(w.tokens.get("mover"), { elevation: 5 }, gm);
    expect(w.removed()).toEqual([]);
  });
  it("a newer payload replaces an earlier one that never landed", async () => {
    const w = world({ mover: [2, 5], target: [3, 5] });
    await handleTokenMoved(w.tokens.get("mover"), livePayload(2 * G, 4 * G), gm); // adjacent: kept
    expect(w.removed()).toEqual([]);
    await handleTokenMoved(w.tokens.get("mover"), livePayload(6 * G, 5 * G), gm); // away: removed
    expect(w.removed()).toEqual([["eff-target"]]);
  });
  it("a turn boundary mid-move judges the pending destination too", async () => {
    const w = world({ mover: [2, 5], target: [3, 5] });
    await handleTokenMoved(w.tokens.get("mover"), livePayload(2 * G, 4 * G), gm); // adjacent: kept, entry pending
    await handleTokenMoved(w.tokens.get("mover"), livePayload(6 * G, 5 * G), { ...gm, isAdjacent: () => true }); // injected test: pending entry still recorded
    await handleTurnBoundary({ scene: w.scene }, { round: 2 }, gm);
    expect(w.removed()).toEqual([["eff-target"]]);
  });
  it("a deleted token's entry no longer shifts a document that caught up (forgetArrival)", async () => {
    const w = world({ mover: [2, 5], target: [3, 5] });
    await handleTokenMoved(w.tokens.get("mover"), livePayload(6 * G, 5 * G), { ...gm, isAdjacent: () => true }); // recorded, nothing removed
    forgetArrival("mover");
    await handleTurnBoundary({ scene: w.scene }, { round: 2 }, gm);
    expect(w.removed()).toEqual([]);
  });
  it("registers the destination from the real updateToken hook", async () => {
    const on = vi.fn();
    registerTroopDefenceHooks({ on }, gm);
    const w = world({ mover: [2, 5], target: [3, 5] });
    await on.mock.calls.find(([n]) => n === "updateToken")[1](w.tokens.get("mover"), livePayload(6 * G, 5 * G));
    expect(w.removed()).toEqual([["eff-target"]]);
  });
});
