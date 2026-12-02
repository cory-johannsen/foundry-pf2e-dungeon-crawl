import { AiActionLogViewMixin, MODULE_ID } from "./ai-action-log-core.mjs";
import { AI_LOG_TAB_ID } from "./ai-action-log-tab.mjs";

export { isScrolledToBottom, aiLogCombat, panToLogToken } from "./ai-action-log-core.mjs";

const APP_ID = "pf2edc-ai-action-log-app";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** #950: re-renders an open AiActionLogApp window (the window half of #1004's refreshAiActionLogViews) (module.mjs's combat
 * hooks). `instances` is `foundry.applications.instances`, injectable for
 * tests, same convention as #852's refreshMarchingOrderWindow. Never
 * throws into the combat pipeline. */
export function refreshAiActionLogWindow(instances) {
  try {
    instances?.get?.(APP_ID)?.render();
  } catch (err) {
    console.error(`${MODULE_ID} | #950: refreshing the AI action log failed:`, err?.message);
  }
}

/** #1004: re-renders the open window and, only while it is the active
 * sidebar tab, the AI Log tab (an inactive tab renders on activation).
 * Never throws into the combat pipeline. */
export function refreshAiActionLogViews(instances, uiRef = globalThis.ui) {
  refreshAiActionLogWindow(instances);
  try {
    if (uiRef?.sidebar?.tabGroups?.primary === AI_LOG_TAB_ID) uiRef[AI_LOG_TAB_ID]?.render();
  } catch (err) {
    console.error(`${MODULE_ID} | #1004: refreshing the AI Log tab failed:`, err?.message);
  }
}

/** #950: whether an `updateCombat` change can alter what the window shows:
 * the log itself, or the combat becoming/stopping being the viewed one or
 * starting. Turn/round changes alone don't change the log. */
export function shouldRefreshAiActionLog(changes) {
  if (!changes || typeof changes !== "object") return false;
  if (changes.flags?.[MODULE_ID] && Object.hasOwn(changes.flags[MODULE_ID], "agentLog")) return true;
  if (changes.flags?.[MODULE_ID] && Object.hasOwn(changes.flags[MODULE_ID], "-=agentLog")) return true;
  return Object.hasOwn(changes, "active") || Object.hasOwn(changes, "started") || Object.hasOwn(changes, "scene");
}

/**
 * #950: the AI Action Log -- every AI action recorded for the current
 * combat (#925's agentLog), filterable by combatant and round, live-updating
 * with auto-scroll, click a row to pan to its token. Open to every user;
 * buildAiLogView decides what each one sees (GM-only rows and the
 * rationale/GM note/fallback tag are the GM's alone). Mirrors #852's
 * MarchingOrderApp shape.
 */
export class AiActionLogApp extends AiActionLogViewMixin(HandlebarsApplicationMixin(ApplicationV2)) {
  static DEFAULT_OPTIONS = {
    id: APP_ID,
    tag: "section",
    window: { title: "PF2EDC.AiActionLog.Title", icon: "fa-solid fa-scroll", resizable: true },
    position: { width: 480, height: 460 },
    // Foundry merges parent options; spelled out so the options object is complete standalone.
    actions: super.DEFAULT_OPTIONS.actions,
  };
}

/** #950: opens the one AiActionLogApp, or re-renders (and re-filters) the
 * already-open one -- never a second window. The module API's entry point,
 * also used by the scene tool, the chat-card link and the macro. */
export function openAiActionLog(
  { combatantId, round } = {},
  {
    instances = foundry.applications.instances,
    create = () => new AiActionLogApp(),
    tab = globalThis.ui?.[AI_LOG_TAB_ID],
  } = {},
) {
  const existing = instances?.get?.(APP_ID);
  const app = existing ?? create();
  app.setFilters({ combatantId, round });
  // #1004: the sidebar tab shares the filter but is neither rendered nor switched to.
  tab?.setFilters?.({ combatantId, round });
  app.render({ force: true });
  if (existing) existing.bringToFront?.();
  return app;
}

/** #950: the scene-control tool that opens the window -- visible to every
 * user, registered next to #852's marching-order tool. */
export function aiActionLogSceneTool(localize, open = () => openAiActionLog()) {
  return {
    name: "pf2edc-ai-action-log",
    title: localize("PF2EDC.SceneControl.AiActionLogLabel"),
    icon: "fa-solid fa-scroll",
    visible: true,
    button: true,
    // v14 fires button tools through onChange (onClick was the v13 name).
    onChange: () => open(),
    onClick: () => open(),
  };
}

/** #950: binds the "action log" link on #925's per-turn AI card to open the
 * window pre-filtered to that card's combatant (all rounds). */
export function bindAiActionLogCardLink(message, html, open = openAiActionLog) {
  if (!message?.flags?.[MODULE_ID]?.agentTurnCard) return false;
  const link = html?.querySelector?.("[data-pf2edc-open-ai-log]");
  if (!link) return false;
  link.addEventListener("click", (event) => {
    event.preventDefault?.();
    try {
      open({ combatantId: link.dataset?.combatantId || null, round: null });
    } catch (err) {
      console.error(`${MODULE_ID} | #950: opening the AI action log failed:`, err?.message);
    }
  });
  return true;
}
