import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { makeDuel } from "../scripts/fated-duel.mjs";

// #2175: scripts/module.mjs registers the Fated Duel hooks through safeRegister. Drives the real module.mjs top-level evaluation with a recording Hooks (as
// module-load-safety.test.mjs) and then runs every registered handler against a duel on the active combat, so removing the one registration line fails here.
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
function stubFoundry() {
  const hooks = { on: {}, once: {} };
  globalThis.Hooks = { on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1), once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1), callAll: () => {}, call: () => {} };
  delete globalThis.game;
  globalThis.foundry = {
    applications: { api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} }, apps: {}, ux: {}, sheets: {}, instances: new Map() },
    utils: {}, data: { fields: {} }, documents: {},
  };
  return hooks;
}
const mkActor = (id) => ({ id, name: id, system: { attributes: { hp: { value: 50, max: 100 } } }, update: vi.fn(async () => {}), getCondition: () => null, increaseCondition: vi.fn(async () => {}) });
function liveGame() {
  const [aa, ab] = [mkActor("aa"), mkActor("ab")];
  const mk = (id, actor, gx) => ({ id, name: id, actorId: actor.id, tokenId: `tok-${id}`, actor, isDefeated: false, token: { id: `tok-${id}`, x: gx * G, y: 5 * G, width: 1, height: 1 } });
  const members = [mk("ca", aa, 5), mk("cb", ab, 8)];
  const flags = { fatedDuels: [makeDuel({ a: { id: "ca", actorId: "aa" }, b: { id: "cb", actorId: "ab" }, now: 1000, id: "d1" })] };
  const combat = {
    id: "k", combatants: Object.assign(new Map(members.map((m) => [m.id, m])), { find: (f) => members.find(f), filter: (f) => members.filter(f), [Symbol.iterator]: () => members[Symbol.iterator]() }),
    scene: { grid: { size: G, distance: 5 } }, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }),
  };
  globalThis.game = { combat, user: { id: "u1" }, users: { activeGM: { isSelf: true } }, messages: { contents: [] }, time: { worldTime: 1000 } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  return { aa, ab, combat };
}

describe("module.mjs registers the Fated Duel hooks (#2175)", () => {
  let hooks;
  beforeEach(() => { vi.resetModules(); hooks = stubFoundry(); });
  afterEach(() => { for (const k of ["Hooks", "game", "foundry", "ChatMessage"]) delete globalThis[k]; vi.restoreAllMocks(); });

  it("cancels a duelist's move beyond 30 feet through a registered preUpdateToken handler", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await import("../scripts/module.mjs");
    liveGame();
    const doc = { id: "tok-ca", x: 5 * G, y: 5 * G, width: 1, height: 1 };
    const results = hooks.on.preUpdateToken.map((fn) => { try { return fn(doc, { x: 1 * G }, {}, "u1"); } catch { return undefined; } });
    expect(results).toContain(false);
  }, 60_000);

  it("reverts a third party's damage through the registered preUpdateActor and updateActor handlers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await import("../scripts/module.mjs");
    const { aa } = liveGame();
    const { noteDamageSource } = await import("../scripts/npc-trigger-abilities.mjs");
    const options = {};
    const changes = { system: { attributes: { hp: { value: 30 } } } };
    for (const fn of hooks.on.preUpdateActor) { try { fn(aa, changes, options); } catch { /* the other handlers need more of the world */ } }
    aa.system.attributes.hp.value = 30;
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: [], kind: "save" });
    for (const fn of hooks.on.updateActor) { try { await fn(aa, changes, options); } catch { /* ditto */ } }
    expect(aa.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 50, "system.attributes.hp.temp": 0 }, expect.any(Object));
  }, 60_000);

  it("runs the doom clock from a registered updateWorldTime handler", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await import("../scripts/module.mjs");
    const { aa, ab } = liveGame();
    for (const fn of hooks.on.updateWorldTime ?? []) { try { await fn(1060, 60, {}, "u1"); } catch { /* ditto */ } }
    expect(aa.increaseCondition).toHaveBeenCalled();
    expect(ab.increaseCondition).toHaveBeenCalled();
  }, 60_000);
});
