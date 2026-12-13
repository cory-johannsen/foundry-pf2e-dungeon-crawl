import { describe, it, expect, vi, afterEach } from "vitest";

// #2271: module.mjs registers the Blindheim's entry check on `updateToken` (one line: registerBlindheimLightHook(Hooks, BLINDHEIM_CORE)), at load,
// and the handler acts only on the active GM's client (the hook fires on every client). Same load-time stub as tests/module-load-safety.test.mjs.
function stubFoundry() {
  const hooks = { on: {}, once: {} };
  globalThis.Hooks = {
    on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1),
    once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1),
    callAll: () => {},
    call: () => {},
  };
  delete globalThis.game;
  globalThis.foundry = {
    applications: {
      api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} },
      apps: {}, ux: {}, sheets: {}, instances: new Map(),
    },
    utils: {}, data: { fields: {} }, documents: {},
  };
  return hooks;
}

describe("module.mjs Blindheim light hook (#2271)", () => {
  afterEach(() => {
    for (const k of ["Hooks", "game", "foundry", "fetch"]) delete globalThis[k];
    vi.restoreAllMocks();
  });

  it("registers exactly one updateToken entry check at load, which does nothing (and reads no table) off the active GM client or for a non-move", async () => {
    vi.resetModules();
    const hooks = stubFoundry();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await import("../scripts/module.mjs");
    const entry = (hooks.on.updateToken ?? []).filter((fn) => fn.name === "blindheimLightEntry");
    expect(entry).toHaveLength(1);
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    const lit = { id: "b", actor: null, flags: { "pf2e-dungeon-crawl": { blindheimLight: { on: true } } } };
    const mover = { id: "m", parent: { tokens: [lit, { id: "m" }], grid: { size: 100, distance: 5 } } };
    // not the active GM: nothing (the first gate after "was it a move")
    globalThis.game = { users: { activeGM: { isSelf: false } } };
    await entry[0](mover, { x: 100 });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    // the active GM, but the change is not a move: nothing
    globalThis.game = { users: { activeGM: { isSelf: true } } };
    await entry[0](mover, { light: { bright: 5 } });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    // the active GM and a move with a lit blindheim on the scene: the table is read
    await entry[0](mover, { x: 100 });
    expect(globalThis.fetch).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1); // the stubbed 404 for the table is logged, nothing else
  }, 60_000);
});
