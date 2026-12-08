import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { isDesaturated, markSheet, markChatCard, registerCurseItemIcons } from "../scripts/curse.mjs";

const MODULE = "pf2e-dungeon-crawl";
const CLS = "pf2edc-desaturated";
const effect = (curse) => ({ flags: { [MODULE]: curse ? { curse } : {} } });
const actorWith = (...effects) => ({ itemTypes: { effect: effects } });
const cursed = (extra = {}) => actorWith(effect({ tokenFilter: "grayscale", ...extra }));

const fakeEl = () => {
  const set = new Set();
  return { classList: { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) }, set };
};
const fakeHtml = (n = 2) => {
  const imgs = Array.from({ length: n }, fakeEl);
  return { imgs, querySelectorAll: vi.fn(() => imgs) };
};
const fakeHooks = () => {
  const map = {};
  return { map, on: (name, fn) => ((map[name] ??= []).push(fn), 1) };
};

describe("isDesaturated (#1208)", () => {
  it("active grayscale curse is desaturated", () => expect(isDesaturated(cursed())).toBe(true));
  it("a suppressed curse is still desaturated (mirrors the token flag)", () =>
    expect(isDesaturated(cursed({ suppressedUntil: { round: 3 } }))).toBe(true));
  it("a curse with tokenFilter null is not", () => expect(isDesaturated(actorWith(effect({ tokenFilter: null })))).toBe(false));
  it("no curse, an effect without the record, null actor: false", () => {
    expect(isDesaturated(actorWith())).toBe(false);
    expect(isDesaturated(actorWith(effect(null)))).toBe(false);
    expect(isDesaturated(null)).toBe(false);
  });
  it("an actor whose items getter throws: false", () => {
    const bad = { get itemTypes() { throw new Error("boom"); } };
    expect(isDesaturated(bad)).toBe(false);
  });
  it("a removed curse (effect gone) is not", () => expect(isDesaturated(actorWith())).toBe(false));
});

describe("markSheet (#1208)", () => {
  it("adds then removes the class as the curse state changes", () => {
    const root = fakeEl();
    const app = { actor: cursed() };
    expect(markSheet(app, root)).toBe(true);
    expect(root.set.has(CLS)).toBe(true);
    app.actor = actorWith();
    expect(markSheet(app, root)).toBe(false);
    expect(root.set.has(CLS)).toBe(false);
  });
  it("accepts a jQuery-like array", () => {
    const root = fakeEl();
    expect(markSheet({ actor: cursed() }, [root])).toBe(true);
    expect(root.set.has(CLS)).toBe(true);
  });
  it("an app without an actor, or a missing root, is untouched", () => {
    const root = fakeEl();
    expect(markSheet({}, root)).toBe(false);
    expect(root.set.size).toBe(0);
    expect(markSheet({ actor: cursed() }, null)).toBe(false);
  });
});

describe("markChatCard (#1208)", () => {
  it("marks every card image for a desaturated speaker", () => {
    const html = fakeHtml(2);
    expect(markChatCard({}, html, { resolveActor: () => cursed() })).toBe(true);
    expect(html.querySelectorAll).toHaveBeenCalledWith(".item-card img, .chat-card img");
    expect(html.imgs.every((i) => i.set.has(CLS))).toBe(true);
  });
  it("an uncursed actor's card is untouched (and a stale class is removed)", () => {
    const html = fakeHtml(1);
    html.imgs[0].set.add(CLS);
    expect(markChatCard({}, html, { resolveActor: () => actorWith() })).toBe(false);
    expect(html.imgs[0].set.has(CLS)).toBe(false);
  });
  it("an unreadable speaker leaves the card untouched", () => {
    const html = fakeHtml(1);
    expect(markChatCard({}, html, { resolveActor: () => null })).toBe(false);
    expect(html.querySelectorAll).not.toHaveBeenCalled();
    expect(markChatCard({}, html, { resolveActor: () => { throw new Error("x"); } })).toBe(false);
  });
});

describe("registerCurseItemIcons (#1208)", () => {
  const setup = () => {
    const hooks = fakeHooks();
    const rerender = vi.fn();
    registerCurseItemIcons(hooks, { rerender });
    return { hooks, rerender };
  };
  it("registers the sheet, chat and item hooks", () => {
    const { hooks } = setup();
    for (const n of ["renderActorSheet", "renderApplicationV2", "createItem", "updateItem", "deleteItem"])
      expect(hooks.map[n]?.length).toBe(1);
    // card images (#1208) + speaker avatar (#1211)
    expect(hooks.map.renderChatMessageHTML?.length).toBe(2);
  });
  it("sheet hook marks the root", () => {
    const { hooks } = setup();
    const root = fakeEl();
    hooks.map.renderActorSheet[0]({ actor: cursed() }, [root]);
    expect(root.set.has(CLS)).toBe(true);
  });
  it("curse-record item changes re-render the owner once; other items do not", () => {
    const { hooks, rerender } = setup();
    const owner = actorWith();
    const curseItem = { parent: owner, flags: { [MODULE]: { curse: { tokenFilter: "grayscale" } } } };
    const plain = { parent: owner, flags: {} };
    for (const n of ["createItem", "updateItem", "deleteItem"]) {
      rerender.mockClear();
      hooks.map[n][0](curseItem);
      expect(rerender).toHaveBeenCalledTimes(1);
      expect(rerender).toHaveBeenCalledWith(owner);
      hooks.map[n][0](plain);
      expect(rerender).toHaveBeenCalledTimes(1);
    }
  });
  it("a throwing handler is caught", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const hooks = fakeHooks();
    registerCurseItemIcons(hooks, { rerender: () => { throw new Error("boom"); } });
    expect(() => hooks.map.createItem[0]({ parent: {}, flags: { [MODULE]: { curse: {} } } })).not.toThrow();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("stylesheet (#1208)", () => {
  const css = readFileSync(new URL("../styles/dungeon.css", import.meta.url), "utf8");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const grayRules = rules.filter((r) => /filter:\s*grayscale\(1\)/.test(r.body) && r.sel.includes("pf2edc-desaturated") && !r.sel.includes("/* #1211"));
  it("has a grayscale rule scoped to item icons that excludes the portrait", () => {
    expect(grayRules.length).toBeGreaterThan(0);
    for (const r of grayRules) {
      expect(r.sel.replace(/\/\*[\s\S]*?\*\//g, "").trim().startsWith(".pf2edc-desaturated")).toBe(true);
      expect(r.sel).toContain(":not(.portrait)");
      expect(r.sel).toContain(":not(.actor-image)");
      expect(r.sel).toContain(":not(.profile-img)");
    }
  });
  it("never filters the bare class (the whole sheet)", () => {
    for (const r of grayRules)
      for (const s of r.sel.split(/,(?![^(]*\))/)) expect(s.replace(/\/\*[\s\S]*?\*\//g, "").trim()).not.toBe(".pf2edc-desaturated");
  });
});
