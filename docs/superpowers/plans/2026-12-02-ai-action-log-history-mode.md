# AI Action Log: History Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The #950 AI Action Log window gets a **Current | History** toggle; History lists the current run's archived encounters and shows any of them with the same combatant/round filters and round groups, reading structured records stored on the #953 archive pages.

**Architecture:** The archive step (`archiveAiLogToJournals`) additionally stores `records` (+ `names`, `label`, `round`, `recordedAt`, `truncated`) in each page's `aiHistory` flag, public pages holding only `visibleRecords(all, false)`. A new `scripts/ai-history-store.mjs` lists a run's archived encounters and loads one's records (visibility follows journal ownership). `AiActionLogApp` gains mode/encounter state and feeds archived records to the unchanged pure `buildAiLogView`; live refresh only touches Current, and a `createJournalEntryPage` hook refreshes History when a new archive page for the run appears.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 journals + `ApplicationV2`/Handlebars, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-action-log-history-mode-design.md`

**Sequencing:** #1004 (sidebar tab, planned) refactors `ai-action-log-app.mjs` into a shared mixin and adds `refreshAiActionLogViews`; this plan edits the same file and the same `module.mjs` hooks. Prefer merging #1004 first. Either order works: Task 3 puts all History logic in `AiActionLogApp` itself (History is window-only), overriding `_prepareContext` when `#mode === "history"` and delegating to `super._prepareContext()` otherwise, and routes live refresh through a new method `AiActionLogApp#onLiveChange()` that both the old `refreshAiActionLogWindow` and #1004's `refreshAiActionLogViews` call for the window. If #1004 has merged, the worker rebases and calls `onLiveChange` from `refreshAiActionLogViews`.

## Global Constraints

- #953 HTML page content is **unchanged**; only the page flag grows. Pages archived before this change have no `records` and appear in History as a legacy entry (`hasRecords: false`) -- nothing breaks.
- Public page `records = visibleRecords(allRecords, false)` (from `scripts/ui/ai-action-log-view.mjs`); GM page `records = allRecords`. A non-GM must never receive GM-only fields in History: the window reads only the journal the user can see (GM -> the `gm` journal, everyone else -> `public`), then `buildAiLogView(..., { isGM })` applies #950's rules again.
- Caps: `AI_HISTORY_RECORDS_CAP = 400` records per page (newest kept) and `AI_HISTORY_RECORDS_BYTE_BUDGET = 200000` (JSON length of `records`; oldest records dropped until it fits); either trim sets `truncated: true`.
- Archive failures stay swallowed (#953's catch in `archiveCombatAiLog`); History never throws into the UI (empty state instead).
- Current run only (other runs: #1150). No editing/deleting archived pages. No HTML parsing of legacy pages.
- History is a snapshot: no auto-scroll, no unread badges, row click-to-pan disabled (no `selectRow` action, no pointer cursor).
- `api.openAiActionLog({ mode: "history", combatId? })` and existing entry points (scene tool, chat link, macro) stay additive/backward compatible; they open Current unless `mode:"history"`.
- **Architecture impact:** `ai-history-journals.mjs` newly imports `ui/ai-action-log-view.mjs` (`visibleRecords`), new `ai-history-store.mjs` (imports nothing from `scripts/` except none -- it takes deps), and `ai-action-log-app.mjs` imports `ai-history-store.mjs` and `dungeon-runner.mjs`'s `getRunState` -> run the `update-architecture-docs` skill in the same PR and refresh `docs/architecture.md`.
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change, no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.129.6 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A player opening History for a combat whose public page was skipped (all-hidden actors) sees no entry for it and never a GM-only row (Task 2 + Task 3 tests).
- Legacy page without `records`, a page whose `records` is not an array, and an entry with `truncated:true` each render an empty-state/notice and never throw (Task 2 + 3 tests).
- A new combat starting while History is open must not switch the view or re-render it; the new archive page appearing adds a select entry without changing the selected encounter (Task 3 test).
- The run changing (`historyId` differs) resets mode to Current and clears the selected encounter and filters (Task 3 test).
- Archived rows lack live combatants: names come from the stored `names` map, a missing name renders "Unknown", and no portrait/pan is attempted (Task 3 test).

---

### Task 1: Archive amendment -- store structured records on each page

**Files:**
- Modify: `scripts/ai-history-journals.mjs` (`addPage` ~line 131, `archiveAiLogToJournals` ~line 160), `scripts/dungeon-combat.mjs` (`archiveCombatAiLog` call ~line 1118: pass `round`)
- Test: `tests/ai-history-archive.test.mjs`

**Interfaces:**
- Produces in `ai-history-journals.mjs`:
  - `AI_HISTORY_RECORDS_CAP = 400`, `AI_HISTORY_RECORDS_BYTE_BUDGET = 200000` (exported).
  - `trimArchivedRecords(records, { cap = AI_HISTORY_RECORDS_CAP, byteBudget = AI_HISTORY_RECORDS_BYTE_BUDGET } = {}) -> { records, truncated }` (pure): keeps the newest `cap`, then drops oldest while `JSON.stringify(records).length > byteBudget`; `truncated` is true if anything was dropped. Non-array -> `{ records: [], truncated: false }`.
  - `archiveAiLogToJournals({ ..., round = null, recordedAt = Date.now() }, deps)`: each created page's flag becomes `aiHistory = { combatId, historyId, kind, label, round, recordedAt, records, names, truncated }` where `kind` is `"public"|"gm"`, `names` is that page's `publicNames`/`gmNames`, and `records`/`truncated` come from `trimArchivedRecords` of `visibleRecords(log, false)` (public) or `log` (gm). `addPage(journal, { combatId, historyId, kind, label, html, round, recordedAt, records, names, truncated })` writes that flag; the idempotence check (`pageForCombat`) and the HTML are unchanged.
- `archiveCombatAiLog` passes `round: combat.round ?? null`.

- [ ] **Step 1: Write failing tests** (extend `tests/ai-history-archive.test.mjs` using its existing fake journals): (a) public page flag `records` contains only non-`gm` visibility records and no GM fields (`rationale`, `gmNote`, `alternatives`, `meta`, `fallbackReason` absent from every public record -- build the input with those set and assert `visibleRecords` stripped them), GM page `records` equals all input records; (b) both flags carry `combatId`, `historyId`, `kind`, `label`, `round`, `recordedAt`, `names`, and `truncated:false`; (c) `trimArchivedRecords` with 450 small records and default cap returns 400 (the newest, by input order) and `truncated:true`; with a tiny `byteBudget` drops oldest until `JSON.stringify(...).length <= byteBudget`; a non-array input -> empty; (d) the page `text.content` HTML equals what `buildPublicPageHtml`/`buildGmPageHtml` produced before (unchanged); (e) archiving the same combat twice still writes one page per journal (idempotent) and does not rewrite the flag.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history-archive.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/ai-history-archive.test.mjs tests/ai-history-pages.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/ai-history-journals.mjs scripts/dungeon-combat.mjs tests/ai-history-archive.test.mjs
git commit -m "#1013: store structured AI log records on the archive pages"
```

---

### Task 2: `ai-history-store.mjs` -- list and load archived encounters

**Files:**
- Create: `scripts/ai-history-store.mjs`
- Test: `tests/ai-history-store.test.mjs` (new)

**Interfaces:**
- Produces (module has no top-level Foundry access; Foundry reads are injectable via `deps = { journals, fromUuidSync }`, defaulting to `globalThis.game?.journal` / `globalThis.fromUuidSync`):
  - `historyIdForScene(sceneId, { getRunState }) -> string | null`: `getRunState(sceneId)?.aiHistoryId` when set; a scene with no run -> `` `standalone-${sceneId}` ``; no `sceneId` -> `null`. (`getRunState` injected so this file imports nothing from `scripts/`.)
  - `listArchivedEncounters({ historyId, isGM }, deps) -> Array<{ combatId, label, recordedAt, pageUuid, hasRecords, truncated }>`: pages of the run's `gm` journal when `isGM`, else the `public` journal (found by `flags.pf2e-dungeon-crawl.aiHistory = {historyId, kind}`; reuse `findRunJournal(historyId, kind, deps)` from `ai-history-journals.mjs`), each page's `aiHistory` flag mapped; sorted by `recordedAt` descending, pages without a finite `recordedAt` last (stable). `hasRecords` is `Array.isArray(flag.records)`. No `historyId`, no journal, or any throw -> `[]`.
  - `loadArchivedEncounter(pageUuid, deps) -> { records, names, truncated, hasRecords }`: reads the page via `deps.fromUuidSync(pageUuid)`; `records` is the flag's array filtered to plain objects, else `[]`; `names` a plain object else `{}`; any failure -> `{ records: [], names: {}, truncated: false, hasRecords: false }`.
  - `archiveEntryLabel(entry) -> string`: `entry.label` or `"Encounter"`, plus `" (no structured data)"` when `!hasRecords` -- pure.
- Consumes: `findRunJournal` from `./ai-history-journals.mjs`.

- [ ] **Step 1: Write failing tests** with fake journals (objects with `pages` arrays and `flags`): newest-first ordering with a page lacking `recordedAt` last; GM sees the `gm` journal, a non-GM the `public` one (a GM-only page never appears for non-GM); legacy page -> `hasRecords:false`; malformed `records` (string) -> `hasRecords:false` and `loadArchivedEncounter` returns `[]`; `loadArchivedEncounter` returns `names`/`truncated`; filtering junk entries out of `records`; `historyIdForScene` for a run, no run, and null scene; every function swallows a throwing dep.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history-store.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/ai-history-store.mjs tests/ai-history-store.test.mjs
git commit -m "#1013: store for listing and loading archived AI encounters"
```

---

### Task 3: History mode in `AiActionLogApp`, entry points, live refresh

**Files:**
- Modify: `scripts/ui/ai-action-log-app.mjs`, `scripts/module.mjs` (api `openAiActionLog` ~line 269; new `createJournalEntryPage` hook next to the #950 hooks ~line 995), `scripts/world-macros.mjs` only if its macro needs the new option (it does not; leave unchanged)
- Test: `tests/ai-action-log-app.test.mjs`, `tests/ai-action-log-entry-points.test.mjs`

**Interfaces:**
- Consumes: `listArchivedEncounters`, `loadArchivedEncounter`, `historyIdForScene` (Task 2); `getRunState` from `../dungeon-runner.mjs`; existing `buildAiLogView`, `advanceRoundState`, `roundCounts`.
- Produces on `AiActionLogApp`:
  - state: `#mode` (`"current" | "history"`, default `"current"`), `#historyId`, `#encounterId` (a `combatId`), `#historyRoundState`.
  - `setMode(mode)`, `setEncounter(combatId)`, `get mode()`; both clear filters and `#historyRoundState` (filters belong to the encounter/mode); neither renders (callers render once).
  - `onLiveChange()`: renders only when `#mode === "current"`; `refreshAiActionLogWindow(instances)` now calls `instances?.get?.(APP_ID)?.onLiveChange?.() ?? ...render()` fallback so test stubs without the method still render.
  - `onArchiveChange(historyId)`: renders only when `#mode === "history"` and `historyId` equals the window's current history id; never changes `#encounterId`.
  - `_prepareContext()`: when `#mode === "history"` returns `{ hasCombat: true, mode: "history", historyEmpty, noStructuredData, truncated, encounters: [{ combatId, label, selected }], isGM, ...view }` where `view = buildAiLogView(records, namesAsInfo, { combatantId, round, isGM, expandedRounds, unreadByRound: new Map() })`, `namesAsInfo = Object.fromEntries(Object.entries(names).map(([id, name]) => [id, { name, img: null }]))`, the encounter defaults to the newest, `historyEmpty` when no archived encounters (`PF2EDC.AiActionLog.NoArchive`), `noStructuredData` when the selected entry has `hasRecords:false` (`PF2EDC.AiActionLog.NoStructuredData`). Current mode returns the existing context plus `mode: "current"`. The history id is recomputed each prepare from `canvas.scene?.id` via `historyIdForScene`; if it differs from `#historyId` the app resets to Current (mode, encounter, filters, round state).
  - actions: `setMode` (`data-action="setMode" data-mode="current|history"`); the encounter `<select data-pf2edc-filter="encounter">` change listener in `_onRender` calls `setEncounter` then `render()`. In History mode `_onRender` skips auto-scroll.
  - `openAiActionLog({ combatantId, round, mode, combatId } = {}, deps)`: when `mode === "history"` calls `app.setMode("history")` and `app.setEncounter(combatId)` (if given) **before** `setFilters`; otherwise `setMode("current")` only when the window is not already open in History (a plain chat-card link to an open History window switches it to Current, since it carries a live `combatantId`).
  - `module.mjs`: `api.openAiActionLog` already forwards its argument; add `Hooks.on("createJournalEntryPage", (page) => { const f = page?.flags?.["pf2e-dungeon-crawl"]?.aiHistory; if (f?.combatId) foundry.applications.instances.get(<window id>)?.onArchiveChange?.(page.parent?.getFlag?.("pf2e-dungeon-crawl","aiHistory")?.historyId); })` implemented as an exported `refreshAiActionLogHistory(page, instances)` in the app file (exported for testing) and called from the hook.
- Template `templates/ai-action-log.hbs`: add above the filters a `<nav class="pf2edc-ai-action-log-modes">` with two `<button type="button" data-action="setMode" data-mode="current|history" aria-pressed="...">`; in History an encounter `<select data-pf2edc-filter="encounter">` plus the notices; row `<li>` gets `data-action="selectRow"` only when the context flag `canPan` is true (true in Current, false in History; the template reads it with `{{#if @root.canPan}}`) so History rows have no `data-action` and the `.pf2edc-ai-action-log-row` pointer cursor is removed via a `.pf2edc-ai-action-log-history .pf2edc-ai-action-log-row { cursor: default; }` rule. New lang keys (alphabetical): `PF2EDC.AiActionLog.Current` "Current", `.EncounterFilter` "Archived encounter", `.History` "History", `.NoArchive` "No archived encounters for this run.", `.NoStructuredData` "This encounter has no structured data -- open the journal page.", `.Truncated` "Older actions were trimmed from this archive.".

- [ ] **Step 1: Write failing tests** (mocked `game`/`canvas`/Foundry globals as `ai-action-log-app.test.mjs` does; inject a fake store via module-level `vi.mock("../scripts/ai-history-store.mjs")`): (a) `setMode("history")` then `_prepareContext()` returns `mode:"history"` with `encounters` newest first, newest selected by default, and `rows`/`groups` built from the loaded records; (b) as non-GM with a store returning only public records, no GM-only field or row appears in any group; (c) combatant and round filters narrow the archived rows (`setFilters({combatantId, round})`); (d) the context for a history row has no pan flag (`canPan === false`) and `selectRow` is not wired in History (template text assertion: `data-action="selectRow"` is guarded); (e) `setEncounter` clears filters; (f) a changed history id on the next prepare resets to Current; (g) `onLiveChange` renders in Current and not in History; `refreshAiActionLogWindow` still renders a stub without `onLiveChange`; (h) `onArchiveChange` renders only in History for the matching run and leaves `#encounterId` unchanged, and `refreshAiActionLogHistory` ignores pages with no `aiHistory.combatId`; (i) `noStructuredData`, `truncated` and `historyEmpty` flags; a missing name -> "Unknown"; (j) `openAiActionLog({ mode: "history", combatId: "c2" })` opens History on `c2`, `openAiActionLog({ combatantId: "x" })` on a History window switches to Current; (k) `lang/en.json` has the six new keys and parses; (l) `module.mjs` source registers `createJournalEntryPage` with `refreshAiActionLogHistory`.
- [ ] **Step 2: Run** `npx vitest run tests/ai-action-log-app.test.mjs tests/ai-action-log-entry-points.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (template, CSS in `styles/dungeon.css`, lang keys, app, module hook).
- [ ] **Step 4: Run** `npx vitest run tests/ai-action-log-app.test.mjs tests/ai-action-log-entry-points.test.mjs tests/ai-action-log-view.test.mjs tests/ai-history-store.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/ui/ai-action-log-app.mjs scripts/module.mjs templates/ai-action-log.hbs styles/dungeon.css lang/en.json tests/ai-action-log-app.test.mjs tests/ai-action-log-entry-points.test.mjs
git commit -m "#1013: History mode in the AI action log window"
```

---

### Task 4: Architecture docs and version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill: regenerate the import graph (`npm run architecture:graph`) so `ai-history-store.mjs` and the new imports (`ai-history-journals.mjs` -> `ui/ai-action-log-view.mjs`, `ai-action-log-app.mjs` -> `ai-history-store.mjs` / `dungeon-runner.mjs`) appear, and update the #950 AI action log paragraph (~line 419) and the #953 history paragraph to mention History mode and the `records` flag on archive pages.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1013: architecture docs and version for AI log History mode"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Finish two combats in one run; open the log, click **History**: both encounters listed newest first; filter by combatant and round, groups collapse/expand; as a player account only public rows are visible and the GM-only combat (if any) is not listed; clicking a row does not pan; start a third combat -- Current updates live while History stays put and the finished third combat appears in the select after it resolves. Pages archived before this change show "(no structured data)".

## Self-review

- Spec coverage: archive amendment, caps/truncation, legacy pages (Task 1-2); store with injectable reads (Task 2); mode toggle, encounter select, filters/groups on archived rows, no pan, reset on run change, empty states (Task 3); `api.openAiActionLog({mode,combatId})` and refresh rules (Task 3); testing groups (archive, store, window, visibility) all covered; live verification listed.
- Gap the spec didn't mention: archived rows need combatant names (the combatants are deleted), so the page flag also stores the snapshotted `names` map (`publicNames` for the public page, `gmNames` for the GM page).
- Names consistent across tasks: `trimArchivedRecords`, `AI_HISTORY_RECORDS_CAP`, `listArchivedEncounters`, `loadArchivedEncounter`, `historyIdForScene`, `onLiveChange`, `onArchiveChange`, `refreshAiActionLogHistory`.
