import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyWard, wardEffectsOf, recheckWards, onWardTokenUpdated, onWardTokenDeleted, onWardItemChange, clearWardArrivals } from "../scripts/devoted-guardian.mjs";

// #2586: a ward was kept after the guardian strode away. Live (v14.371 world, v0.134.354): the updateToken for a stride fires ONCE, at the start of the
// move, with `{ x, _movementHistory, _id }` and the token DOCUMENT still holds the OLD position until the movement animation lands (no later updateToken
// follows), so the deferred recheck judged the guardian at the square it had already left. These tests give the document the stale position and the
// payload the captured shape, and run the real hook through the real recheckWards.
const REAL = JSON.parse(readFileSync(new URL("./fixtures/devoted-guardian-real.json", import.meta.url), "utf8"));
const GRID = 100;
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });

/** Guardian "tg" and ward "tw" on a row (y = 11 squares); `at` gives each document's x in squares. */
function world(at = { tg: 3, tw: 4 }) {
  const shield = { id: "shield1", name: "Tower Shield", type: "shield", system: structuredClone(REAL.towerShield.system), isRaised: true, isBroken: false, isDestroyed: false };
  const actor = (id, name) => {
    const items = [];
    const a = {
      id, name, items: collection(items), _items: items, heldShield: null,
      createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => { const it = { ...d, id: `e${items.length}`, type: "effect", parent: a }; items.push(it); return it; })),
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id2 of ids) { const i = items.findIndex((x) => x.id === id2); if (i >= 0) items.splice(i, 1); } return []; }),
    };
    return a;
  };
  const guardianActor = actor("ag", "zz Guard");
  Object.defineProperty(guardianActor, "heldShield", { get: () => shield });
  const wardActor = actor("aw", "zz Ally");
  const scene = { id: "s1", grid: { size: GRID } };
  const tok = (id, sq, a) => ({ id, x: sq * GRID, y: 11 * GRID, width: 1, height: 1, actor: a, parent: scene });
  const tokens = [tok("tg", at.tg, guardianActor), tok("tw", at.tw, wardActor)];
  scene.tokens = collection(tokens);
  const combatants = collection([{ id: "cg", tokenId: "tg" }, { id: "cw", tokenId: "tw" }]);
  const combat = { id: "k1", scene, combatants };
  return { scene, tokens, guardianActor, wardActor, combat, post: vi.fn() };
}
async function guarded(w) {
  const gc = { id: "cg", name: "zz Guard", tokenId: "tg", actor: w.guardianActor };
  const wc = { id: "cw", name: "zz Ally", tokenId: "tw", actor: w.wardActor };
  expect((await applyWard({ scene: w.scene }, gc, wc, { post: vi.fn() })).applied).toBe(true);
}
const run = (w, over = {}) => {
  const actors = [w.guardianActor, w.wardActor];
  return recheckWards(w.scene, { post: w.post, combats: () => [w.combat], worldActors: actors, getActor: (id) => actors.find((a) => a.id === id) ?? null, ...over });
};
/** The real hook, deferring immediately into the real recheckWards. */
const hook = async (w, tokenDoc, changes, over = {}) => {
  let deferred;
  await onWardTokenUpdated(tokenDoc, changes, { isGm: () => true, defer: (fn) => { deferred = fn(); }, recheck: (scene, opts) => run(w, opts), ...over });
  await deferred; // the hook does not await its deferred recheck; the test does
};
const waypoint = (sq, extra = {}) => ({ x: sq * GRID, y: 11 * GRID, elevation: 0, level: "defaultLevel0000", action: "walk", snapped: true, explicit: false, checkpoint: false, intermediate: true, userId: "u1", movementId: "m3", subpathId: "s", cost: 1, ...extra });
const older = [waypoint(8, { movementId: "m1", checkpoint: true }), waypoint(5, { movementId: "m2", checkpoint: true })];
/** The payload captured live for a 3-square stride from x=3 to x=0: x only, no y, the history carrying older entries first. */
const stride = () => ({
  x: 0 * GRID,
  _movementHistory: [...older, waypoint(3, { intermediate: false, checkpoint: true }), waypoint(2), waypoint(1), waypoint(0, { intermediate: false, explicit: true, checkpoint: true })],
  _id: "tg",
});

beforeEach(() => clearWardArrivals());

describe("the ward ends when the guardian's move lands out of reach, whatever the document still holds (#2586)", () => {
  it("the captured stride payload with the document still at the OLD x ends the ward and posts one card", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    w.tokens[1].x = 4 * GRID; // the ward stays; the guardian doc stays at x=3 (stale) while the payload says x=0
    await hook(w, w.tokens[0], stride());
    expect(wardEffectsOf(w.scene)).toEqual([]);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(w.post.mock.calls[0][0]).toMatch(/adjacent/);
  });

  it("a `_movementHistory`-only destination (no x/y: a y-only move that carries history) is read from its last waypoint", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    const far = waypoint(0, { y: 20 * GRID });
    await hook(w, w.tokens[0], { y: 20 * GRID, _movementHistory: [...older, far], _id: "tg" });
    expect(w.wardActor._items).toHaveLength(0);
  });

  it("an axis the payload lacks comes from the last `_movementHistory` waypoint, not the stale document", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { elevation: 5, _movementHistory: [...older, waypoint(0)] });
    expect(w.wardActor._items).toHaveLength(0);
  });

  it("a `_movement`-only payload (no x/y) takes the destination from `_movement`", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { _movement: { u1: { origin: { x: 3 * GRID, y: 11 * GRID }, destination: { x: 0, y: 11 * GRID }, waypoints: [], method: "keyboard" } } });
    expect(w.wardActor._items).toHaveLength(0);
  });

  it("a `_movement`-only payload whose waypoints are the only position falls back to the last waypoint", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { _movement: { u1: { waypoints: [waypoint(2), waypoint(0)], method: "dragging" } } });
    expect(w.wardActor._items).toHaveLength(0);
  });

  it("a y-only payload keeps the document's x for the axis it does not carry", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { y: 14 * GRID });
    expect(w.wardActor._items).toHaveLength(0);
  });

  it("a stride that ends still adjacent keeps the ward", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { x: 3 * GRID, y: 12 * GRID, _movementHistory: [waypoint(3, { y: 12 * GRID })] });
    expect(w.wardActor._items).toHaveLength(1);
    expect(w.post).not.toHaveBeenCalled();
  });
});

describe("a stride TOWARD the ward does not end it while the document is still at the far position", () => {
  it("the guardian's document is stale-far, the destination adjacent: the ward stays", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    w.tokens[0].x = -5 * GRID; // stale far document position (the move has not landed)
    await hook(w, w.tokens[0], { x: 3 * GRID, _movementHistory: [waypoint(3)], _id: "tg" });
    expect(w.wardActor._items).toHaveLength(1);
    expect(w.post).not.toHaveBeenCalled();
  });
});

describe("pending arrivals: a recheck from another event uses the destination until the document lands", () => {
  it("a shield event during the animation does not judge the token at its stale position, and the entry drops once the document lands", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    w.tokens[0].x = -5 * GRID; // stale far
    await hook(w, w.tokens[0], { x: 3 * GRID }, { defer: () => {} }); // the hook's own recheck has not run yet
    await onWardItemChange({ type: "shield" }, {}, { isGm: () => true, defer: (fn) => fn(), recheck: (scene, opts) => run(w, opts), scenesWithWards: () => [w.scene] });
    expect(w.wardActor._items).toHaveLength(1); // the other event used the pending destination
    w.tokens[0].x = 3 * GRID; // the move lands
    await run(w);
    expect(w.wardActor._items).toHaveLength(1);
    w.tokens[0].x = -5 * GRID; // a later, unrelated position (no payload): judged on the document, not the dropped entry
    await run(w);
    expect(w.wardActor._items).toHaveLength(0);
  });

  it("a newer payload for the token replaces the older destination", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { x: 0 }, { defer: () => {} }); // far, never lands
    await hook(w, w.tokens[0], { x: 3 * GRID }, { defer: () => {} }); // replaced: adjacent
    await run(w);
    expect(w.wardActor._items).toHaveLength(1);
  });

  it("two tokens moving together (ward follows the guardian) are each judged at their destination", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { x: 0 }, { defer: () => {} });
    await hook(w, w.tokens[1], { x: 1 * GRID }, { defer: () => {} });
    await run(w); // both docs stale (3 and 4), destinations 0 and 1: adjacent
    expect(w.wardActor._items).toHaveLength(1);
  });

  it("a deleted token's pending entry is cleared", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { x: 0 }, { defer: () => {} });
    await onWardTokenDeleted(w.tokens[0], { isGm: () => true, defer: () => {}, recheck: vi.fn() });
    await run(w); // the token is still in the fake scene; with the entry cleared the stale doc (adjacent) holds
    expect(w.wardActor._items).toHaveLength(1);
  });

  it("an explicit `arrivals` option overlays plain positions", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await run(w, { arrivals: { tg: { x: 0 } } });
    expect(w.wardActor._items).toHaveLength(0);
  });

  it("a non-GM client records nothing", async () => {
    const w = world({ tg: 3, tw: 4 }); await guarded(w);
    await hook(w, w.tokens[0], { x: 0 }, { isGm: () => false });
    await run(w);
    expect(w.wardActor._items).toHaveLength(1);
  });
});
