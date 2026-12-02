// #1004: the AI Log sidebar tab -- registration and class.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { afterAll } from "vitest";

const priorFoundry = globalThis.foundry;
globalThis.foundry = {
  applications: { api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B }, instances: new Map() },
};
const { refreshAiActionLogViews, openAiActionLog } = await import("../scripts/ui/ai-action-log-app.mjs");
afterAll(() => {
  globalThis.foundry = priorFoundry;
});
import { registerAiActionLogTab, createAiActionLogTab, AI_LOG_TAB_ID } from "../scripts/ui/ai-action-log-tab.mjs";

function baseTab() {
  return class {
    baseActivated = 0;
    async _onActivate() {
      this.baseActivated++;
    }
    render() {}
  };
}

describe("registerAiActionLogTab", () => {
  it("registers the tab and its class", () => {
    const Sidebar = { TABS: {} };
    const uiConfig = {};
    const warn = vi.fn();
    expect(registerAiActionLogTab({ Sidebar, AbstractSidebarTab: baseTab(), ui: uiConfig, warn })).toBe(true);
    expect(Sidebar.TABS.pf2edcAiLog).toEqual({ tooltip: "PF2EDC.AiActionLog.Tab", icon: "fa-solid fa-scroll" });
    expect(uiConfig.pf2edcAiLog.tabName).toBe("pf2edcAiLog");
    expect(warn).not.toHaveBeenCalled();
  });
  it("warns once when Sidebar has no TABS", () => {
    const warn = vi.fn();
    const uiConfig = {};
    expect(registerAiActionLogTab({ Sidebar: {}, AbstractSidebarTab: baseTab(), ui: uiConfig, warn })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/^pf2e-dungeon-crawl \| #1004:/);
    expect(uiConfig).toEqual({});
  });
  it("warns once for a frozen TABS", () => {
    const warn = vi.fn();
    expect(registerAiActionLogTab({ Sidebar: { TABS: Object.freeze({}) }, AbstractSidebarTab: baseTab(), ui: {}, warn })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("warns once without AbstractSidebarTab", () => {
    const warn = vi.fn();
    expect(registerAiActionLogTab({ Sidebar: { TABS: {} }, AbstractSidebarTab: undefined, ui: {}, warn })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("is idempotent", () => {
    const warn = vi.fn();
    const deps = { Sidebar: { TABS: {} }, AbstractSidebarTab: baseTab(), ui: {}, warn };
    expect(registerAiActionLogTab(deps)).toBe(true);
    expect(registerAiActionLogTab(deps)).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("createAiActionLogTab", () => {
  it("_onActivate calls base once and renders once", async () => {
    const Base = baseTab();
    const Tab = createAiActionLogTab(Base);
    const t = new Tab();
    t.render = vi.fn();
    await t._onActivate();
    expect(t.baseActivated).toBe(1);
    expect(t.render).toHaveBeenCalledTimes(1);
    expect(Tab.tabName).toBe(AI_LOG_TAB_ID);
  });
});

describe("wiring", () => {
  it("lang has the tab key", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.AiActionLog.Tab"]).toBe("AI Log");
  });
  it("module.mjs registers in the init hook", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const init = src.indexOf('Hooks.once("init"');
    expect(init).toBeGreaterThan(-1);
    expect(src.indexOf("registerAiActionLogTab(", init)).toBeGreaterThan(init);
  });
});

describe("refreshAiActionLogViews", () => {
  const mk = () => ({ win: { render: vi.fn() }, tab: { render: vi.fn() } });
  const inst = (win) => new Map([["pf2edc-ai-action-log-app", win]]);

  it("renders window and tab when the tab is active", () => {
    const { win, tab } = mk();
    refreshAiActionLogViews(inst(win), { sidebar: { tabGroups: { primary: "pf2edcAiLog" } }, pf2edcAiLog: tab });
    expect(win.render).toHaveBeenCalledTimes(1);
    expect(tab.render).toHaveBeenCalledTimes(1);
  });
  it("skips an inactive tab", () => {
    const { win, tab } = mk();
    refreshAiActionLogViews(inst(win), { sidebar: { tabGroups: { primary: "chat" } }, pf2edcAiLog: tab });
    expect(win.render).toHaveBeenCalledTimes(1);
    expect(tab.render).not.toHaveBeenCalled();
  });
  it("tolerates missing ui", () => {
    for (const ui of [undefined, {}, { sidebar: {} }]) {
      const { win } = mk();
      expect(() => refreshAiActionLogViews(inst(win), ui)).not.toThrow();
      expect(win.render).toHaveBeenCalledTimes(1);
    }
  });
  it("a throwing render is caught and the other view still renders", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { tab } = mk();
    const win = { render: vi.fn(() => { throw new Error("boom"); }) };
    refreshAiActionLogViews(inst(win), { sidebar: { tabGroups: { primary: "pf2edcAiLog" } }, pf2edcAiLog: tab });
    expect(tab.render).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("openAiActionLog tab hand-off", () => {
  const app = () => ({ setFilters: vi.fn(), render: vi.fn() });
  it("sets the tab filter without rendering it", () => {
    const tab = { setFilters: vi.fn(), render: vi.fn() };
    openAiActionLog({ combatantId: "c9" }, { instances: new Map(), create: app, tab });
    expect(tab.setFilters).toHaveBeenCalledWith({ combatantId: "c9", round: undefined });
    expect(tab.render).not.toHaveBeenCalled();
  });
  it("is a no-op with no tab", () => {
    expect(() => openAiActionLog({ combatantId: "c9" }, { instances: new Map(), create: app, tab: undefined })).not.toThrow();
  });
});

describe("module.mjs hooks use refreshAiActionLogViews", () => {
  it("no refreshAiActionLogWindow( calls remain", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain("refreshAiActionLogViews(");
    expect(src).not.toContain("refreshAiActionLogWindow(");
  });
});
