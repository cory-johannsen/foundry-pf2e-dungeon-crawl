import { AiActionLogViewMixin, MODULE_ID } from "./ai-action-log-core.mjs";
import { AI_LOG_TAB_ID } from "./ai-action-log-tab.mjs";
import { advanceRoundState, buildAiLogView, parseRoundKey, roundCounts } from "./ai-action-log-view.mjs";
import {
  archiveEntryLabel,
  historyIdForScene,
  listArchivedEncounters,
  listArchivedRuns,
  loadArchivedEncounter,
  resolveRememberedRun,
} from "../ai-history-store.mjs";
import { downloadAiHistory } from "../ai-history-download.mjs";
import { getRunState } from "../dungeon-runner.mjs";

export { isScrolledToBottom, aiLogCombat, panToLogToken } from "./ai-action-log-core.mjs";

const APP_ID = "pf2edc-ai-action-log-app";
/** #1236: the hidden client setting holding the last-viewed History run, `{ viewed, current }`. */
const LAST_RUN_SETTING = "aiHistoryLastRun";
const settingsLastRunStore = {
  readLastRun: () => globalThis.game?.settings?.get?.(MODULE_ID, LAST_RUN_SETTING),
  writeLastRun: (value) => globalThis.game?.settings?.set?.(MODULE_ID, LAST_RUN_SETTING, value),
};

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** #950: re-renders an open AiActionLogApp window (the window half of #1004's refreshAiActionLogViews) (module.mjs's combat
 * hooks). `instances` is `foundry.applications.instances`, injectable for
 * tests, same convention as #852's refreshMarchingOrderWindow. Never
 * throws into the combat pipeline. */
export function refreshAiActionLogWindow(instances) {
  try {
    const app = instances?.get?.(APP_ID);
    // #1013: History is a snapshot -- only Current follows live changes.
    if (typeof app?.onLiveChange === "function") app.onLiveChange();
    else app?.render();
  } catch (err) {
    console.error(`${MODULE_ID} | #950: refreshing the AI action log failed:`, err?.message);
  }
}

/** #1013: a new archive page (#953) for the window's run adds an entry to
 * History's select. `instances` is `foundry.applications.instances`. Never
 * throws. */
export function refreshAiActionLogHistory(page, instances) {
  try {
    const flag = page?.flags?.[MODULE_ID]?.aiHistory;
    if (!flag?.combatId) return false;
    const historyId =
      page.parent?.getFlag?.(MODULE_ID, "aiHistory")?.historyId ?? page.parent?.flags?.[MODULE_ID]?.aiHistory?.historyId;
    const app = instances?.get?.(APP_ID);
    app?.onArchiveChange?.(historyId);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1013: refreshing the AI action log History failed:`, err?.message);
    return false;
  }
}

/** #1150: a run journal was created or deleted: History's run select refreshes
 * without moving the selection. Never throws. */
export function refreshAiActionLogRuns(entry, instances) {
  try {
    const flag = entry?.flags?.[MODULE_ID]?.aiHistory ?? entry?.getFlag?.(MODULE_ID, "aiHistory");
    if (!flag?.historyId) return false;
    instances?.get?.(APP_ID)?.onRunsChange?.();
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1150: refreshing the AI action log runs failed:`, err?.message);
    return false;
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
    actions: { ...super.DEFAULT_OPTIONS.actions, setMode: onSetMode, downloadHistory: onDownloadHistory, openRunJournal: onOpenRunJournal },
  };

  // #1013: History mode -- the current run's archived encounters (#953's
  // pages carry the structured records). Window-only; the sidebar tab stays Current.
  #mode = "current";
  #historyId = null;
  // #1150: the run being viewed (null = the current run, #historyId).
  #historyRunId = null;
  // #1153: the encounter History resolved as selected.
  #selectedEncounterId = null;
  // #1236: injectable { readLastRun(), writeLastRun(value) }; failures are swallowed.
  lastRunStore = settingsLastRunStore;
  #viewedRun = null;
  #encounterId = null;
  #historyRoundState = null;

  get mode() {
    return this.#mode;
  }

  /** Switches Current/History. Filters belong to the mode, so they clear.
   * Doesn't render; callers render once. */
  setMode(mode) {
    const next = mode === "history" ? "history" : "current";
    this.#mode = next;
    this.#historyId =
      next === "history" ? historyIdForScene(globalThis.canvas?.scene?.id, { getRunState }) ?? null : null;
    this.#historyRunId = next === "history" ? this.#rememberedRunId() : null;
    this.#viewedRun = null;
    this.#encounterId = null;
    this.#historyRoundState = null;
    this.setFilters({ combatantId: null, round: null });
  }

  /** #1236: the run History opens on (null = the current run), from the remembered choice. */
  #rememberedRunId() {
    try {
      let stored = {};
      try {
        stored = this.lastRunStore.readLastRun() ?? {};
      } catch (err) {
        console.debug(`${MODULE_ID} | #1236: reading the last History run failed:`, err?.message);
      }
      const isGM = game.user?.isGM === true;
      const runs = listArchivedRuns({ isGM, currentHistoryId: this.#historyId });
      const chosen = resolveRememberedRun({ stored, currentHistoryId: this.#historyId, runs });
      return !chosen || chosen === this.#historyId ? null : chosen;
    } catch (err) {
      console.debug(`${MODULE_ID} | #1236: resolving the last History run failed:`, err?.message);
      return null;
    }
  }

  /** #1150: picks the archived run shown in History; clears the encounter and filters. */
  setRun(historyId) {
    this.#historyRunId = historyId && historyId !== this.#historyId ? historyId : null;
    if (historyId) {
      try {
        this.lastRunStore.writeLastRun({ viewed: historyId, current: this.#historyId ?? null });
      } catch (err) {
        console.debug(`${MODULE_ID} | #1236: saving the last History run failed:`, err?.message);
      }
    }
    this.#encounterId = null;
    this.#historyRoundState = null;
    this.setFilters({ combatantId: null, round: null });
  }

  /** #1150: the run History is showing, for Download. */
  get viewedRun() {
    return this.#mode === "history" ? this.#viewedRun : null;
  }

  /** #1153: the combatId History resolved as the selected encounter (null when none). */
  get selectedEncounterId() {
    return this.#mode === "history" ? this.#selectedEncounterId : null;
  }

  /** #1150: a run journal appeared or went away: refresh History without moving the selection. */
  onRunsChange() {
    if (this.#mode === "history") this.render();
  }

  /** Picks the archived encounter (a combatId) shown in History; clears filters. */
  setEncounter(combatId) {
    this.#encounterId = combatId || null;
    this.#historyRoundState = null;
    this.setFilters({ combatantId: null, round: null });
  }

  /** Live combat changes only touch Current. */
  onLiveChange() {
    if (this.#mode === "current") this.render();
  }

  /** A new archive page appeared: refresh History (same run only) without
   * moving the selected encounter. */
  onArchiveChange(historyId) {
    if (this.#mode !== "history") return;
    if (historyId && historyId !== (this.#historyRunId ?? this.#historyId)) return;
    this.render();
  }

  toggleRound(key) {
    if (this.#mode !== "history") return super.toggleRound(key);
    const round = parseRoundKey(key);
    const rs = this.#historyRoundState;
    if (round === undefined || !rs?.seen.has(round)) return false;
    const expanded = new Set(rs.expanded);
    if (expanded.has(round)) expanded.delete(round);
    else expanded.add(round);
    this.#historyRoundState = { ...rs, expanded };
    return true;
  }

  _shouldAutoScroll() {
    return this.#mode !== "history";
  }

  async _prepareContext() {
    if (this.#mode === "history") {
      const isGM = game.user?.isGM === true;
      const historyId = historyIdForScene(globalThis.canvas?.scene?.id, { getRunState }) ?? null;
      if (historyId === this.#historyId) return this.#historyContext(historyId, isGM);
      // The run changed under an open History view: back to Current (setMode clears the viewed run).
      this.setMode("current");
    }
    return { ...(await super._prepareContext()), mode: "current", isHistory: false, showModes: true };
  }

  #historyContext(currentId, isGM) {
    const found = listArchivedRuns({ isGM, currentHistoryId: currentId });
    const allRuns = Array.isArray(found) ? found : [];
    let viewed = this.#historyRunId ? allRuns.find((r) => r.historyId === this.#historyRunId) : null;
    // A viewed run whose journal disappeared falls back to the current run.
    if (this.#historyRunId && !viewed) {
      this.#historyRunId = null;
      this.#encounterId = null;
      this.#historyRoundState = null;
    }
    viewed ??= allRuns.find((r) => r.isCurrent) ?? allRuns[0] ?? null;
    const historyId = viewed?.historyId ?? currentId;
    this.#viewedRun = viewed ? { historyId, dungeonName: viewed.dungeonName } : null;
    const entries = listArchivedEncounters({ historyId, isGM });
    const selected = entries.find((e) => e.combatId === this.#encounterId) ?? entries[0] ?? null;
    this.#selectedEncounterId = selected?.combatId ?? null;
    const loaded = selected
      ? loadArchivedEncounter(selected.pageUuid)
      : { records: [], names: {}, truncated: false, hasRecords: false };
    const names = Object.fromEntries(
      Object.entries(loaded.names ?? {}).map(([id, name]) => [id, { name: name || "Unknown", img: null }]),
    );
    const { combatantId, round } = this.filters;
    this.#historyRoundState = advanceRoundState(this.#historyRoundState, roundCounts(loaded.records, isGM));
    const view = buildAiLogView(loaded.records, names, {
      combatantId,
      round,
      isGM,
      expandedRounds: this.#historyRoundState.expanded,
      unreadByRound: new Map(),
    });
    return {
      hasCombat: true,
      mode: "history",
      isHistory: true,
      showModes: true,
      canPan: false,
      isGM,
      runs: allRuns.map((r) => ({
        historyId: r.historyId,
        label: r.label,
        hasRecords: r.hasRecords,
        selected: r.historyId === historyId,
      })),
      noRuns: allRuns.length === 0,
      runNoStructuredData: !!viewed && !viewed.hasRecords && viewed.encounterCount > 0 && !!viewed.journalUuid,
      runJournalUuid: viewed?.journalUuid ?? null,
      historyEmpty: entries.length === 0,
      noStructuredData: !!selected && !selected.hasRecords,
      encounterDownloadDisabled: !selected || !selected.hasRecords,
      truncated: !!selected && (selected.truncated || loaded.truncated),
      encounters: entries.map((e) => ({
        combatId: e.combatId,
        label: archiveEntryLabel(e),
        selected: e.combatId === selected?.combatId,
      })),
      ...view,
    };
  }

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    this.element?.querySelector?.('select[data-pf2edc-filter="run"]')?.addEventListener("change", (event) => {
      this.setRun(event.currentTarget.value);
      this.render();
    });
    this.element?.querySelector?.('select[data-pf2edc-filter="encounter"]')?.addEventListener("change", (event) => {
      this.setEncounter(event.currentTarget.value);
      this.render();
    });
  }
}

/** #1014: Download menu button; downloadAiHistory never throws. */
function onDownloadHistory(event, target) {
  const format = target?.dataset?.format;
  // #1150: Download follows the viewed run (and its dungeon's name).
  const run = this?.viewedRun;
  const base = run ? { format, historyId: run.historyId, dungeonName: run.dungeonName } : { format };
  // #1153: "This encounter" sends the selected encounter; run scope is unchanged.
  if (target?.dataset?.scope === "encounter") return downloadAiHistory({ scope: "encounter", combatId: this?.selectedEncounterId ?? null, ...base });
  return downloadAiHistory(base);
}

/** #1150: opens the run's journal for a run without structured data. */
async function onOpenRunJournal(event, target) {
  try {
    const doc = await globalThis.fromUuid?.(target?.dataset?.uuid);
    doc?.sheet?.render(true);
  } catch (err) {
    console.error(`${MODULE_ID} | #1150: opening the run journal failed:`, err?.message);
  }
}

function onSetMode(event, target) {
  this.setMode(target?.dataset?.mode);
  this.render();
}

/** #950: opens the one AiActionLogApp, or re-renders (and re-filters) the
 * already-open one -- never a second window. The module API's entry point,
 * also used by the scene tool, the chat-card link and the macro. */
export function openAiActionLog(
  { combatantId, round, mode, combatId } = {},
  {
    instances = foundry.applications.instances,
    create = () => new AiActionLogApp(),
    tab = globalThis.ui?.[AI_LOG_TAB_ID],
  } = {},
) {
  const existing = instances?.get?.(APP_ID);
  const app = existing ?? create();
  if (mode === "history") {
    app.setMode?.("history");
    if (combatId) app.setEncounter?.(combatId);
  } else if (app.mode === "history") {
    // A live combatant link (chat card, scene tool) means Current.
    app.setMode?.("current");
  }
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
