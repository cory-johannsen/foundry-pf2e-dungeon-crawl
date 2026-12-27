import { describe, it, expect, vi, beforeEach } from "vitest";
import { followHost, handleHostTokenDeleted, handleHostDefeated, clearBondOfGoneHost, registerBondHooks } from "../scripts/bond-lifecycle.mjs";

// #2011: the bonded guardian's token follows its host (updateToken), and a deleted or defeated host frees it. Fixtures are
// the LIVE shapes: a scene.tokens Collection (get / contents / iterator) of TokenDocuments with a plain `hidden` boolean and
// pixel x/y, the bond a plain-object actor flag behind getFlag, updateToken's `changes` carrying x and/or y (or a
// `_movement` payload), and an updateCombatant `changes.defeated === true`.
const MODULE = "pf2e-dungeon-crawl";
const G = 100;

beforeEach(() => {
  globalThis.game = { users: { activeGM: { isSelf: true } }, user: { isGM: true } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

function makeToken(scene, id, gx, gy, { hidden = false, bond = null, size = 1 } = {}) {
  const flags = bond ? { bond } : {};
  const token = {
    id, name: id, x: gx * G, y: gy * G, width: size, height: size, hidden, elevation: 0, parent: scene,
    actor: { getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), unsetFlag: vi.fn(async (m, k) => { if (m === MODULE) delete flags[k]; }), flags },
  };
  token.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); });
  token.update = vi.fn(async function (changes) { Object.assign(this, changes); });
  return token;
}

/** A scene whose tokens is a Collection-like; `add` puts a token on it. */
function makeScene() {
  const map = new Map();
  const scene = { id: "scene1", grid: { size: G, distance: 5 }, tokens: { get: (id) => map.get(id) ?? null, get contents() { return [...map.values()]; }, [Symbol.iterator]: () => map.values() } };
  scene.add = (id, gx, gy, opts) => { const t = makeToken(scene, id, gx, gy, opts); map.set(id, t); return t; };
  scene.remove = (id) => map.delete(id);
  return scene;
}
const bondedTo = (hostTokenId, state = "bonded") => ({ hostTokenId, state });
const at = (t) => [t.x / G, t.y / G];

describe("followHost", () => {
  it("moves a hidden bonded guardian to the host's new x/y on a Stride, with a displace move (the live path)", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 2, 2, { hidden: true, bond: bondedTo("host") });
    Object.assign(host, { x: 5 * G, y: 4 * G });
    await followHost(host, { x: 5 * G, y: 4 * G });
    expect(g.move).toHaveBeenCalledWith({ x: 5 * G, y: 4 * G, action: "displace" }, { pf2edcScripted: true });
    expect(at(g)).toEqual([5, 4]);
    expect(g.hidden).toBe(true);
  });
  it("follows a teleport and a push the same way (the hook is the same; the scripted marker changes nothing), and a one-axis change reads the other axis from the document", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    Object.assign(host, { x: 9 * G, y: 4 * G });
    await followHost(host, { x: 9 * G }, { pf2edcScripted: true }, "user1");
    expect(at(g)).toEqual([9, 4]);
    Object.assign(host, { y: 7 * G });
    await followHost(host, { y: 7 * G });
    expect(at(g)).toEqual([9, 7]);
  });
  it("follows a move that only carries a _movement payload (v14's movement pipeline), reading the committed position", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    Object.assign(host, { x: 6 * G, y: 5 * G });
    await followHost(host, { _movement: { host: { origin: { x: 400, y: 400 }, destination: { x: 600, y: 500 }, method: "keyboard" } } });
    expect(at(g)).toEqual([6, 5]);
  });
  it("falls back to a marked update when the guardian token has no move()", async () => {
    const scene = makeScene();
    const host = scene.add("host", 1, 1);
    const g = scene.add("g", 1, 1, { hidden: true, bond: bondedTo("host") });
    delete g.move;
    Object.assign(host, { x: 3 * G, y: 1 * G });
    await followHost(host, { x: 3 * G });
    expect(g.update).toHaveBeenCalledWith({ x: 3 * G, y: 1 * G }, { pf2edcScripted: true });
  });
  it("moves nothing for a change that is not a move (a name, an elevation, hidden)", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 2, 2, { hidden: true, bond: bondedTo("host") }); // off the host's square, so a wrongly-run follow would show
    for (const changes of [{ name: "Bob" }, { elevation: 10 }, { hidden: true }, {}, null, undefined]) await followHost(host, changes);
    expect(g.move).not.toHaveBeenCalled();
    expect(g.update).not.toHaveBeenCalled();
  });
  it("does not move a free guardian, or one bonded to a different host", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    scene.add("other", 8, 8);
    const free = scene.add("free", 2, 2, { bond: bondedTo("host", "free") });
    const elsewhere = scene.add("elsewhere", 6, 6, { hidden: true, bond: bondedTo("other") });
    const plain = scene.add("plain", 7, 7);
    Object.assign(host, { x: 5 * G });
    await followHost(host, { x: 5 * G });
    for (const t of [free, elsewhere, plain]) expect(t.move, t.id).not.toHaveBeenCalled();
  });
  it("moves two guardians bonded to one host", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const a = scene.add("a", 4, 4, { hidden: true, bond: bondedTo("host") });
    const b = scene.add("b", 4, 4, { hidden: true, bond: bondedTo("host") });
    Object.assign(host, { x: 5 * G, y: 5 * G });
    await followHost(host, { x: 5 * G, y: 5 * G });
    expect([at(a), at(b)]).toEqual([[5, 5], [5, 5]]);
  });
  it("a guardian already on the host's square is left alone", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    await followHost(host, { x: 4 * G });
    expect(g.move).not.toHaveBeenCalled();
  });
  it("the guardian's own update does not re-trigger anything, even when its move fires the hook again (no loop)", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    const calls = [];
    g.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); calls.push("move"); await followHost(this, { x, y }); });
    Object.assign(host, { x: 5 * G });
    await followHost(host, { x: 5 * G });
    expect(calls).toEqual(["move"]);
    expect(host.move).not.toHaveBeenCalled();
  });
  it("does nothing on a client that is not the active GM (and with no GM flag at all)", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    Object.assign(host, { x: 5 * G });
    globalThis.game = { users: { activeGM: { isSelf: false } }, user: { isGM: true } };
    await followHost(host, { x: 5 * G });
    globalThis.game = { user: { isGM: false } };
    await followHost(host, { x: 5 * G });
    expect(g.move).not.toHaveBeenCalled();
  });
  it("a guardian whose move throws does not stop the other, and nothing is thrown", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const a = scene.add("a", 4, 4, { hidden: true, bond: bondedTo("host") });
    const b = scene.add("b", 4, 4, { hidden: true, bond: bondedTo("host") });
    a.move = vi.fn(async () => { throw new Error("collision"); });
    Object.assign(host, { x: 5 * G });
    await expect(followHost(host, { x: 5 * G })).resolves.toBeUndefined();
    expect(at(b)).toEqual([5, 4]);
  });
  it("never throws on a token with no scene or no actor", async () => {
    await expect(followHost({ id: "x", x: 0, y: 0, parent: null }, { x: 5 })).resolves.toBeUndefined();
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const t = scene.add("noactor", 1, 1);
    t.actor = null;
    await expect(followHost(host, { x: 500 })).resolves.toBeUndefined();
  });
});

describe("a deleted or defeated host frees the guardian", () => {
  it("a deleted host clears the record and unhides the guardian on the host's last square, once", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    scene.remove("host");
    await handleHostTokenDeleted(host);
    expect(g.actor.flags.bond).toBeUndefined();
    expect(g.hidden).toBe(false);
    expect(at(g)).toEqual([4, 4]);
    g.update.mockClear();
    await handleHostTokenDeleted(host);
    expect(g.update).not.toHaveBeenCalled();
    expect(g.actor.unsetFlag).toHaveBeenCalledTimes(1);
  });
  it("a defeated host frees it the same way; the host token is still on that square, so the guardian lands on the nearest free square, and a second call does nothing", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    scene.add("blocker", 3, 3);
    const combatant = { id: "c-host", token: host, parent: { scene } };
    await handleHostDefeated(combatant, { defeated: true });
    expect(g.actor.flags.bond).toBeUndefined();
    expect(g.hidden).toBe(false);
    const [gx, gy] = at(g);
    expect([gx, gy]).not.toEqual([4, 4]);
    expect([gx, gy]).not.toEqual([3, 3]);
    expect(Math.max(Math.abs(gx - 4), Math.abs(gy - 4))).toBe(1);
    g.update.mockClear();
    g.move.mockClear();
    await handleHostDefeated(combatant, { defeated: true });
    expect(g.update).not.toHaveBeenCalled();
    expect(g.move).not.toHaveBeenCalled();
  });
  it("two simultaneous notices (a defeat and a delete) free it once", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    await Promise.all([handleHostDefeated({ id: "c", token: host }, { defeated: true }), handleHostTokenDeleted(host)]);
    expect(g.actor.unsetFlag).toHaveBeenCalledTimes(1);
    expect(g.hidden).toBe(false);
  });
  it("leaves a deleted host's square to the guardian when nothing else is there, and uses the nearest free one when a visible token took it", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    scene.remove("host");
    scene.add("squatter", 4, 4);
    await handleHostTokenDeleted(host);
    expect(at(g)).not.toEqual([4, 4]);
    expect(g.hidden).toBe(false);
  });
  it("frees every guardian of the host, and leaves a guardian bonded to someone else, or a free one, alone", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    scene.add("other", 9, 9);
    const a = scene.add("a", 4, 4, { hidden: true, bond: bondedTo("host") });
    const b = scene.add("b", 4, 4, { hidden: true, bond: bondedTo("host") });
    const c = scene.add("c", 9, 9, { hidden: true, bond: bondedTo("other") });
    const d = scene.add("d", 1, 1, { bond: bondedTo("host", "free") });
    scene.remove("host");
    await handleHostTokenDeleted(host);
    expect([a.hidden, b.hidden]).toEqual([false, false]);
    expect(c.hidden).toBe(true);
    expect(c.actor.flags.bond).toBeDefined();
    expect(d.actor.unsetFlag).not.toHaveBeenCalled();
  });
  it("a combatant update that is not a defeat, a combatant with no token, or a non-GM client does nothing", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    await handleHostDefeated({ id: "c", token: host }, { defeated: false });
    await handleHostDefeated({ id: "c", token: host }, { initiative: 5 });
    await handleHostDefeated({ id: "c", token: null }, { defeated: true });
    await handleHostDefeated(null, { defeated: true });
    globalThis.game = { users: { activeGM: { isSelf: false } }, user: { isGM: true } };
    await handleHostDefeated({ id: "c", token: host }, { defeated: true });
    await handleHostTokenDeleted(host);
    expect(g.actor.unsetFlag).not.toHaveBeenCalled();
    expect(g.hidden).toBe(true);
  });
  it("one guardian failing to be freed does not stop the other", async () => {
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const a = scene.add("a", 4, 4, { hidden: true, bond: bondedTo("host") });
    const b = scene.add("b", 4, 4, { hidden: true, bond: bondedTo("host") });
    a.update = vi.fn(async () => { throw new Error("no permission"); });
    scene.remove("host");
    await expect(handleHostTokenDeleted(host)).resolves.toBeUndefined();
    expect(b.hidden).toBe(false);
  });
  it("clearBondOfGoneHost is the shared core (a host token id and a scene)", async () => {
    const scene = makeScene();
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    await clearBondOfGoneHost(scene, "host");
    expect(g.hidden).toBe(false);
    expect(g.actor.flags.bond).toBeUndefined();
  });
});

describe("registerBondHooks", () => {
  it("registers updateToken, deleteToken and updateCombatant (and the #2359 Share Life pair) and the #2360 guardian-defense hooks, each wired to its handler", async () => {
    const registered = {};
    registerBondHooks({ on: (name, fn) => { (registered[name] ??= []).push(fn); } });
    expect(Object.keys(registered).sort()).toEqual(["createItem", "createMeasuredTemplate", "createRegion", "deleteCombatant", "deleteItem", "deleteToken", "preUpdateActor", "updateActor", "updateCombatant", "updateItem", "updateToken"]);
    const scene = makeScene();
    const host = scene.add("host", 4, 4);
    const g = scene.add("g", 4, 4, { hidden: true, bond: bondedTo("host") });
    Object.assign(host, { x: 6 * G });
    await registered.updateToken[0](host, { x: 6 * G }, {}, "u1");
    expect(at(g)).toEqual([6, 4]);
    await registered.updateCombatant[0]({ id: "c", token: host }, { defeated: true });
    expect(g.hidden).toBe(false);
    const g2 = scene.add("g2", 6, 4, { hidden: true, bond: bondedTo("host") });
    scene.remove("host");
    await registered.deleteToken[0](host);
    expect(g2.hidden).toBe(false);
  });
});
