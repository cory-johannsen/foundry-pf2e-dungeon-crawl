/**
 * #1014: Foundry-side action behind the AI Action Log's Download control and
 * `api.downloadAiHistory`. Collects the run's archived encounters (#1013's
 * store), builds Markdown/JSON with the pure builders and saves the file.
 * Never throws: failures notify and return `{ ok: false }`.
 */
import { buildHistoryJson, buildHistoryMarkdown, exportFilename } from "./ai-history-export.mjs";
import { historyIdForScene, listArchivedEncounters, loadArchivedEncounter } from "./ai-history-store.mjs";
import { getRunState } from "./dungeon-runner.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const LARGE_EXPORT_CHARS = 5_000_000;

/** The run's archived encounters with their records loaded. A failing load
 * degrades that one encounter to an empty record list. */
export async function collectArchivedEncounters(
  { historyId, isGM } = {},
  { list = listArchivedEncounters, load = loadArchivedEncounter } = {},
) {
  const entries = (await list({ historyId, isGM })) ?? [];
  const out = [];
  for (const entry of entries) {
    let loaded;
    try {
      loaded = await load(entry.pageUuid);
    } catch (err) {
      console.error(`${MODULE_ID} | #1014: loading an archived encounter failed:`, err?.message);
      loaded = { records: [], names: {}, truncated: false, hasRecords: true };
    }
    out.push({
      combatId: entry.combatId,
      label: entry.label,
      recordedAt: entry.recordedAt,
      hasRecords: loaded.hasRecords,
      truncated: loaded.truncated === true || entry.truncated === true,
      records: loaded.records,
      names: loaded.names,
    });
  }
  return out;
}

/** `historyId`/`dungeonName` (#1150) pick another run than the scene's current one. */
export async function downloadAiHistory({ format = "md", historyId: runId, dungeonName: runName } = {}, deps = {}) {
  const g = deps.game ?? globalThis.game;
  const ui = deps.ui ?? globalThis.ui;
  const cnv = deps.canvas ?? globalThis.canvas;
  const notify = (level, key, data) => {
    const text = data ? g?.i18n?.format?.(key, data) : g?.i18n?.localize?.(key);
    ui?.notifications?.[level]?.(text ?? key);
  };
  try {
    const fmt = format === "json" ? "json" : "md";
    const isGM = g?.user?.isGM === true;
    const scene = cnv?.scene;
    const historyId = runId || historyIdForScene(scene?.id, { getRunState: deps.getRunState ?? getRunState });
    const collect = deps.collect ?? collectArchivedEncounters;
    const encounters = await collect({ historyId, isGM });
    if (!encounters?.length) {
      notify("warn", "PF2EDC.AiActionLog.DownloadNone");
      return { ok: false, reason: "none" };
    }
    const now = deps.now ?? (() => new Date());
    const dungeonName = runName || scene?.name || "run";
    const exportedAt = now().toISOString();
    const text =
      fmt === "json"
        ? JSON.stringify(buildHistoryJson(encounters, { isGM, dungeonName, historyId, exportedAt }), null, 2)
        : buildHistoryMarkdown(encounters, { isGM, dungeonName, exportedAt });
    const filename = exportFilename({ dungeonName, format: fmt, now: now() });
    if (text.length > LARGE_EXPORT_CHARS) notify("warn", "PF2EDC.AiActionLog.DownloadLarge");
    const save = deps.saveDataToFile ?? globalThis.foundry?.utils?.saveDataToFile;
    save(text, fmt === "json" ? "application/json" : "text/markdown", filename);
    notify("info", "PF2EDC.AiActionLog.DownloadDone", { filename });
    return { ok: true, filename, bytes: text.length };
  } catch (err) {
    console.error(`${MODULE_ID} | #1014: downloading the AI action history failed:`, err?.message);
    notify("error", "PF2EDC.AiActionLog.DownloadFailed");
    return { ok: false, reason: "error" };
  }
}
