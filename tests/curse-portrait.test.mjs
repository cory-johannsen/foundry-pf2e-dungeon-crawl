import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  isDesaturated,
  markSheet,
  markChatCard,
  markChatAvatar,
  markCombatTrackerThumbnails,
  registerCurseItemIcons,
} from "../scripts/curse.mjs";

const MODULE = "pf2e-dungeon-crawl";
const CLS = "pf2edc-desaturated";
const effect = (curse) => ({ flags: { [MODULE]: curse ? { curse } : {} } });
const actorWith = (...effects) => ({ itemTypes: { effect: effects } });
const cursed = (extra = {}) => actorWith(effect({ tokenFilter: "grayscale", ...extra }));

const fakeEl = () => {
  const set = new Set();
  return { classList: { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) }, set };
};
const fakeHooks = () => {
  const map = {};
  return { map, on: (name, fn) => ((map[name] ??= []).push(fn), 1) };
};
const fakeHtml = (img) => ({ querySelectorAll: vi.fn(() => (img ? [img] : [])) });

describe("markChatAvatar (#1211)", () => {
  it("marks the avatar for a desaturated speaker and clears it when the curse is gone", () => {
    const img = fakeEl();
    let actor = cursed();
    expect(markChatAvatar({}, fakeHtml(img), { resolveActor: () => actor })).toBe(true);
    expect(img.set.has(CLS)).toBe(true);
    actor = actorWith();
    expect(markChatAvatar({}, fakeHtml(img), { resolveActor: () => actor })).toBe(false);
    expect(img.set.has(CLS)).toBe(false);
  });
  it("a suppressed curse stays marked", () => {
    const img = fakeEl();
    expect(markChatAvatar({}, fakeHtml(img), { resolveActor: () => cursed({ suppressedUntil: { round: 2 } }) })).toBe(true);
    expect(img.set.has(CLS)).toBe(true);
  });
  it("no speaker actor or a throwing resolver leaves it untouched", () => {
    const img = fakeEl();
    img.set.add(CLS);
    expect(markChatAvatar({}, fakeHtml(img), { resolveActor: () => null })).toBe(false);
    expect(img.set.has(CLS)).toBe(true);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(markChatAvatar({}, fakeHtml(img), { resolveActor: () => { throw new Error("x"); } })).toBe(false);
    expect(img.set.has(CLS)).toBe(true);
    spy.mockRestore();
  });
  it("accepts a jQuery-like array and only touches avatar images", () => {
    const img = fakeEl();
    const html = fakeHtml(img);
    markChatAvatar({}, [html], { resolveActor: () => cursed() });
    expect(html.querySelectorAll.mock.calls[0][0]).toMatch(/message-header \.portrait img/);
    expect(html.querySelectorAll.mock.calls[0][0]).not.toMatch(/item-card|chat-card/);
  });
});

const trackerHtml = (rows) => ({
  querySelectorAll: vi.fn(() => rows),
});
const row = (id) => {
  const img = fakeEl();
  return { dataset: { combatantId: id }, img, querySelector: vi.fn(() => img) };
};
const combatOf = (map) => ({ combatants: { get: (id) => map[id] } });

describe("markCombatTrackerThumbnails (#1211)", () => {
  it("marks only cursed combatants' thumbnails, skips a combatant with no actor, returns the count", () => {
    const rows = [row("a"), row("b"), row("c")];
    const combat = combatOf({ a: { actor: cursed() }, b: { actor: actorWith() }, c: { actor: null } });
    expect(markCombatTrackerThumbnails({}, trackerHtml(rows), { combat })).toBe(1);
    expect(rows[0].img.set.has(CLS)).toBe(true);
    expect(rows[1].img.set.has(CLS)).toBe(false);
    expect(rows[2].img.set.has(CLS)).toBe(false);
  });
  it("clears the class once the curse is removed", () => {
    const rows = [row("a")];
    const map = { a: { actor: cursed() } };
    markCombatTrackerThumbnails({}, trackerHtml(rows), { combat: combatOf(map) });
    map.a = { actor: actorWith() };
    expect(markCombatTrackerThumbnails({}, trackerHtml(rows), { combat: combatOf(map) })).toBe(0);
    expect(rows[0].img.set.has(CLS)).toBe(false);
  });
  it("no combat or no root: 0, never throws", () => {
    expect(markCombatTrackerThumbnails({}, trackerHtml([row("a")]), { combat: null })).toBe(0);
    expect(markCombatTrackerThumbnails({}, null, { combat: combatOf({}) })).toBe(0);
  });
});

describe("one helper, three surfaces (#1211)", () => {
  it("sheet, chat avatar and tracker agree with isDesaturated for fixed actor states", () => {
    const states = [cursed(), cursed({ suppressedUntil: { round: 1 } }), actorWith(), actorWith(effect({ tokenFilter: null }))];
    for (const actor of states) {
      const sheet = fakeEl();
      const img = fakeEl();
      const r = row("a");
      const expected = isDesaturated(actor);
      expect(markSheet({ actor }, sheet)).toBe(expected);
      expect(markChatAvatar({}, fakeHtml(img), { resolveActor: () => actor })).toBe(expected);
      expect(markCombatTrackerThumbnails({}, trackerHtml([r]), { combat: combatOf({ a: { actor } }) })).toBe(expected ? 1 : 0);
      expect(sheet.set.has(CLS)).toBe(expected);
      expect(img.set.has(CLS)).toBe(expected);
      expect(r.img.set.has(CLS)).toBe(expected);
    }
  });
});

describe("registrar (#1211)", () => {
  it("registers renderCombatTracker and a second renderChatMessageHTML handler", () => {
    const hooks = fakeHooks();
    registerCurseItemIcons(hooks, {});
    expect(hooks.map.renderCombatTracker).toHaveLength(1);
    expect(hooks.map.renderChatMessageHTML).toHaveLength(2);
  });
  it("the tracker handler marks thumbnails", () => {
    const hooks = fakeHooks();
    registerCurseItemIcons(hooks, {});
    const rows = [row("a")];
    hooks.map.renderCombatTracker[0]({}, trackerHtml(rows), {});
    // no live game.combat in tests: must not throw and must not mark
    expect(rows[0].img.set.has(CLS)).toBe(false);
    const app = { viewed: combatOf({ a: { actor: cursed() } }) };
    hooks.map.renderCombatTracker[0](app, trackerHtml(rows), {});
    expect(rows[0].img.set.has(CLS)).toBe(true);
  });
  it("a curse item change re-renders the tracker once; other items do not", () => {
    const hooks = fakeHooks();
    const rerender = vi.fn();
    const rerenderTracker = vi.fn();
    registerCurseItemIcons(hooks, { rerender, rerenderTracker });
    const curseItem = { parent: cursed(), flags: { [MODULE]: { curse: { tokenFilter: "grayscale" } } } };
    hooks.map.createItem[0](curseItem);
    expect(rerender).toHaveBeenCalledTimes(1);
    expect(rerenderTracker).toHaveBeenCalledTimes(1);
    hooks.map.createItem[0]({ parent: cursed(), flags: {} });
    expect(rerenderTracker).toHaveBeenCalledTimes(1);
  });
  it("a throwing tracker handler is caught and logged", () => {
    const hooks = fakeHooks();
    registerCurseItemIcons(hooks, {});
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => hooks.map.renderCombatTracker[0]({}, { querySelectorAll: () => { throw new Error("boom"); } }, {})).not.toThrow();
    spy.mockRestore();
  });
});

describe("stylesheet (#1211)", () => {
  const css = readFileSync(new URL("../styles/dungeon.css", import.meta.url), "utf8");
  const at = css.indexOf("/* #1211");
  const rest = css.slice(at);
  const open = rest.indexOf("{");
  const selectors = rest.slice(rest.indexOf("*/") + 2, open);
  const body = rest.slice(open + 1, rest.indexOf("}", open));
  it("has a #1211 rule whose body is only filter: grayscale(1)", () => {
    expect(at).toBeGreaterThan(-1);
    expect(body.replace(/\s+/g, " ").trim()).toBe("filter: grayscale(1);");
  });
  it("covers the sheet portrait, chat avatar and tracker thumbnail", () => {
    expect(selectors).toMatch(/\.actor-image/);
    expect(selectors).toMatch(/\.profile-img/);
    expect(selectors).toMatch(/\.message-header \.portrait/);
    expect(selectors).toMatch(/\.combatant/);
  });
  it("does not match the directory or items", () => {
    expect(selectors).not.toMatch(/\.directory|\.actor-directory|\.item\b|\.item-/);
  });
  it("keeps #1208's portrait exclusion", () => {
    expect(css).toMatch(/:not\(\.portrait\)/);
  });
});
