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
        await download({ format, historyId, dungeonName });
      },
    };
    if (!structured) entry.tooltip = NO_DATA_TEXT;
    return entry;
  });
}
