// #1209: the GM curse panel window's actions, tool and refresh.
import { describe, it, expect, vi, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

const priorFoundry = globalThis.foundry;
const priorGame = globalThis.game;
globalThis.foundry = {
  applications: {
    api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (Base) => Base },
    instances: new Map(),
  },
};
const { removeFromPanel, cursePanelSceneTool, registerCursePanelRefresh } = await import("../scripts/ui/curse-panel-app.mjs");

afterAll(() => {
  globalThis.foundry = priorFoundry;
  globalThis.game = priorGame;
});

const MODULE = "pf2e-dungeon-crawl";
const row = (over = {}) => ({ effectUuid: "Actor.a.Item.e1", wishOnly: false, target: "Seoni", source: "Curse of Darkness", ...over });

function deps(over = {}) {
  const effect = { id: "e1" };
  return {
    isGm: () => true,
    findEffect: vi.fn(async () => effect),
    confirmWish: vi.fn(async () => true),
    removeCurse: vi.fn(async () => true),
    announce: vi.fn(),
    whisper: vi.fn(),
    effect,
    ...over,
  };
}

describe("removeFromPanel", () => {
  it("refuses a non-GM and touches nothing", async () => {
    const d = deps({ isGm: () => false });
    expect(await removeFromPanel(row(), d)).toEqual({ removed: false, reason: "not gm" });
    expect(d.findEffect).not.toHaveBeenCalled();
    expect(d.removeCurse).not.toHaveBeenCalled();
  });

  it("reports an effect that is gone", async () => {
    const d = deps({ findEffect: vi.fn(async () => null) });
    expect(await removeFromPanel(row(), d)).toEqual({ removed: false, reason: "not found" });
    expect(d.removeCurse).not.toHaveBeenCalled();
  });

  it("removes through removeCurse with the exact reason and the chat deps", async () => {
    const d = deps();
    expect(await removeFromPanel(row(), d)).toEqual({ removed: true });
    expect(d.removeCurse).toHaveBeenCalledWith(d.effect, { reason: "removed by GM" }, { announce: d.announce, whisper: d.whisper });
    expect(d.confirmWish).not.toHaveBeenCalled();
  });

  it("a Wish-only curse asks first: declined removes nothing, accepted removes", async () => {
    const declined = deps({ confirmWish: vi.fn(async () => false) });
    expect(await removeFromPanel(row({ wishOnly: true }), declined)).toEqual({ removed: false, reason: "declined" });
    expect(declined.removeCurse).not.toHaveBeenCalled();
    const accepted = deps();
    expect(await removeFromPanel(row({ wishOnly: true }), accepted)).toEqual({ removed: true });
    expect(accepted.confirmWish).toHaveBeenCalledTimes(1);
  });

  it("a removeCurse that returns false or throws leaves the row and reports failure", async () => {
    expect(await removeFromPanel(row(), deps({ removeCurse: vi.fn(async () => false) }))).toEqual({ removed: false, reason: "failed" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await removeFromPanel(row(), deps({ removeCurse: vi.fn(async () => { throw new Error("x"); }) }))).toEqual({ removed: false, reason: "failed" });
  });
});

describe("cursePanelSceneTool", () => {
  const localize = (k) => k;
  it("is a button tool named pf2edc-curse-panel", () => {
    globalThis.game = { user: { isGM: true } };
    const tool = cursePanelSceneTool(localize, vi.fn());
    expect(tool).toMatchObject({ name: "pf2edc-curse-panel", button: true, title: "PF2EDC.SceneControl.CursePanelLabel" });
  });
  it("is visible to the GM only, and a non-GM click opens nothing", () => {
    globalThis.game = { user: { isGM: true } };
    const open = vi.fn();
    const gmTool = cursePanelSceneTool(localize, open);
    expect(gmTool.visible).toBe(true);
    gmTool.onChange();
    expect(open).toHaveBeenCalledTimes(1);
    globalThis.game = { user: { isGM: false } };
    const playerTool = cursePanelSceneTool(localize, open);
    expect(playerTool.visible).toBe(false);
    playerTool.onChange();
    playerTool.onClick();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("registerCursePanelRefresh", () => {
  function setup() {
    const handlers = {};
    const hooks = { on: (name, fn) => { handlers[name] = fn; } };
    const render = vi.fn();
    const instances = new Map();
    const timers = [];
    const setTimer = (fn) => { timers.push(fn); return timers.length; };
    const cleared = new Set();
    const clearTimer = (id) => cleared.add(id);
    registerCursePanelRefresh(instances, hooks, { setTimer, clearTimer });
    const fire = () => { timers.forEach((fn, i) => { if (!cleared.has(i + 1)) fn(); }); timers.length = 0; cleared.clear(); };
    return { handlers, instances, render, fire };
  }
  const curseItem = { flags: { [MODULE]: { curse: { sourceAbility: "x" } } } };

  beforeEach(() => {
    globalThis.game = { user: { isGM: true } };
  });

  it("re-renders an open window once for three quick curse-item events", () => {
    const { handlers, instances, render, fire } = setup();
    instances.set("pf2edc-curse-panel-app", { render });
    handlers.createItem(curseItem);
    handlers.updateItem(curseItem);
    handlers.deleteItem(curseItem);
    fire();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("ignores a non-curse item and does nothing when the window is closed", () => {
    const { handlers, instances, render, fire } = setup();
    instances.set("pf2edc-curse-panel-app", { render });
    handlers.createItem({ flags: {} });
    fire();
    expect(render).not.toHaveBeenCalled();
    instances.clear();
    handlers.createToken();
    fire();
    expect(render).not.toHaveBeenCalled();
  });

  it("also refreshes on token and canvas events", () => {
    const { handlers, instances, render, fire } = setup();
    instances.set("pf2edc-curse-panel-app", { render });
    handlers.canvasReady();
    fire();
    handlers.deleteToken();
    fire();
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe("template and lang", () => {
  it("every localize key the template uses exists, and the tool and window title keys exist", () => {
    const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
    const html = readFileSync("templates/curse-panel-app.hbs", "utf8");
    const keys = [...html.matchAll(/localize "([^"]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(5);
    for (const k of [...keys, "PF2EDC.CursePanel.Title", "PF2EDC.SceneControl.CursePanelLabel", "PF2EDC.CursePanel.ConfirmWish", "PF2EDC.CursePanel.RemoveFailed"]) {
      expect(lang[k], k).toBeTruthy();
    }
  });
});
