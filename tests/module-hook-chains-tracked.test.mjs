import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// #4370: module.mjs's updateActor, createItem and updateCombatant handlers (the defeat chains) are tracked, so a delayed blast can settle them before the combat ends.
// Drives the real module.mjs registrations; each case gates one handler's own step and checks settleHookChains stays pending until it is released.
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
const KEYS = { updateActor: "autoDefeatZeroHpNpcs", createItem: "maybeResolveCombatForCondition", updateCombatant: "maybeResolveCombatForCombatant" };
describe("module.mjs tracks the defeat-chain hook handlers (#4370)", () => {
  let hooks; let release; let gated;
  beforeEach(() => { vi.resetModules(); hooks = stubFoundry(); gated = new Promise((r) => { release = r; }); });
  afterEach(() => { for (const k of ["Hooks", "game", "foundry"]) delete globalThis[k]; vi.restoreAllMocks(); vi.doUnmock("../scripts/dungeon-combat.mjs"); });
  it.each(Object.entries(KEYS))("%s: a run waiting on %s is still in flight for settleHookChains", async (event, step) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("../scripts/dungeon-combat.mjs", async (importOriginal) => ({
      ...(await importOriginal()),
      handleOstoviteActorUpdate: vi.fn(async () => {}),
      [step]: vi.fn(async () => { await gated; return null; }),
    }));
    await import("../scripts/module.mjs");
    const { settleHookChains } = await import("../scripts/hook-chains.mjs");
    globalThis.game = { users: { activeGM: { isSelf: false } }, combats: { has: () => false, filter: () => [], find: () => undefined, contents: [] }, messages: { contents: [] }, time: { worldTime: 0 } };
    const actor = { id: "a", name: "A", type: "npc", system: { attributes: { hp: { value: 0 } } }, items: [], itemTypes: {} };
    const arg = event === "updateActor" ? [actor, { system: { attributes: { hp: { value: 0 } } } }, {}] : event === "createItem" ? [{ type: "condition", parent: actor, actor, slug: "dead" }] : [{ id: "c", actor, parent: { id: "k" } }, { defeated: true }];
    for (const fn of hooks.on[event] ?? []) { try { void Promise.resolve(fn(...arg)).catch(() => {}); } catch { /* the other handlers need more of the world */ } }
    let settled = false;
    const waiting = settleHookChains().then(() => { settled = true; });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(settled).toBe(false);
    release(); await waiting;
    expect(settled).toBe(true);
  }, 60_000);
});
