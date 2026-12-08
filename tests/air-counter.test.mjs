import { describe, it, expect } from "vitest";
import { readAir, isSuffocating, airLabel, shouldAnnounceDrop, airChatLine, createAirChat } from "../scripts/air-counter.mjs";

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
