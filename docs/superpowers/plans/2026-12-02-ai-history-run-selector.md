# AI Action Log: Browse Past Runs' History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the AI Action Log window's History mode, add a **Run** select above the encounter select that lists every run whose AI-history journal the user can open (newest first, current run marked and default), repopulates the encounter/combatant/round selects from the chosen run, lists runs without structured data with a note and journal link, and makes Download follow the viewed run.

**Architecture:** A pure `listArchivedRuns({ isGM, currentHistoryId }, deps)` in `scripts/ai-history-store.mjs` groups the flagged journals by `historyId` (same injected-`deps` pattern as `listArchivedEncounters`); `AiActionLogApp` (`scripts/ui/ai-action-log-app.mjs`) gains a viewed-run field `#historyRunId` next to the existing `#historyId` (which stays "the current run at the time History was opened"), a `setRun()` method and a `selectRun` change handler; `downloadAiHistory` / `collectArchivedEncounters` gain an optional `historyId` + `label` input; `module.mjs` adds a `createJournalEntry` hook for new runs. `listArchivedEncounters` and `loadArchivedEncounter` are reused unchanged.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 journals + `ApplicationV2`/Handlebars, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-ai-history-run-selector-design.md`

## Global Constraints

- **Existing facts (verified; #1013, #1014, #1004 have merged):** `listArchivedEncounters({ historyId, isGM }, deps)`, `loadArchivedEncounter(pageUuid, deps)`, `historyIdForScene(sceneId, { getRunState })`, `archiveEntryLabel(entry)` in `ai-history-store.mjs`; `findRunJournal(historyId, kind, { journals })` in `ai-history-journals.mjs` (duplicates -> oldest, warning; helper `createdTime(doc) = doc._stats.createdTime`, currently unexported -- export it or re-derive); journals carry `flags.pf2e-dungeon-crawl.aiHistory = { historyId, kind: "public"|"gm", sceneId }`, public `ownership.default` 2 (OBSERVER), GM 0, names `publicJournalName(d) = "AI Action History — <d>"` and `gmJournalName(d) = "AI Action Details — <d> (GM)"` (`ai-history-pages.mjs`); pages carry `aiHistory.combatId`, `records`; in `AiActionLogApp`: `#mode`, `#historyId`, `#encounterId`, `#historyRoundState`, `setMode`, `setEncounter`, `onArchiveChange(historyId)` (re-renders only for the same run), `_prepareContext` (History context only while `historyIdForScene(canvas.scene.id) === #historyId`, else back to Current), `#historyContext(historyId, isGM)`, `_onRender` binding `select[data-pf2edc-filter="encounter"]`; `refreshAiActionLogHistory(page, instances)` is wired by `Hooks.on("createJournalEntryPage", ...)` at `module.mjs` ~line 1031; the template `templates/ai-action-log.hbs` renders the encounter select (`data-pf2edc-filter="encounter"`) and the Download `<details>` in History; `downloadAiHistory({ format }, deps)` computes `historyId` from the scene (`ai-history-download.mjs` ~line 55) and `api.downloadAiHistory` is registered at `module.mjs` ~line 296.
- **Dungeon name (planning decision for the spec's open question):** derive from the **journal name** by stripping the known prefix/suffix (`"AI Action History — "`, `"AI Action Details — "` + `" (GM)"`; export the two prefix constants from `ai-history-pages.mjs` so the inverse lives beside the builders), falling back to the scene name via the flag's `sceneId` (`game.scenes.get`) and finally "Unknown dungeon". No new flag. Date: `new Intl.DateTimeFormat(locale, { dateStyle: "medium" })` on `createdTime` via an injectable `formatDate(ms)` (default uses `game.i18n.lang`), "" when `createdTime` is missing.
- **`listArchivedRuns({ isGM, currentHistoryId }, deps = { journals, scenes, formatDate }) -> [{ historyId, label, dungeonName, createdTime, encounterCount, hasRecords, isCurrent, journalUuid, kind }]`:** groups journals carrying a valid `aiHistory.historyId` + `kind`; per run picks the user's kind (`gm` for a GM, falling back to `public` when only that half exists; `public` only for non-GMs -- a GM-only half is **never** returned to a non-GM); duplicates of one kind resolve through `findRunJournal`; `encounterCount` = pages with `aiHistory.combatId`; `hasRecords` = at least one page with `Array.isArray(records)`; `label` = "`<dungeon>` · `<date>` · `<n>` encounter(s)" (singular "1 encounter"; omit the date segment when unknown) with " (current)" appended for the current run; sorted newest first by `createdTime` (missing times last, stable); the current run is **always included** even with no journals/pages (zero encounters, `journalUuid: null`, `hasRecords: false`) so the selector never lacks its default -- except when `currentHistoryId` is null; **never throws** (malformed flags/pages skipped; whole-function failure returns `[]` with a console error).
- **Window behavior:** in History the template adds `<select data-pf2edc-filter="run" aria-label=...>` above the encounter select (a new localization key `PF2EDC.AiActionLog.RunFilter`; localized strings added to `lang/en.json`: `RunFilter`, `NoRuns` "No archived runs.", `NoEncountersForRun` "No archived encounters for this run.", `RunNoStructuredData` link text "(no structured data — open the journal page)"); default selection = the current run, else the newest run; `setRun(historyId)` sets `#historyRunId`, clears the selected encounter (so the newest encounter of that run is selected by default), `#historyRoundState` and the combatant/round filters; the encounter/combatant/round selects then repopulate from the chosen run exactly as in #1013 (`#historyContext` receives the **viewed** run id; the "run changed under an open History view -> Current" guard keeps comparing the **current** run id with `#historyId`, and when it triggers also clears `#historyRunId`). A run with `hasRecords === false` is selectable and renders the note plus a link to its journal (`@UUID[<journalUuid>]{...}` enriched, or a `data-action="openRunJournal"` button calling `fromUuid(...).sheet.render(true)` -- **discover** which the existing legacy note uses and match it); an empty selected run shows "No archived encounters for this run."; a journal deleted while selected falls back to the current run on the next render. Switching back to Current is unaffected.
- **Download follows the viewed run:** `downloadAiHistory({ format, historyId?, label? }, deps)` uses `historyId` when given (default = the scene's current run, unchanged -- `api.downloadAiHistory` keeps defaulting to the current run), and the window's `onDownloadHistory` passes the viewed run's `historyId` and `dungeonName`; the filename and the document's `dungeonName` use that run's dungeon name (`exportFilename({ dungeonName, ... })`) rather than the active scene's.
- **Refresh:** `onArchiveChange(historyId)` re-renders only when the page belongs to the **viewed** run (compare against `#historyRunId ?? #historyId`); a new `createJournalEntry` hook filtered by `flags.pf2e-dungeon-crawl.aiHistory` calls a new `refreshAiActionLogRuns(entry, instances)` -> `app.onRunsChange()` which re-renders History **without** changing the selection (no-op in Current); a `deleteJournalEntry` for a run journal also calls it. Hooks never throw.
- **Visibility:** the run list uses only journals the user can open (Foundry's `document.testUserPermission(game.user, "OBSERVER")` for non-GMs, injected as `deps.canOpen`; default GM = true), so a player never sees a GM-only run or a GM page; `buildAiLogView(..., { isGM })` continues to apply #950's field rules.
- Row click-to-pan stays disabled in History. Mode and run selection live on the app instance and reset when the window closes or the current run changes. Out of scope: #1236 (remember last run), #1237 (API deep link with `historyId`), #1238 (prune runs), #1152, #1153, merging/comparing runs, editing archives.
- **Architecture impact:** `ai-history-store.mjs` newly imports the name constants from `ai-history-pages.mjs` (and `createdTime` from `ai-history-journals.mjs`, which it already imports from); `module.mjs` imports `refreshAiActionLogRuns` -- run the `update-architecture-docs` skill in the same PR (Task 4) and refresh `docs/architecture.md` if the import graph changed.
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; `tools/agent-service/` untouched; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.36 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A non-GM never gets a GM-only run (no public journal) nor a GM-kind journal's `journalUuid`, even when a GM-only half exists for a run that also has a public half (Task 1 test).
- With no archived runs at all, and a current run that has no journals yet, the selector still shows the current run and History shows "No archived encounters for this run." rather than throwing (Task 1 + 2 tests).
- Selecting an earlier run, then a new combat of the **current** run archiving, must not move the view; selecting the current run then archiving one does add the entry without changing the selected one (Task 3 test).
- The current run ending/changing (`historyId` change) while an earlier run is selected resets to Current and clears `#historyRunId` (Task 2 test).
- Download from an earlier run exports that run's encounters with that run's dungeon name, never the active scene's (Task 3 test); a run whose journal was deleted mid-view falls back to the current run (Task 2 test).

---

### Task 1: `listArchivedRuns`

**Files:**
- Modify: `scripts/ai-history-store.mjs` (`listArchivedRuns`), `scripts/ai-history-pages.mjs` (export the journal-name prefix/suffix constants and a `dungeonNameFromJournalName(name)` inverse), `scripts/ai-history-journals.mjs` (export `createdTime`)
- Test: `tests/ai-history-store.test.mjs` (extend; `ls tests | grep ai-history-store`), `tests/ai-history-pages.test.mjs` (extend)

**Interfaces:**
- `listArchivedRuns({ isGM, currentHistoryId }, deps) -> Array<{ historyId, label, dungeonName, createdTime, encounterCount, hasRecords, isCurrent, journalUuid, kind }>` per Global Constraints; `dungeonNameFromJournalName(name) -> string | null` (inverse of `publicJournalName`/`gmJournalName`, null when neither pattern matches).

- [x] **Step 1: Write failing tests** (injected journals/scenes/`formatDate`/`canOpen`): grouping by `historyId`; newest-first order with missing `createdTime` last; GM gets the `gm` journal and falls back to `public`; non-GM gets `public` only and a GM-only run is absent; duplicates resolve to the oldest; label text ("Crypt of the Fallen · 2026-10-09 · 6 encounters", singular, no-date, "(current)"); dungeon name from the journal name, then scene name via `sceneId`, then "Unknown dungeon"; `encounterCount`/`hasRecords` from pages (a page with non-array `records` does not count; a legacy run gives `hasRecords: false`); the current run included when empty and absent when `currentHistoryId` is null; malformed flags/pages skipped; an unreadable collection returns `[]` without throwing; **regression**: `listArchivedEncounters`/`loadArchivedEncounter` output unchanged.
- [x] **Step 2: Run** `npx vitest run tests/ai-history-store.test.mjs tests/ai-history-pages.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1150: list the archived AI-history runs a user can open"
```

---

### Task 2: Run select in the window

**Files:**
- Modify: `scripts/ui/ai-action-log-app.mjs` (`#historyRunId`, `setRun`, `onRunsChange`, `#historyContext` run list + viewed run, reset rules, `_onRender` binding), `templates/ai-action-log.hbs` (run select, no-runs/empty/legacy-run notes), `lang/en.json`
- Test: `tests/ai-action-log-app.test.mjs` (extend; `ls tests | grep ai-action-log-app`)

**Interfaces:**
- `AiActionLogApp#setRun(historyId)`, `AiActionLogApp#onRunsChange()`, context additions `runs: [{ historyId, label, selected, hasRecords }]`, `noRuns`, `runJournalUuid`, `runNoStructuredData`.

- [x] **Step 1: Write failing tests** (mocked DOM/`deps` as the existing History tests do): the run select appears in History only (not in Current) with the current run selected by default and runs in newest-first order; `setRun` repopulates encounters/combatants/rounds from that run and resets the encounter, round state and filters; the empty run shows the empty-state text; a legacy run shows the note and journal link and cannot be filtered; the current run changing resets to Current and clears the viewed run; a viewed run whose journal disappears falls back to the current run; window close/reopen resets; `openAiActionLog({ mode: "history", combatId })` still selects the encounter within the **current** run (backward compatible); row click-to-pan still disabled; **regression**: #1013 History for the current run (no run change) and Current mode render identically to before.
- [x] **Step 2: Run** `npx vitest run tests/ai-action-log-app.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/ai-action-log*.test.mjs tests/ai-history*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts templates lang tests
git commit -m "#1150: run selector in the AI action log's History mode"
```

---

### Task 3: Download follows the viewed run; refresh hooks

**Files:**
- Modify: `scripts/ai-history-download.mjs` (`downloadAiHistory` accepts `historyId`/`dungeonName`), `scripts/ui/ai-action-log-app.mjs` (`onDownloadHistory` passes the viewed run; `onArchiveChange` compares against the viewed run; `refreshAiActionLogRuns`), `scripts/module.mjs` (`createJournalEntry` / `deleteJournalEntry` hooks filtered by the `aiHistory` flag)
- Test: `tests/ai-history-download.test.mjs` (extend), `tests/ai-action-log-app.test.mjs` (extend), `tests/module-hooks*.test.mjs` (extend if hook wiring is tested; `grep -ln createJournalEntryPage tests`)

**Interfaces:**
- `downloadAiHistory({ format, historyId?, dungeonName? }, deps)`; `refreshAiActionLogRuns(entry, instances) -> boolean`.

- [ ] **Step 1: Write failing tests**: Download from an earlier run collects that run's encounters (the `collect` stub receives the run's `historyId`), the filename and `dungeonName` use the run's name, the macro/API call without arguments still uses the scene's current run; a new page in the viewed run re-renders and keeps the selected encounter, a page in another run does not re-render; a new run journal re-renders the run select without moving the selection (and does nothing in Current); a non-flagged journal is ignored; hook handlers never throw.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history-download.test.mjs tests/ai-action-log-app.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/ai-history*.test.mjs tests/ai-action-log*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1150: download and refresh follow the viewed run"
```

---

### Task 4: Docs and version

**Files:**
- Modify: `docs/architecture.md` (if the import graph changed), `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill; refresh `docs/architecture.md` where the import graph changed.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs module.json
git commit -m "#1150: docs and version for the run selector"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Finish two runs; open History, switch between the earlier and the current run, filter by combatant and round in each; as a player confirm only runs with a public journal are listed and only public rows show; download an earlier run and confirm its name and contents.

## Self-review

- Spec coverage: run listing, ordering, current-run default and always-included (Task 1); run select placement, repopulation, legacy-run note/link, empty states, reset and fallback rules (Task 2); Download following the viewed run, refresh hooks for pages and new runs (Task 3); visibility via journal permissions (Tasks 1-2); run summary label (Task 1); error handling throughout.
- Deviations (planning-time): the dungeon name is derived from the journal name with scene-name fallback (resolves the spec's open question without a new flag); `#historyId` keeps meaning "current run when History opened" and a new `#historyRunId` is the viewed run; deleted-journal and new-run refresh share one `onRunsChange` re-render.
- Names consistent: `listArchivedRuns`, `dungeonNameFromJournalName`, `#historyRunId`, `setRun`, `onRunsChange`, `refreshAiActionLogRuns`, `downloadAiHistory({ historyId, dungeonName })`, `data-pf2edc-filter="run"`, keys `RunFilter`/`NoRuns`/`NoEncountersForRun`/`RunNoStructuredData`.
