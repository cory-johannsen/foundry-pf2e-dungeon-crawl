import { describe, it, expect, vi, afterEach } from "vitest";
import {
  auraRadiusPx,
  visibleAuras,
  isAuraHidden,
  createAuraOverlay,
  registerAuraOverlay,
} from "../scripts/aura-overlay.mjs";

describe("auraRadiusPx", () => {
  it("measures from the token edge: 15 ft at 5 ft/square, 100px grid, 50px half-extent", () => {
    expect(
      auraRadiusPx({ radiusFeet: 15, gridDistance: 5, gridSize: 100, tokenHalfExtentPx: 50 }),
    ).toBe(350);
  });
  it("respects 50 ft per square (true small size)", () => {
    expect(
      auraRadiusPx({ radiusFeet: 15, gridDistance: 50, gridSize: 100, tokenHalfExtentPx: 50 }),
    ).toBe(80);
  });
  it("is 0 for zero, NaN or negative radius and zero gridDistance", () => {
    const base = { gridDistance: 5, gridSize: 100, tokenHalfExtentPx: 50 };
    expect(auraRadiusPx({ ...base, radiusFeet: 0 })).toBe(0);
    expect(auraRadiusPx({ ...base, radiusFeet: NaN })).toBe(0);
    expect(auraRadiusPx({ ...base, radiusFeet: -5 })).toBe(0);
    expect(auraRadiusPx({ ...base, radiusFeet: 15, gridDistance: 0 })).toBe(0);
  });
});

describe("isAuraHidden", () => {
  it("reads the opt-out flag from the aura origin item", () => {
    const flagged = { origin: { getFlag: (m, k) => m === "pf2e-dungeon-crawl" && k === "hideAura" } };
    expect(isAuraHidden(flagged)).toBe(true);
    expect(isAuraHidden({ origin: { getFlag: () => undefined } })).toBe(false);
    expect(isAuraHidden({})).toBe(false);
  });
  it("falls back to flags.pf2e-dungeon-crawl.hideAura on a plain origin object", () => {
    expect(isAuraHidden({ origin: { flags: { "pf2e-dungeon-crawl": { hideAura: true } } } })).toBe(true);
  });
});

describe("visibleAuras", () => {
  const aura = (slug, extra = {}) => ({ slug, radius: 15, ...extra });
  it("returns [] for an actor with no auras", () => {
    expect(visibleAuras({})).toEqual([]);
    expect(visibleAuras(null)).toEqual([]);
  });
  it("accepts a Map and a plain object", () => {
    const a = aura("a");
    expect(visibleAuras({ auras: new Map([["a", a]]) })).toHaveLength(1);
    expect(visibleAuras({ auras: { a } })).toHaveLength(1);
  });
  it("drops an opt-out-flagged aura but keeps its sibling", () => {
    const actor = { auras: new Map([["a", aura("a")], ["b", aura("b")]]) };
    const out = visibleAuras(actor, { isHidden: (x) => x.slug === "a" });
    expect(out.map((x) => x.slug)).toEqual(["b"]);
  });
  it("drops zero-radius auras", () => {
    expect(visibleAuras({ auras: { a: aura("a", { radius: 0 }) } })).toEqual([]);
  });
  it("applies default colours when there is no appearance", () => {
    const [a] = visibleAuras({ auras: { a: aura("a") } });
    expect(a).toMatchObject({
      slug: "a",
      radiusFeet: 15,
      shape: "circle",
      colors: { fill: 0x4488ff, fillAlpha: 0.12, border: 0x4488ff, borderAlpha: 0.6 },
    });
  });
  it("uses pf2e appearance (number or hex string colours)", () => {
    const [a] = visibleAuras({
      auras: {
        a: aura("a", {
          appearance: {
            border: { color: 0xffd700, alpha: 0.75 },
            highlight: { color: "#00ff00", alpha: 0.25 },
          },
        }),
      },
    });
    expect(a.colors).toEqual({ fill: 0x00ff00, fillAlpha: 0.12, border: 0xffd700, borderAlpha: 0.75 });
  });
  it("resolves the opt-out from the actor's Aura rule element item by slug", () => {
    const item = { getFlag: (m, k) => k === "hideAura" };
    const actor = {
      auras: { a: aura("a"), b: aura("b") },
      rules: [{ key: "Aura", slug: "a", item }],
    };
    expect(visibleAuras(actor).map((x) => x.slug)).toEqual(["b"]);
  });
});

describe("createAuraOverlay", () => {
  const aura = (slug, radius = 15, extra = {}) => ({ slug, radius, ...extra });
  function placeable(id, auras, { visible = true } = {}) {
    return {
      id,
      visible,
      w: 100,
      document: { width: 1 },
      actor: { auras: new Map(auras.map((a) => [a.slug, a])) },
    };
  }
  function setup(placeables, { enabled = true } = {}) {
    const state = { enabled, placeables };
    const created = [];
    const deferred = [];
    const deps = {
      isEnabled: () => state.enabled,
      getPlaceables: () => state.placeables,
      gridDistance: () => 5,
      gridSize: () => 100,
      createOverlay: vi.fn((p, auras, radii) => {
        const o = { p, auras, radii, destroyed: false, attached: true };
        o.destroy = vi.fn(() => (o.destroyed = true));
        o.isAttached = (x) => o.attached && x === o.p;
        created.push(o);
        return o;
      }),
      defer: (fn) => deferred.push(fn),
      onError: vi.fn(),
      warnOnce: vi.fn(),
    };
    return { state, created, deferred, deps, mgr: createAuraOverlay(deps) };
  }

  it("creates an overlay for a visible token with an aura", () => {
    const { mgr, created } = setup([placeable("t", [aura("a")])]);
    mgr.refresh();
    expect(created).toHaveLength(1);
    expect(created[0].radii).toEqual([350]);
    expect(mgr.overlayCount()).toBe(1);
  });

  it("draws nothing when disabled and clears existing overlays on next refresh", () => {
    const { mgr, created, state } = setup([placeable("t", [aura("a")])]);
    mgr.refresh();
    state.enabled = false;
    mgr.refresh();
    expect(created[0].destroyed).toBe(true);
    expect(mgr.overlayCount()).toBe(0);
    const s2 = setup([placeable("t", [aura("a")])], { enabled: false });
    s2.mgr.refresh();
    expect(s2.created).toHaveLength(0);
  });

  it("draws nothing for a token the viewer cannot see", () => {
    const { mgr, created } = setup([placeable("t", [aura("a")], { visible: false })]);
    mgr.refresh();
    expect(created).toHaveLength(0);
  });

  it("destroys the overlay when the aura goes away or the token is removed", () => {
    const p = placeable("t", [aura("a")]);
    const { mgr, created, state } = setup([p]);
    mgr.refresh();
    p.actor.auras = new Map();
    mgr.refresh();
    expect(created[0].destroyed).toBe(true);
    p.actor.auras = new Map([["a", aura("a")]]);
    mgr.refresh();
    expect(created).toHaveLength(2);
    state.placeables = [];
    mgr.refresh();
    expect(created[1].destroyed).toBe(true);
    expect(mgr.overlayCount()).toBe(0);
  });

  it("destroys when the token becomes hidden", () => {
    const p = placeable("t", [aura("a")]);
    const { mgr, created } = setup([p]);
    mgr.refresh();
    p.visible = false;
    mgr.refresh();
    expect(created[0].destroyed).toBe(true);
  });

  it("recreates when the radius changes, not when nothing changed", () => {
    const p = placeable("t", [aura("a")]);
    const { mgr, created } = setup([p]);
    mgr.refresh();
    mgr.refresh();
    expect(created).toHaveLength(1);
    p.actor.auras = new Map([["a", aura("a", 30)]]);
    mgr.refresh();
    expect(created).toHaveLength(2);
    expect(created[0].destroyed).toBe(true);
  });

  it("replaces a detached overlay", () => {
    const { mgr, created } = setup([placeable("t", [aura("a")])]);
    mgr.refresh();
    created[0].attached = false;
    mgr.refresh();
    expect(created).toHaveLength(2);
    expect(created[0].destroyed).toBe(true);
  });

  it("skips an opt-out-flagged aura while its sibling draws", () => {
    const flagged = aura("a", 15, { origin: { getFlag: () => true } });
    const { mgr, created } = setup([placeable("t", [flagged, aura("b")])]);
    mgr.refresh();
    expect(created).toHaveLength(1);
    expect(created[0].auras.map((x) => x.slug)).toEqual(["b"]);
  });

  it("one throwing placeable does not stop another", () => {
    const bad = placeable("bad", [aura("a")]);
    Object.defineProperty(bad, "actor", { get() { throw new Error("boom"); } });
    const good = placeable("good", [aura("a")]);
    const { mgr, created, deps } = setup([bad, good]);
    mgr.refresh();
    expect(deps.onError).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(1);
    expect(created[0].p.id).toBe("good");
  });

  it("warns once when actor.auras is unreadable and draws nothing", () => {
    const p = { id: "t", visible: true, w: 100, actor: {} };
    Object.defineProperty(p.actor, "auras", { get() { throw new Error("x"); } });
    const { mgr, created, deps } = setup([p]);
    mgr.refresh();
    mgr.refresh();
    expect(created).toHaveLength(0);
    expect(deps.warnOnce).toHaveBeenCalled();
  });

  it("schedule() coalesces calls into one deferred refresh", () => {
    const { mgr, created, deferred } = setup([placeable("t", [aura("a")])]);
    mgr.schedule();
    mgr.schedule();
    expect(deferred).toHaveLength(1);
    deferred[0]();
    expect(created).toHaveLength(1);
    mgr.schedule();
    expect(deferred).toHaveLength(2);
  });

  it("clear() destroys everything", () => {
    const { mgr, created } = setup([placeable("t", [aura("a")])]);
    mgr.refresh();
    mgr.clear();
    expect(created[0].destroyed).toBe(true);
    expect(mgr.overlayCount()).toBe(0);
  });
});

describe("registerAuraOverlay", () => {
  const saved = {};
  afterEach(() => {
    vi.useRealTimers();
    for (const k of ["Hooks", "canvas", "game"]) {
      if (saved[k] === undefined) delete globalThis[k];
      else globalThis[k] = saved[k];
    }
  });

  function install() {
    for (const k of ["Hooks", "canvas", "game"]) saved[k] = globalThis[k];
    const hooks = {};
    const once = {};
    globalThis.Hooks = {
      on: vi.fn((name, fn) => (hooks[name] ??= []).push(fn)),
      once: vi.fn((name, fn) => (once[name] ??= []).push(fn)),
    };
    globalThis.canvas = { ready: true, scene: { id: "s1", grid: { distance: 5 } }, grid: { size: 100 }, tokens: { placeables: [] } };
    const registered = {};
    globalThis.game = {
      settings: {
        register: vi.fn((m, k, d) => (registered[k] = d)),
        get: vi.fn(() => true),
      },
    };
    return { hooks, once, registered };
  }

  it("registers the world setting (default true) at init and the hooks", () => {
    const { hooks, once, registered } = install();
    registerAuraOverlay();
    for (const fn of once.init ?? []) fn();
    expect(registered.alwaysShowAuras).toMatchObject({ scope: "world", config: true, type: Boolean, default: true });
    for (const name of ["refreshToken", "updateActor", "createItem", "updateItem", "deleteItem", "updateToken", "canvasReady", "sightRefresh", "canvasTearDown"])
      expect(hooks[name]?.length, name).toBeGreaterThan(0);
  });

  it("setting onChange triggers a refresh (clears when off)", () => {
    vi.useFakeTimers();
    const { registered, once } = install();
    const indicator = registerAuraOverlay();
    for (const fn of once.init ?? []) fn();
    const spy = vi.spyOn(indicator, "refresh");
    registered.alwaysShowAuras.onChange();
    expect(spy).toHaveBeenCalled();
  });
});
