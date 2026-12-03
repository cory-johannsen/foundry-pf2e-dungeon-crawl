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
 */
import { downloadAiHistory } from "./ai-history-download.mjs";
import { dungeonNameFromJournalName } from "./ai-history-pages.mjs";
import { listArchivedEncounters } from "./ai-history-store.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const FORMAT_SETTING = "aiHistoryDownloadFormat";
export const NO_DATA_TEXT = "This run has no structured data to export";

const FORMATS = {
  md: { action: "aiHistoryDownloadMd", icon: "fa-solid fa-file-lines", label: "Download Markdown" },
  json: { action: "aiHistoryDownloadJson", icon: "fa-solid fa-file-code", label: "Download JSON" },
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

/** Menu entries for a sheet's document; [] unless it is an AI-history journal. */
export function buildJournalDownloadControls({ document, isGM = false, preference = "md", deps = {} } = {}) {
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
  return order.map((format) => {
    const spec = FORMATS[format];
    const entry = {
      action: spec.action,
      icon: spec.icon,
      label: format === preferred ? `✓ ${spec.label}` : spec.label,
      visible: true,
      onClick: async () => {
        if (!structured) {
          ui?.notifications?.info?.(NO_DATA_TEXT);
          return;
        }
        const result = await download({ format, historyId, dungeonName });
        if (result?.ok) {
          try {
            await deps.onDownloaded?.(format);
          } catch (err) {
            console.error(`${MODULE_ID} | #1152: remembering the download format failed:`, err?.message);
          }
        }
      },
    };
    if (!structured) entry.tooltip = NO_DATA_TEXT;
    return entry;
  });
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
