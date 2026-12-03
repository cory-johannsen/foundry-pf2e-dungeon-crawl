/**
 * #1013: reads the structured records #953's archive pages carry
 * (`flags.pf2e-dungeon-crawl.aiHistory.records`) for the AI Action Log
 * window's History mode. Visibility follows journal ownership: a GM reads the
 * run's `gm` journal, everyone else the `public` one, so a player never
 * receives GM-only records. No top-level Foundry access; reads are
 * injectable (`deps = { journals, fromUuidSync }`). Nothing here throws.
 */
import { createdTime, findRunJournal } from "./ai-history-journals.mjs";
import { dungeonNameFromJournalName } from "./ai-history-pages.mjs";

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

function listOf(collection) {
  if (!collection) return [];
  if (Array.isArray(collection.contents)) return collection.contents;
  return Array.from(collection);
}

function defaultFormatDate(ms) {
  return new Intl.DateTimeFormat(globalThis.game?.i18n?.lang || undefined, { dateStyle: "medium" }).format(new Date(ms));
}

function journalUuidOf(journal) {
  return journal.uuid ?? `JournalEntry.${journal.id}`;
}

/**
 * #1150: every run whose AI-history journal this user can open, newest first.
 * The current run is always present (so the selector has its default) unless
 * `currentHistoryId` is null. A GM sees the `gm` journal (else the `public`
 * one); anyone else only the `public` one -- a GM-only run is never returned
 * to a non-GM. Never throws.
 */
export function listArchivedRuns({ isGM, currentHistoryId = null } = {}, deps = {}) {
  try {
    const journals = deps.journals ?? globalThis.game?.journal;
    const scenes = deps.scenes ?? globalThis.game?.scenes;
    const formatDate = deps.formatDate ?? defaultFormatDate;
    const canOpen =
      deps.canOpen ??
      ((j) => (isGM === true ? true : typeof j.testUserPermission === "function" ? j.testUserPermission(globalThis.game?.user, "OBSERVER") : true));
    const ids = [];
    for (const j of listOf(journals)) {
      const flag = aiHistoryFlag(j);
      if (typeof flag?.historyId !== "string" || !flag.historyId) continue;
      if (flag.kind !== "public" && flag.kind !== "gm") continue;
      if (!ids.includes(flag.historyId)) ids.push(flag.historyId);
    }
    const runs = [];
    for (const historyId of ids) {
      let journal = null;
      if (isGM === true) journal = findRunJournal(historyId, "gm", { journals });
      if (journal && !canOpen(journal)) journal = null;
      if (!journal) {
        journal = findRunJournal(historyId, "public", { journals });
        if (journal && !canOpen(journal)) journal = null;
      }
      if (!journal) continue;
      runs.push(summarizeRun(historyId, journal, { scenes, formatDate, currentHistoryId }));
    }
    if (currentHistoryId && !runs.some((r) => r.historyId === currentHistoryId)) {
      const dungeonName = deps.currentDungeonName ?? globalThis.canvas?.scene?.name ?? "Unknown dungeon";
      runs.push({
        historyId: currentHistoryId,
        label: runLabel({ dungeonName, date: "", count: 0, current: true }),
        dungeonName,
        createdTime: null,
        encounterCount: 0,
        hasRecords: false,
        isCurrent: true,
        journalUuid: null,
        kind: null,
      });
    }
    return runs
      .map((r, i) => ({ r, i }))
      .sort((a, b) => {
        const fa = Number.isFinite(a.r.createdTime);
        const fb = Number.isFinite(b.r.createdTime);
        if (fa !== fb) return fa ? -1 : 1;
        if (fa && a.r.createdTime !== b.r.createdTime) return b.r.createdTime - a.r.createdTime;
        return a.i - b.i;
      })
      .map(({ r }) => r);
  } catch (err) {
    console.error(`${MODULE_ID} | #1150: listing archived AI runs failed:`, err?.message);
    return [];
  }
}

function runLabel({ dungeonName, date, count, current }) {
  const parts = [dungeonName];
  if (date) parts.push(date);
  parts.push(`${count} encounter${count === 1 ? "" : "s"}`);
  return parts.join(" · ") + (current ? " (current)" : "");
}

function summarizeRun(historyId, journal, { scenes, formatDate, currentHistoryId }) {
  const flag = aiHistoryFlag(journal);
  let encounterCount = 0;
  let hasRecords = false;
  for (const page of pagesOf(journal)) {
    try {
      const pf = aiHistoryFlag(page);
      if (!pf?.combatId) continue;
      encounterCount += 1;
      if (Array.isArray(pf.records)) hasRecords = true;
    } catch {
      /* skip malformed page */
    }
  }
  const dungeonName =
    dungeonNameFromJournalName(journal.name) ??
    (flag?.sceneId ? scenes?.get?.(flag.sceneId)?.name : null) ??
    "Unknown dungeon";
  const time = createdTime(journal);
  const known = time > 0;
  let date = "";
  if (known) {
    try {
      date = formatDate(time) ?? "";
    } catch {
      date = "";
    }
  }
  const isCurrent = historyId === currentHistoryId;
  return {
    historyId,
    label: runLabel({ dungeonName, date, count: encounterCount, current: isCurrent }),
    dungeonName,
    createdTime: known ? time : null,
    encounterCount,
    hasRecords,
    isCurrent,
    journalUuid: journalUuidOf(journal),
    kind: flag.kind,
  };
}

/**
 * #1236: which run History should open on. Returns the remembered `stored.viewed`
 * only when it was stored under the same current run (a new run resets) and the
 * run still exists in `runs` (entries `{ historyId }` or plain ids); otherwise the
 * current run, else the newest run, else null. Pure; never throws or mutates.
 */
export function resolveRememberedRun({ stored, currentHistoryId = null, runs } = {}) {
  const list = Array.isArray(runs) ? runs : [];
  const idOf = (r) => (typeof r === "string" ? r : r?.historyId);
  const fallback = currentHistoryId || (list.length ? idOf(list[0]) ?? null : null);
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return fallback;
  if (typeof stored.viewed !== "string" || !stored.viewed) return fallback;
  if ((stored.current ?? null) !== (currentHistoryId ?? null)) return fallback;
  return list.some((r) => idOf(r) === stored.viewed) ? stored.viewed : fallback;
}
