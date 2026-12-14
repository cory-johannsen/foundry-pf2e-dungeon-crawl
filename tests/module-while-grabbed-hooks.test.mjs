import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// #2371: scripts/module.mjs registers the while-grabbed deleteItem listener through safeRegister. Drives the real module.mjs top-level evaluation with a
// recording Hooks (as module-fated-duel-hooks.test.mjs) and fires every registered deleteItem handler with a Grabbed condition item, so removing the one
// registration line fails here. Written AFTER the implementation (the per-hunk revert pass showed it unguarded).
const MODULE = "pf2e-dungeon-crawl";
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

describe("module.mjs registers the while-grabbed hook (#2371)", () => {
  let hooks;
  beforeEach(() => { vi.resetModules(); hooks = stubFoundry(); });
  afterEach(() => { for (const k of ["Hooks", "game", "foundry", "ChatMessage"]) delete globalThis[k]; vi.restoreAllMocks(); });

  it("a released creature loses its whileGrabbed effects through the registered deleteItem handlers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await import("../scripts/module.mjs");
    globalThis.game = { users: { activeGM: { isSelf: true } }, messages: { contents: [] }, time: { worldTime: 1000 } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    const blind = { id: "blind", type: "effect", name: "blind", flags: { [MODULE]: { saveOutcome: { kind: "smotheringBlind", whileGrabbed: true } } }, system: {} };
    const actor = { id: "a", name: "Mara", itemTypes: { effect: [blind] }, getCondition: () => null, deleteEmbeddedDocuments: vi.fn(async () => {}) };
    const item = { type: "condition", slug: "grabbed", actor, parent: actor, id: "cond" };
    for (const fn of hooks.on.deleteItem ?? []) { try { await fn(item); } catch { /* the other deleteItem handlers need more of the world */ } }
    await new Promise((r) => setTimeout(r, 20));
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["blind"]);
  }, 60_000);
});
