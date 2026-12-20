import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  WARD_EFFECT_SLUG, applyWard, wardEffectsOf, recheckWards, registerDevotedGuardianHooks, registerDevotedGuardianSocket, onWardItemChange, onWardTokenUpdated,
  onWardTokenDeleted, onWardCombatantDeleted, onWardCombatDeleted,
} from "../scripts/devoted-guardian.mjs";

// #2586 Task 3: keeping the ward effect in step. Live shapes: scene.tokens and actor.items are Collections (iterating gives values), heldShield is a
// prepared item with isRaised/isBroken getters that read the actor's current state, effect flags live on the item document, and a ward effect that
// one guardian made is found again by the flag, never by name.
const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/devoted-guardian-real.json", import.meta.url), "utf8"));
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });

function world() {
  const st = { raised: true, broken: false, held: true, shieldId: "shield1" };
  const shield = {
    get id() { return st.shieldId; }, name: "Tower Shield", type: "shield", system: structuredClone(REAL.towerShield.system),
    get isRaised() { return st.raised; }, get isBroken() { return st.broken; }, get isDestroyed() { return false; },
  };
  const actor = (id, name) => {
    const items = [];
    const a = {
      id, name, items: collection(items), _items: items, heldShield: null,
      createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => { const it = { ...d, id: `e${items.length}`, type: "effect", parent: a }; items.push(it); return it; })),
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id2 of ids) { const i = items.findIndex((x) => x.id === id2); if (i >= 0) items.splice(i, 1); } return []; }),
    };
    return a;
  };
  const guardianActor = actor("ag", "Herman");
  Object.defineProperty(guardianActor, "heldShield", { get: () => (st.held ? shield : null) });
  const wardActor = actor("aw", "Ally");
  const otherActor = actor("ao", "Bo");
  const tok = (id, x, a) => ({ id, x, y: 0, width: 1, height: 1, actor: a });
  const tokens = [tok("tg", 0, guardianActor), tok("tw", 100, wardActor), tok("to", -100, otherActor)];
  const scene = { id: "s1", grid: { size: 100 }, tokens: collection(tokens) };
  const combatant = (id, tokenId) => ({ id, tokenId });
  const combat = { id: "k1", scene, combatants: collection([combatant("cg", "tg"), combatant("cw", "tw"), combatant("co", "to")]) };
  const post = vi.fn();
  return { st, scene, tokens, guardianActor, wardActor, otherActor, combat, post, combats: () => [combat] };
}
async function guarded(w) {
  const gc = { id: "cg", name: "Herman", tokenId: "tg", actor: w.guardianActor };
  const wc = { id: "cw", name: "Ally", tokenId: "tw", actor: w.wardActor };
  const res = await applyWard({ scene: w.scene }, gc, wc, { post: vi.fn() });
  expect(res.applied).toBe(true);
}
// worldActors / getActor stand for game.actors (linked actors live there, whether or not a token of them is on the scene).
const run = (w, over = {}) => {
  const actors = [w.guardianActor, w.wardActor, w.otherActor];
  return recheckWards(w.scene, { post: w.post, combats: w.combats, worldActors: actors, getActor: (id) => actors.find((a) => a.id === id) ?? null, ...over });
};

describe("recheckWards", () => {
  it("keeps the effect while the shield is raised, the ward adjacent and both are in the combat", async () => {
    const w = world(); await guarded(w);
    await run(w);
    expect(w.wardActor._items).toHaveLength(1);
    expect(w.post).not.toHaveBeenCalled();
  });

  const cases = [
    ["the shield is lowered", (w) => { w.st.raised = false; }, /lowered/],
    ["the shield is broken", (w) => { w.st.broken = true; }, /broken/],
    ["the shield is unequipped", (w) => { w.st.held = false; }, /no longer held|shield/],
    ["another shield is now held", (w) => { w.st.shieldId = "shield2"; }, /no longer held|shield/],
    ["the ward steps away", (w) => { w.tokens[1].x = 300; }, /adjacent/],
    ["the guardian steps away", (w) => { w.tokens[0].x = -300; }, /adjacent/],
    ["the ward's token is deleted", (w) => { w.scene.tokens = collection(w.tokens.filter((t) => t.id !== "tw")); w.scene.tokens.get = (id) => w.tokens.find((t) => t.id === id && t.id !== "tw"); }, /left the scene/],
    ["the guardian's token is deleted", (w) => { w.scene.tokens = collection(w.tokens.filter((t) => t.id !== "tg")); }, /left the scene/],
  ];
  it.each(cases)("removes the effect and posts one card with the reason when %s", async (_n, change, reason) => {
    const w = world(); await guarded(w);
    change(w);
    await run(w);
    expect(wardEffectsOf(w.scene)).toEqual([]);
    expect(w.wardActor._items).toHaveLength(0);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(w.post.mock.calls[0][0]).toMatch(reason);
  });

  it.each([
    ["no combat is left on the scene", { combats: () => [] }],
    ["the ward has left the combat", { goneCombatantIds: ["cw"] }],
    ["the guardian has left the combat", { goneCombatantIds: ["cg"] }],
    ["the combat is being deleted", { excludeCombatId: "k1" }],
  ])("removes the effect with a combat reason when %s", async (_n, over) => {
    const w = world(); await guarded(w);
    await run(w, over);
    expect(w.wardActor._items).toHaveLength(0);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(w.post.mock.calls[0][0]).toMatch(/combat/);
  });

  it("cleans up a ward effect whose guardian actor no longer exists", async () => {
    const w = world(); await guarded(w);
    w.scene.tokens = collection(w.tokens.filter((t) => t.id !== "tg"));
    w.guardianActor.deleted = true;
    await run(w, { getActor: () => null, worldActors: [w.wardActor] });
    expect(w.wardActor._items).toHaveLength(0);
  });

  it("is idempotent: a second run after a removal changes and posts nothing", async () => {
    const w = world(); await guarded(w);
    w.st.raised = false;
    await run(w); await run(w);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(w.wardActor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("only removes the guardian whose condition failed", async () => {
    const w = world(); await guarded(w);
    const other = { name: "Bo", tokenId: "to", actor: w.otherActor };
    const keepActor = w.otherActor; // a second guardian's ward effect, healthy
    keepActor.items = collection([{ id: "x1", type: "effect", parent: keepActor, flags: { [MODULE]: { devotedGuardian: { guardianActorId: "ag2", guardianTokenId: "tg2", shieldId: "s2" } } } }]);
    const g2 = { id: "ag2", name: "G2", heldShield: { id: "s2", isRaised: true, isBroken: false, isDestroyed: false } };
    const t2 = { id: "tg2", x: -200, y: 0, width: 1, height: 1, actor: g2 };
    w.tokens.push(t2); w.scene.tokens = collection(w.tokens);
    w.combat.combatants = collection([...w.combat.combatants, { id: "cg2", tokenId: "tg2" }]);
    w.st.raised = false; // only Herman's shield dropped
    await run(w);
    expect(w.wardActor._items).toHaveLength(0);
    expect(keepActor.items.size).toBe(1);
    expect(other).toBeTruthy();
  });

  it("never throws into a hook", async () => {
    const w = world();
    const bad = { get tokens() { throw new Error("scene gone"); } };
    await expect(recheckWards(bad, { post: w.post })).resolves.toBeUndefined();
    await expect(recheckWards(null)).resolves.toBeUndefined();
  });
});

describe("a second use moves the effect", () => {
  it("leaves one ward effect per guardian, on the new ward", async () => {
    const w = world(); await guarded(w);
    const second = { id: "co", name: "Bo", tokenId: "to", actor: w.otherActor };
    const gc = { id: "cg", name: "Herman", tokenId: "tg", actor: w.guardianActor };
    await applyWard({ scene: w.scene }, gc, second, { post: vi.fn() });
    expect(w.wardActor._items).toHaveLength(0);
    expect(w.otherActor._items).toHaveLength(1);
    expect(wardEffectsOf(w.scene)).toHaveLength(1);
    await run(w);
    expect(w.otherActor._items).toHaveLength(1);
  });
});

describe("hook handlers (active GM client only)", () => {
  const deps = (over = {}) => ({ isGm: () => true, defer: (fn) => fn(), recheck: vi.fn(async () => {}), scenesWithWards: () => [{ id: "s1" }], ...over });
  const shield = (over = {}) => ({ type: "shield", ...over });
  it("a shield update or delete, or the Raise a Shield effect going, rechecks every scene with wards", async () => {
    const d = deps();
    await onWardItemChange(shield(), { deleted: false }, d);
    await onWardItemChange({ type: "effect", slug: "raise-a-shield" }, { deleted: true }, d);
    expect(d.recheck).toHaveBeenCalledTimes(2);
    expect(d.recheck.mock.calls[0][0]).toEqual({ id: "s1" });
  });
  it("ignores other items and does nothing on a non-GM client", async () => {
    const d = deps();
    await onWardItemChange({ type: "weapon" }, {}, d);
    await onWardItemChange({ type: "effect", slug: "frightened" }, {}, d);
    expect(d.recheck).not.toHaveBeenCalled();
    const p = deps({ isGm: () => false });
    await onWardItemChange(shield(), {}, p);
    expect(p.recheck).not.toHaveBeenCalled();
  });
  it("a token position or size change rechecks its scene; other token changes do not", async () => {
    const d = deps();
    const tokenDoc = { parent: { id: "s1" } };
    await onWardTokenUpdated(tokenDoc, { x: 200 }, d);
    await onWardTokenUpdated(tokenDoc, { y: 100 }, d);
    await onWardTokenUpdated(tokenDoc, { name: "x" }, d);
    expect(d.recheck).toHaveBeenCalledTimes(2);
  });
  // #2586 live miss: a v14 move may carry only `_movement` (no top-level x/y; see placement.mjs isPositionChange, #87) or only elevation.
  it("a v14 move whose payload carries only `_movement`, or only elevation, rechecks its scene (#2586)", async () => {
    const d = deps();
    const tokenDoc = { parent: { id: "s1" } };
    await onWardTokenUpdated(tokenDoc, { _movement: { u1: { origin: { x: 700, y: 500 }, destination: { x: 800, y: 400 }, waypoints: [], method: "dragging" } } }, d);
    await onWardTokenUpdated(tokenDoc, { elevation: 5 }, d);
    await onWardTokenUpdated(tokenDoc, { width: 2 }, d);
    await onWardTokenUpdated(tokenDoc, { height: 2 }, d);
    expect(d.recheck).toHaveBeenCalledTimes(4);
  });
  it("a changes object with no position key at all (a rename, a `_movementHistory`-free flag write) does not recheck", async () => {
    const d = deps();
    await onWardTokenUpdated({ parent: { id: "s1" } }, { flags: { x: 1 }, name: "n" }, d);
    expect(d.recheck).not.toHaveBeenCalled();
  });
  it("a deleted token, a deleted combatant and a deleted combat recheck with what has gone", async () => {
    const d = deps();
    await onWardTokenDeleted({ parent: { id: "s1" } }, d);
    await onWardCombatantDeleted({ id: "cw", combat: { scene: { id: "s1" } } }, d);
    await onWardCombatDeleted({ id: "k1", scene: { id: "s1" } }, d);
    expect(d.recheck).toHaveBeenCalledTimes(3);
    expect(d.recheck.mock.calls[1][1]).toMatchObject({ goneCombatantIds: ["cw"] });
    expect(d.recheck.mock.calls[2][1]).toMatchObject({ excludeCombatId: "k1" });
  });
});

describe("registerDevotedGuardianHooks", () => {
  it("registers the card hook and the six re-check hooks, and never touches the socket or `ready` (#2642)", () => {
    const seen = [];
    const hooks = { on: vi.fn((n) => seen.push(n)), once: vi.fn((n) => seen.push(`once:${n}`)) };
    globalThis.game = undefined; // game.socket does not exist at module load
    registerDevotedGuardianHooks(hooks, { isModuleCombat: () => true });
    expect([...seen].sort()).toEqual(
      ["createChatMessage", "deleteCombat", "deleteCombatant", "deleteItem", "deleteToken", "updateItem", "updateToken"].sort(),
    );
    delete globalThis.game;
  });
});

describe("registerDevotedGuardianSocket (#2642: registered from module.mjs at ready)", () => {
  it("registers the relay receiver once on the module channel", () => {
    const socket = { on: vi.fn() };
    registerDevotedGuardianSocket(socket);
    expect(socket.on).toHaveBeenCalledTimes(1);
    expect(socket.on.mock.calls[0][0]).toBe(`module.${MODULE}`);
  });

  it("logs an error instead of silently skipping when game.socket is missing", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    registerDevotedGuardianSocket(undefined);
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
