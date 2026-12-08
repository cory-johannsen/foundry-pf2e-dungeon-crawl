import { describe, it, expect, vi, afterEach } from "vitest";
import { readAir, isSuffocating, airLabel, shouldAnnounceDrop, airChatLine, createAirChat, createAirOverlay, registerAirCounter } from "../scripts/air-counter.mjs";

const MOD = "pf2e-dungeon-crawl";
const air = (badge) => ({ flags: { [MOD]: { saveOutcome: { kind: "remainingAir" } } }, system: { badge } });
const suff = () => ({ flags: { [MOD]: { saveOutcome: { kind: "suffocating" } } }, system: {} });
const actor = (...items) => ({ items });

describe("airLabel", () => {
  it("normal for 7, low for 2 and 1", () => {
    expect(airLabel(actor(air({ value: 7, max: 10 })))).toEqual({ text: "7", style: "normal" });
    expect(airLabel(actor(air({ value: 3, max: 10 })))).toEqual({ text: "3", style: "normal" });
    expect(airLabel(actor(air({ value: 2, max: 10 })))).toEqual({ text: "2", style: "low" });
    expect(airLabel(actor(air({ value: 1, max: 10 })))).toEqual({ text: "1", style: "low" });
  });
  it("null for 0, negative, string, null or missing badge", () => {
    for (const b of [{ value: 0 }, { value: -1 }, { value: "3" }, { value: null }, null, undefined])
      expect(airLabel(actor(air(b)))).toBeNull();
  });
  it("red zero when suffocating with no air effect", () => {
    expect(airLabel(actor(suff()))).toEqual({ text: "0", style: "zero" });
    expect(airLabel(actor(suff(), air({ value: 0 })))).toEqual({ text: "0", style: "zero" });
  });
  it("air label wins when both present", () => {
    expect(airLabel(actor(suff(), air({ value: 4, max: 5 })))).toEqual({ text: "4", style: "normal" });
  });
  it("null with no effect or no actor", () => {
    expect(airLabel(actor({ flags: {}, system: {} }))).toBeNull();
    expect(airLabel(null)).toBeNull();
  });
  it("accepts a Foundry-style { contents } collection", () => {
    expect(airLabel({ items: { contents: [air({ value: 5, max: 5 })] } })).toEqual({ text: "5", style: "normal" });
  });
});

describe("readAir / isSuffocating", () => {
  it("max is the badge max when finite, else null", () => {
    expect(readAir(actor(air({ value: 3, max: 8 })))).toEqual({ value: 3, max: 8 });
    expect(readAir(actor(air({ value: 3 })))).toEqual({ value: 3, max: null });
    expect(readAir(actor(air({ value: 3, max: "x" })))).toEqual({ value: 3, max: null });
  });
  it("isSuffocating", () => {
    expect(isSuffocating(actor(suff()))).toBe(true);
    expect(isSuffocating(actor(air({ value: 3 })))).toBe(false);
  });
});

describe("shouldAnnounceDrop / airChatLine", () => {
  it("only a drop to >= 1 from a known value", () => {
    expect(shouldAnnounceDrop(7, 5)).toBe(true);
    expect(shouldAnnounceDrop(5, 6)).toBe(false);
    expect(shouldAnnounceDrop(5, 5)).toBe(false);
    expect(shouldAnnounceDrop(3, 0)).toBe(false);
    expect(shouldAnnounceDrop(undefined, 2)).toBe(false);
    expect(shouldAnnounceDrop(5, NaN)).toBe(false);
  });
  it("escapes the name and pluralises", () => {
    expect(airChatLine("Bob", 5)).toBe("<p><strong>Bob</strong> has 5 rounds of air left.</p>");
    expect(airChatLine("Bob", 1)).toBe("<p><strong>Bob</strong> has 1 round of air left.</p>");
    expect(airChatLine("<b>x", 2)).toContain("&lt;b&gt;x");
  });
});

describe("createAirChat", () => {
  function make(over = {}) {
    const posts = [];
    const timers = [];
    const chat = createAirChat({
      isActiveGm: () => true,
      isEnabled: () => true,
      announce: (h) => posts.push(h),
      setTimer: (fn) => { timers.push({ fn, live: true }); return timers.length - 1; },
      clearTimer: (id) => { if (timers[id]) timers[id].live = false; },
      ...over,
    });
    const flush = () => timers.forEach((t) => { if (t.live) { t.live = false; t.fn(); } });
    return { chat, posts, flush };
  }
  it("creation, reset, increase and drop to 0 post nothing", () => {
    const { chat, posts, flush } = make();
    chat.onValue("i", "a", "Bob", 7, { created: true });
    chat.onValue("i", "a", "Bob", 6);
    chat.onValue("i", "a", "Bob", 7); // reset/increase
    chat.onValue("i", "a", "Bob", 2);
    chat.onValue("i", "a", "Bob", 7); // reset from 2
    chat.onValue("i", "a", "Bob", 0);
    flush();
    // only the 7 -> 6 and 7 -> 2 drops qualified; the latest qualifying value wins
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain("2 rounds");
  });
  it("pure creation / increase / reset / zero post nothing", () => {
    const { chat, posts, flush } = make();
    chat.onValue("i", "a", "Bob", 2, { created: true });
    chat.onValue("i", "a", "Bob", 3);
    chat.onValue("i", "a", "Bob", 7);
    chat.onValue("i", "a", "Bob", 0);
    flush();
    expect(posts).toEqual([]);
  });
  it("a drop posts one line; 1 is singular", () => {
    const { chat, posts, flush } = make();
    chat.onValue("i", "a", "Bob", 7, { created: true });
    chat.onValue("i", "a", "Bob", 5);
    flush();
    expect(posts).toEqual([airChatLine("Bob", 5)]);
    chat.onValue("i", "a", "Bob", 1);
    flush();
    expect(posts[1]).toContain("1 round ");
  });
  it("coalesces drops inside the window to the last value", () => {
    const { chat, posts, flush } = make();
    chat.onValue("i", "a", "Bob", 5, { created: true });
    chat.onValue("i", "a", "Bob", 4);
    chat.onValue("i", "a", "Bob", 3);
    flush();
    expect(posts).toEqual([airChatLine("Bob", 3)]);
  });
  it("different actors post separately", () => {
    const { chat, posts, flush } = make();
    chat.onValue("i", "a", "Bob", 5, { created: true });
    chat.onValue("j", "b", "Amy", 5, { created: true });
    chat.onValue("i", "a", "Bob", 4);
    chat.onValue("j", "b", "Amy", 3);
    flush();
    expect(posts).toHaveLength(2);
  });
  it("unknown id, forgotten id, non-GM and disabled post nothing", () => {
    let gm = true, on = true;
    const { chat, posts, flush } = make({ isActiveGm: () => gm, isEnabled: () => on });
    chat.onValue("x", "a", "Bob", 3);
    chat.onValue("i", "a", "Bob", 5, { created: true });
    chat.forget("i");
    chat.onValue("i", "a", "Bob", 3); // unknown after forget: records only
    gm = false;
    chat.onValue("i", "a", "Bob", 1);
    gm = true; on = false;
    chat.onValue("i", "a", "Bob", 1);
    flush();
    expect(posts).toEqual([]);
  });
});

describe("createAirOverlay", () => {
  function tok(id, items, visible = true) {
    return { id, visible, actor: { items } };
  }
  function make(over = {}) {
    const created = [];
    const errors = [];
    const state = { enabled: true, see: () => true };
    const overlay = createAirOverlay({
      isEnabled: () => state.enabled,
      getPlaceables: () => state.tokens,
      canSee: (p) => state.see(p),
      createLabel: (p, label) => {
        if (state.boom) throw new Error("boom");
        const l = { p, label, updates: [], destroyed: false, update(x) { this.label = x; this.updates.push(x); }, destroy() { this.destroyed = true; }, isAttached: () => true };
        created.push(l);
        return l;
      },
      defer: (fn) => fn(),
      onError: (e) => errors.push(e),
      ...over,
    });
    return { overlay, created, errors, state };
  }
  it("draws for visible tokens with air, not for tokens without", () => {
    const { overlay, created, state } = make();
    state.tokens = [tok("a", [air({ value: 5, max: 5 })]), tok("b", [])];
    overlay.refresh();
    expect(created).toHaveLength(1);
    expect(overlay.overlayCount()).toBe(1);
  });
  it("does not draw for a token this client cannot see; draws once it can", () => {
    const { overlay, created, state } = make();
    state.tokens = [tok("a", [air({ value: 5 })])];
    state.see = () => false;
    overlay.refresh();
    expect(created).toHaveLength(0);
    state.see = () => true;
    overlay.refresh();
    expect(created).toHaveLength(1);
  });
  it("updates a changed label in place and does not recreate for an unchanged one", () => {
    const { overlay, created, state } = make();
    const items = [air({ value: 5 })];
    state.tokens = [tok("a", items)];
    overlay.refresh();
    overlay.refresh();
    expect(created[0].updates).toHaveLength(0);
    items[0].system.badge.value = 2;
    overlay.refresh();
    expect(created).toHaveLength(1);
    expect(created[0].updates).toEqual([{ text: "2", style: "low" }]);
  });
  it("drops the overlay when the effect goes away or the token leaves", () => {
    const { overlay, created, state } = make();
    const items = [air({ value: 5 })];
    state.tokens = [tok("a", items), tok("b", [air({ value: 4 })])];
    overlay.refresh();
    items.length = 0;
    state.tokens = state.tokens.slice(0, 1);
    overlay.refresh();
    expect(created.every((l) => l.destroyed)).toBe(true);
    expect(overlay.overlayCount()).toBe(0);
  });
  it("disabled clears everything and draws none", () => {
    const { overlay, created, state } = make();
    state.tokens = [tok("a", [air({ value: 5 })])];
    overlay.refresh();
    state.enabled = false;
    overlay.refresh();
    expect(created[0].destroyed).toBe(true);
    expect(overlay.overlayCount()).toBe(0);
  });
  it("a throwing createLabel is reported and other tokens still draw", () => {
    const { overlay, created, errors, state } = make();
    let n = 0;
    const real = state;
    state.tokens = [tok("a", [air({ value: 5 })]), tok("b", [air({ value: 4 })])];
    const o = createAirOverlay({
      isEnabled: () => true,
      getPlaceables: () => real.tokens,
      canSee: () => true,
      createLabel: (p, label) => {
        if (n++ === 0) throw new Error("boom");
        const l = { destroy() {}, update() {}, isAttached: () => true };
        created.push(l);
        return l;
      },
      defer: (fn) => fn(),
      onError: (e) => errors.push(e),
    });
    o.refresh();
    expect(errors).toHaveLength(1);
    expect(created).toHaveLength(1);
  });
});

describe("registerAirCounter", () => {
  const saved = {};
  afterEach(() => {
    vi.useRealTimers();
    for (const k of ["Hooks", "canvas", "game", "ChatMessage"]) {
      if (saved[k] === undefined) delete globalThis[k];
      else globalThis[k] = saved[k];
    }
  });
  function install() {
    for (const k of ["Hooks", "canvas", "game", "ChatMessage"]) saved[k] = globalThis[k];
    const hooks = {};
    const once = {};
    globalThis.Hooks = {
      on: vi.fn((n, fn) => (hooks[n] ??= []).push(fn)),
      once: vi.fn((n, fn) => (once[n] ??= []).push(fn)),
    };
    globalThis.canvas = { ready: true, scene: { id: "s1" }, grid: { size: 100 }, tokens: { placeables: [] } };
    const registered = {};
    globalThis.game = {
      user: { isGM: true },
      users: { activeGM: { isSelf: true } },
      settings: { register: vi.fn((m, k, d) => (registered[k] = d)), get: vi.fn(() => true) },
    };
    globalThis.ChatMessage = { create: vi.fn() };
    return { hooks, once, registered };
  }
  it("registers the world setting (default true) and the hooks", () => {
    const { hooks, once, registered } = install();
    registerAirCounter();
    for (const fn of once.init ?? []) fn();
    expect(registered.showAirCounters).toMatchObject({ scope: "world", config: true, type: Boolean, default: true });
    for (const n of ["refreshToken", "createItem", "updateItem", "deleteItem", "canvasReady", "sightRefresh", "canvasTearDown"])
      expect(hooks[n]?.length, n).toBeGreaterThan(0);
  });
  it("an air badge drop reaches ChatMessage.create after the window", () => {
    vi.useFakeTimers();
    const { hooks } = install();
    registerAirCounter();
    const item = { id: "i1", ...air({ value: 7, max: 10 }), parent: { id: "a1", name: "Bob" } };
    hooks.createItem.forEach((f) => f(item));
    item.system.badge.value = 5;
    hooks.updateItem.forEach((f) => f(item, { system: { badge: { value: 5 } } }));
    expect(ChatMessage.create).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0].content).toContain("5 rounds");
  });
  it("posts nothing when the setting is off", () => {
    vi.useFakeTimers();
    const { hooks } = install();
    game.settings.get = vi.fn(() => false);
    registerAirCounter();
    const item = { id: "i1", ...air({ value: 7, max: 10 }), parent: { id: "a1", name: "Bob" } };
    hooks.createItem.forEach((f) => f(item));
    item.system.badge.value = 5;
    hooks.updateItem.forEach((f) => f(item, { system: { badge: { value: 5 } } }));
    vi.advanceTimersByTime(500);
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });
});
