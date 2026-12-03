/**
 * #1152: "Download Markdown" / "Download JSON" entries in the header-controls
 * menu of every AI-history journal sheet (public and GM journals of any run).
 *
 * Discovery (Foundry 14.368 ApplicationV2; the client source is not in this
 * repo, so this follows the documented API): header controls are built by
 * `ApplicationV2#_getHeaderControls` on every render, and the result is passed
 * to `Hooks.callAll("getHeaderControlsApplicationV2", app, controls)` exactly
 * once per sheet (class-specific `getHeaderControls<Class>` hooks fire once per
 * class in the inheritance chain, so they would duplicate). We register on the
 * generic hook only and filter by the sheet's document flag. A control entry is
 * `{ icon, label, action, visible, onClick }`; `onClick` fires on click. Entries
 * are de-duplicated by `action`, so a re-render never stacks them.
 *
 * #1153 discovery (same caveat: client source not in this repo): the journal
 * entry sheet (`JournalEntrySheet`, ApplicationV2) exposes the page it is
 * showing as `sheet.pageIndex` (an index into the document's sorted pages;
 * the visible page element also carries `data-page-id`). Both are read at
 * click time, `deps.viewedPage(sheet)` overriding for tests. This needs a live
 * confirmation in-game (ticket goes to verification).
 */
import { downloadAiHistory } from "./ai-history-download.mjs";
import { dungeonNameFromJournalName } from "./ai-history-pages.mjs";
import { listArchivedEncounters } from "./ai-history-store.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const FORMAT_SETTING = "aiHistoryDownloadFormat";
export const NO_DATA_TEXT = "This run has no structured data to export";

export const ENCOUNTER_HINT = "Open an encounter page to export just that encounter.";

const FORMATS = {
  md: { icon: "fa-solid fa-file-lines", name: "Markdown", run: "aiHistoryDownloadRunMd", encounter: "aiHistoryDownloadEncounterMd" },
  json: { icon: "fa-solid fa-file-code", name: "JSON", run: "aiHistoryDownloadRunJson", encounter: "aiHistoryDownloadEncounterJson" },
};

/** The stored format preference; anything but "json" is Markdown. Never throws. */
export function readDownloadPreference(getSetting) {
  try {
    return getSetting?.() === "json" ? "json" : "md";
  } catch {
    return "md";
  }
}

/** At least one archived encounter of the run carries structured records (page flags only). */
export function hasStructuredData(historyId, isGM, deps = {}) {
  const list = deps.listArchivedEncounters ?? listArchivedEncounters;
  return (list({ historyId, isGM }) ?? []).some((e) => e?.hasRecords === true);
}

function aiHistoryFlag(document) {
  if (!document) return null;
  const viaGetter = typeof document.getFlag === "function" ? document.getFlag(MODULE_ID, "aiHistory") : undefined;
  return viaGetter ?? document.flags?.[MODULE_ID]?.aiHistory ?? null;
}

/**
 * #1153: the encounter the sheet is showing, `{ combatId, historyId }`, or null
 * (no page, no `combatId`, or any lookup failure). Called at click time.
 */
export function resolveViewedEncounter(sheet, deps = {}) {
  try {
    const document = sheet?.document;
    const historyId = aiHistoryFlag(document)?.historyId;
    let page = null;
    if (typeof deps.viewedPage === "function") page = deps.viewedPage(sheet);
    else {
      const pages = document?.pages?.contents ?? (Array.isArray(document?.pages) ? document.pages : []);
      const sorted = [...pages].sort((a, b) => (a?.sort ?? 0) - (b?.sort ?? 0));
      const byIndex = Number.isInteger(sheet?.pageIndex) ? sorted[sheet.pageIndex] ?? pages[sheet.pageIndex] : null;
      const domId = sheet?.element?.querySelector?.("[data-page-id]")?.dataset?.pageId;
      page = byIndex ?? (domId ? document?.pages?.get?.(domId) : null) ?? null;
    }
    const combatId = aiHistoryFlag(page)?.combatId;
    if (typeof combatId !== "string" || !combatId || typeof historyId !== "string" || !historyId) return null;
    return { combatId, historyId };
  } catch (err) {
    console.error(`${MODULE_ID} | #1153: resolving the viewed encounter failed:`, err?.message);
    return null;
  }
}

/** Menu entries for a sheet's document; [] unless it is an AI-history journal. */
export function buildJournalDownloadControls({ document, isGM = false, preference = "md", sheet, deps = {} } = {}) {
  const flag = aiHistoryFlag(document);
  const historyId = flag?.historyId;
  if (typeof historyId !== "string" || !historyId) return [];
  const ui = deps.ui ?? globalThis.ui;
  const download = deps.downloadAiHistory ?? downloadAiHistory;
  const scenes = deps.scenes ?? globalThis.game?.scenes;
  const dungeonName =
    dungeonNameFromJournalName(document.name) ?? (flag.sceneId ? scenes?.get?.(flag.sceneId)?.name : null) ?? "run";
  const structured = hasStructuredData(historyId, isGM, deps);
  const preferred = preference === "json" ? "json" : "md";
  const order = preferred === "json" ? ["json", "md"] : ["md", "json"];
  const remember = async (format) => {
    try {
      await deps.onDownloaded?.(format);
    } catch (err) {
      console.error(`${MODULE_ID} | #1152: remembering the download format failed:`, err?.message);
    }
  };
  const label = (format, text) => (format === preferred ? `✓ ${text}` : text);
  const runEntries = order.map((format) => {
    const spec = FORMATS[format];
    const entry = {
      action: spec.run,
      icon: spec.icon,
      label: label(format, `Download run as ${spec.name}`),
      visible: true,
      onClick: async () => {
        if (!structured) {
          ui?.notifications?.info?.(NO_DATA_TEXT);
          return;
        }
        const result = await download({ format, historyId, dungeonName });
        if (result?.ok) await remember(format);
      },
    };
    if (!structured) entry.tooltip = NO_DATA_TEXT;
    return entry;
  });
  // #1153: the viewed page is resolved at click time so paging takes effect.
  const encounterEntries = order.map((format) => {
    const spec = FORMATS[format];
    const entry = {
      action: spec.encounter,
      icon: spec.icon,
      label: label(format, `Download this encounter as ${spec.name}`),
      visible: true,
      onClick: async () => {
        const viewed = resolveViewedEncounter(sheet, deps);
        if (!viewed) {
          ui?.notifications?.info?.(ENCOUNTER_HINT);
          return;
        }
        const result = await download({ format, scope: "encounter", combatId: viewed.combatId, historyId: viewed.historyId, dungeonName });
        if (result?.ok) await remember(format);
      },
    };
    if (!resolveViewedEncounter(sheet, deps)) entry.tooltip = ENCOUNTER_HINT;
    return entry;
  });
  return [...runEntries, ...encounterEntries];
}

/**
 * Adds the download entries to every journal sheet's header controls. `deps`
 * (all optional, for tests): getSetting(key), setSetting(key, value), isGM(),
 * plus the builder's deps. The audience follows the current user's role.
 */
export function registerJournalDownloadControls(Hooks, deps = {}) {
  const getSetting = deps.getSetting ?? ((key) => globalThis.game?.settings?.get?.(MODULE_ID, key));
  const setSetting = deps.setSetting ?? ((key, value) => globalThis.game?.settings?.set?.(MODULE_ID, key, value));
  const isGMNow = deps.isGM ?? (() => globalThis.game?.user?.isGM === true);
  Hooks.on("getHeaderControlsApplicationV2", (app, controls) => {
    try {
      const document = app?.document;
      if (!document || !Array.isArray(controls)) return;
      const entries = buildJournalDownloadControls({
        document,
        isGM: isGMNow(),
        preference: readDownloadPreference(() => getSetting(FORMAT_SETTING)),
        sheet: app,
        deps: { ...deps, onDownloaded: (format) => setSetting(FORMAT_SETTING, format) },
      });
      for (const entry of entries) {
        if (!controls.some((c) => c?.action === entry.action)) controls.push(entry);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1152: adding the journal download entries failed:`, err?.message);
    }
  });
}
