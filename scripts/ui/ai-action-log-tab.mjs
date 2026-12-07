import { AiActionLogViewMixin, MODULE_ID } from "./ai-action-log-core.mjs";

export const AI_LOG_TAB_ID = "pf2edcAiLog";

/** #1004: builds the sidebar tab class over Foundry's AbstractSidebarTab.
 * AbstractSidebarTab alone doesn't implement _renderHTML/_replaceHTML (Foundry
 * 14 refuses to render it), so it is wrapped in HandlebarsApplicationMixin
 * (injectable for tests) before the shared view mixin, which then supplies
 * PARTS/_prepareContext exactly as for the window. */
export function createAiActionLogTab(
  AbstractSidebarTab,
  HandlebarsApplicationMixin = globalThis.foundry?.applications?.api?.HandlebarsApplicationMixin,
) {
  if (typeof HandlebarsApplicationMixin !== "function") throw new Error("HandlebarsApplicationMixin is unavailable");
  return class AiActionLogTab extends AiActionLogViewMixin(HandlebarsApplicationMixin(AbstractSidebarTab)) {
    static tabName = AI_LOG_TAB_ID;

    static DEFAULT_OPTIONS = {
      // #1704: Foundry mounts a sidebar tab by replacing the sidebar's
      // placeholder element whose id is the tab name (core: "chat", "combat").
      // A different id matches no placeholder and the tab fell through to a
      // child of <body>, shrinking #interface.
      id: AI_LOG_TAB_ID,
      classes: ["pf2edc-ai-action-log-tab"],
      window: { title: "PF2EDC.AiActionLog.Title", icon: "fa-solid fa-scroll" },
    };

    /** An inactive tab isn't rendered on log changes, so render on activation. */
    async _onActivate(...args) {
      await super._onActivate?.(...args);
      this.render();
    }
  };
}

/** #1004: registers the AI Log sidebar tab. Never throws; on any failure
 * warns once and leaves the window as the only entry point. */
export function registerAiActionLogTab({
  Sidebar = globalThis.foundry?.applications?.sidebar?.Sidebar,
  AbstractSidebarTab = globalThis.foundry?.applications?.sidebar?.AbstractSidebarTab,
  HandlebarsApplicationMixin = globalThis.foundry?.applications?.api?.HandlebarsApplicationMixin,
  ui: uiConfig = globalThis.CONFIG?.ui,
  warn = console.warn,
} = {}) {
  try {
    const tabs = Sidebar?.TABS;
    if (tabs && typeof tabs === "object" && Object.hasOwn(tabs, AI_LOG_TAB_ID) && uiConfig?.[AI_LOG_TAB_ID]) {
      return true;
    }
    if (!tabs || typeof tabs !== "object" || Object.isFrozen(tabs) || !Object.isExtensible(tabs)) {
      throw new Error("Sidebar.TABS is missing or not writable");
    }
    if (typeof AbstractSidebarTab !== "function") throw new Error("AbstractSidebarTab is unavailable");
    if (!uiConfig || typeof uiConfig !== "object") throw new Error("CONFIG.ui is unavailable");
    tabs[AI_LOG_TAB_ID] = { tooltip: "PF2EDC.AiActionLog.Tab", icon: "fa-solid fa-scroll" };
    uiConfig[AI_LOG_TAB_ID] = createAiActionLogTab(AbstractSidebarTab, HandlebarsApplicationMixin);
    return true;
  } catch (err) {
    warn(`${MODULE_ID} | #1004: registering the AI Log sidebar tab failed:`, err?.message ?? err);
    return false;
  }
}
