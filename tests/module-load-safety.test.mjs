import { safeRegister } from "../scripts/safe-register.mjs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// #1568: module.mjs top-level evaluation runs before `init`, when `game.socket`
// (and most of `game`) does not exist. Nothing registered at top level may
// touch it, and one failing registration must not skip the ones after it.
function stubFoundry() {
  const hooks = { on: {}, once: {} };
  globalThis.Hooks = {
    on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1),
    once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1),
    callAll: () => {},
    call: () => {},
  };
  // Pre-init: `game` exists as an empty object with no socket / users / settings.
  delete globalThis.game; // pre-init: no `game` at all
  globalThis.foundry = {
    applications: {
      api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} },
      apps: {}, ux: {}, sheets: {}, instances: new Map(),
    },
    utils: {}, data: { fields: {} }, documents: {},
  };
  return hooks;
}

describe("module.mjs top-level evaluation (#1568)", () => {
  let hooks;
  beforeEach(() => {
    vi.resetModules();
    hooks = stubFoundry();
  });
  afterEach(() => {
    for (const k of ["Hooks", "game", "foundry"]) delete globalThis[k];
    vi.restoreAllMocks();
  });

  it("does not throw with game.socket undefined and registers the late hooks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await import("../scripts/module.mjs");
    // Registered after registerStrategicAssessment() in module.mjs.
    expect(hooks.on.createChatMessage.length).toBeGreaterThanOrEqual(8);
    expect(hooks.on.moveToken.length).toBeGreaterThanOrEqual(2);
    expect(hooks.on.deleteCombat.length).toBeGreaterThan(0);
    expect(hooks.on["pf2e.endTurn"]?.length).toBeGreaterThan(0);
    expect(console.error).not.toHaveBeenCalled();
  }, 60_000); // the cold import of the real module.mjs is slow under load

  it("registers the Strategic Assessment socket listener on `ready`, not at load", async () => {
    await import("../scripts/module.mjs");
    const handlers = [];
    globalThis.game = { socket: { on: (_c, fn) => handlers.push(fn), emit: vi.fn() } };
    const before = 0;
    expect(handlers).toHaveLength(0);
    const sa = hooks.once.ready.find((fn) => fn.name === "registerStrategicAssessmentSocket");
    expect(sa).toBeTypeOf("function");
    sa();
    expect(handlers.length).toBeGreaterThan(before);
  }, 60_000);
});

describe("module.mjs parry lifecycle hooks (#1686)", () => {
  afterEach(() => {
    for (const k of ["Hooks", "game", "foundry"]) delete globalThis[k];
    vi.restoreAllMocks();
  });

  it("registers one updateItem and one deleteItem parry handler, acting only for the GM", async () => {
    vi.resetModules();
    const hooks = stubFoundry();
    await import("../scripts/module.mjs");
    const up = hooks.on.updateItem.filter((fn) => fn.name === "ownStateParryUpdateItem");
    const del = hooks.on.deleteItem.filter((fn) => fn.name === "ownStateParryDeleteItem");
    expect(up).toHaveLength(1);
    expect(del).toHaveLength(1);
    // Not the GM (and game is not even set up): nothing happens and nothing throws.
    const weapon = { type: "weapon", parent: { documentName: "Actor", itemTypes: { effect: [] } } };
    globalThis.game = { users: { activeGM: { isSelf: false } } };
    await expect(Promise.resolve(del[0](weapon))).resolves.toBeNull();
    await expect(Promise.resolve(up[0](weapon, { system: { equipped: { carryType: "worn" } } }))).resolves.toBeNull();
  }, 60_000);
});

describe("module.mjs regeneration card hook (#1671)", () => {
  afterEach(() => {
    for (const k of ["Hooks", "game", "foundry"]) delete globalThis[k];
    vi.restoreAllMocks();
  });

  it("registers one createChatMessage regeneration handler that ignores everything off the active GM client", async () => {
    vi.resetModules();
    const hooks = stubFoundry();
    await import("../scripts/module.mjs");
    const card = hooks.on.createChatMessage.filter((fn) => fn.name === "npcRegenerationCard");
    expect(card).toHaveLength(1);
    // Not the active GM (and game is not even set up): nothing happens and nothing throws.
    await expect(Promise.resolve(card[0]({ id: "m", flavor: "<div>x</div>", rolls: [] }))).resolves.toBe("ignored");
    globalThis.game = { users: { activeGM: { isSelf: false } } };
    await expect(Promise.resolve(card[0]({ id: "m", flavor: "<div>x</div>", rolls: [] }))).resolves.toBe("ignored");
  }, 60_000);

  it("registers the turn and combat-end deactivation hooks, acting only on the active GM client", async () => {
    vi.resetModules();
    const hooks = stubFoundry();
    await import("../scripts/module.mjs");
    const start = hooks.on["pf2e.startTurn"].filter((fn) => fn.name === "npcRegenerationStartTurn");
    const end = hooks.on["pf2e.endTurn"].filter((fn) => fn.name === "npcRegenerationEndTurn");
    const over = hooks.on.deleteCombat.filter((fn) => fn.name === "npcRegenerationCombatEnd");
    expect([start.length, end.length, over.length]).toEqual([1, 1, 1]);
    const setFlag = vi.fn(async () => {});
    const unsetFlag = vi.fn(async () => {});
    const mk = (phase) => ({ type: "npc", flags: { "pf2e-dungeon-crawl": { regeneration: { phase } } }, setFlag, unsetFlag });
    // Not the active GM (and game not even set up): nothing happens and nothing throws.
    expect(start[0]({ actor: mk("pending") })).toBeNull();
    expect(end[0]({ actor: mk("turn") })).toBeNull();
    expect(over[0]({ combatants: [{ actor: mk("turn") }] })).toBeNull();
    globalThis.game = { users: { activeGM: { isSelf: true } } };
    await start[0]({ actor: mk("pending") });
    expect(setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "regeneration", { phase: "turn" });
    await end[0]({ actor: mk("turn") });
    await over[0]({ combatants: [{ actor: mk("pending") }] });
    expect(unsetFlag).toHaveBeenCalledTimes(2);
  }, 60_000);
});

describe("safeRegister (#1568)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs a throwing registration by name and lets the next one run", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const after = vi.fn();
    safeRegister("boom", () => { throw new Error("nope"); });
    safeRegister("after", after);
    expect(after).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toContain("boom");
  });

  it("passes through a registration that succeeds without logging", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const fn = vi.fn();
    safeRegister("ok", fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(err).not.toHaveBeenCalled();
  });
});

describe("module.mjs wraps its recent registrations (#1568)", () => {
  it("every registration after the Strategic Assessment one is guarded", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    for (const name of ["registerStrategicAssessment", "registerDefensiveAdvanceHooks", "registerTriangleShotHooks", "registerViciousSwingHooks", "registerMountHooks", "registerAiActionDetail", "registerFlankedIndicator", "registerCoverIndicator", "registerAuraOverlay", "registerMythicGainHooks", "installAirActions", "registerMistEscapeHooks", "registerArcaneShroudHooks"]) {
      expect(src, name).toMatch(new RegExp(`safeRegister\\("${name}"`));
    }
  });
});
