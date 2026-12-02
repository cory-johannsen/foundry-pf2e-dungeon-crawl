/**
 * #1013: reads the structured records #953's archive pages carry
 * (`flags.pf2e-dungeon-crawl.aiHistory.records`) for the AI Action Log
 * window's History mode. Visibility follows journal ownership: a GM reads the
 * run's `gm` journal, everyone else the `public` one, so a player never
 * receives GM-only records. No top-level Foundry access; reads are
 * injectable (`deps = { journals, fromUuidSync }`). Nothing here throws.
 */
import { findRunJournal } from "./ai-history-journals.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function aiHistoryFlag(page) {
  const viaGetter = typeof page?.getFlag === "function" ? page.getFlag(MODULE_ID, "aiHistory") : undefined;
  return viaGetter ?? page?.flags?.[MODULE_ID]?.aiHistory ?? null;
}

function pagesOf(journal) {
  const pages = journal?.pages;
  if (!pages) return [];
  if (Array.isArray(pages.contents)) return pages.contents;
  return Array.from(pages);
}

/** The id the run's journals are filed under: the run's `aiHistoryId`, a
 * per-scene standalone id with no run, null with no scene. `getRunState` is
 * injected so this file imports nothing from the runner. */
export function historyIdForScene(sceneId, { getRunState } = {}) {
  try {
    if (!sceneId) return null;
    const run = getRunState?.(sceneId);
    if (!run) return `standalone-${sceneId}`;
    return run.aiHistoryId || `standalone-${sceneId}`;
  } catch {
    return null;
  }
}

/** The run's archived encounters this viewer may open, newest first. */
export function listArchivedEncounters({ historyId, isGM } = {}, deps = {}) {
  try {
    if (!historyId) return [];
    const journals = deps.journals ?? globalThis.game?.journal;
    const journal = findRunJournal(historyId, isGM === true ? "gm" : "public", { journals });
    if (!journal) return [];
    const entries = [];
    for (const page of pagesOf(journal)) {
      const flag = aiHistoryFlag(page);
      if (!flag?.combatId) continue;
      entries.push({
        combatId: flag.combatId,
        label: typeof flag.label === "string" ? flag.label : "",
        recordedAt: flag.recordedAt,
        pageUuid: page.uuid ?? `JournalEntry.${journal.id}.JournalEntryPage.${page.id}`,
        hasRecords: Array.isArray(flag.records),
        truncated: flag.truncated === true,
      });
    }
    const finite = (e) => Number.isFinite(e.recordedAt);
    return entries
      .map((e, i) => ({ e, i }))
      .sort((a, b) => {
        if (finite(a.e) !== finite(b.e)) return finite(a.e) ? -1 : 1;
        if (finite(a.e) && a.e.recordedAt !== b.e.recordedAt) return b.e.recordedAt - a.e.recordedAt;
        return a.i - b.i;
      })
      .map(({ e }) => e);
  } catch (err) {
    console.error(`${MODULE_ID} | #1013: listing archived AI encounters failed:`, err?.message);
    return [];
  }
}

/** One archived encounter's records and name map; empty on any failure. */
export function loadArchivedEncounter(pageUuid, deps = {}) {
  const empty = { records: [], names: {}, truncated: false, hasRecords: false };
  try {
    const fromUuidSync = deps.fromUuidSync ?? globalThis.fromUuidSync;
    const flag = aiHistoryFlag(fromUuidSync?.(pageUuid));
    if (!flag || !Array.isArray(flag.records)) return empty;
    const names = flag.names && typeof flag.names === "object" && !Array.isArray(flag.names) ? flag.names : {};
    return {
      records: flag.records.filter((r) => r && typeof r === "object" && !Array.isArray(r)),
      names,
      truncated: flag.truncated === true,
      hasRecords: true,
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #1013: loading an archived AI encounter failed:`, err?.message);
    return empty;
  }
}

/** The select option text for an archived encounter. */
export function archiveEntryLabel(entry) {
  const base = entry?.label || "Encounter";
  return entry?.hasRecords ? base : `${base} (no structured data)`;
}
