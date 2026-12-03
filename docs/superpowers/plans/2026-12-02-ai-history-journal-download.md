# AI Action History: Download From the Journal Sheet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add "Download Markdown" and "Download JSON" entries to the header-controls menu of every AI-history journal sheet (public and GM journals of any run), exporting exactly what the AI Action Log window's Download exports for that run, with the audience following the **user's role**, entries explaining themselves when the run has no structured data, and the last-used format remembered per user.

**Architecture:** One new module `scripts/ai-history-journal-controls.mjs` (pure entry builder `buildJournalDownloadControls({ historyId, ... })` plus a `registerJournalDownloadControls(Hooks)` wrapper) hooked from `module.mjs`; the shared handler is the existing `downloadAiHistory` in `scripts/ai-history-download.mjs` (taking an explicit `historyId`, which #1150's plan adds); a client-scoped hidden setting `aiHistoryDownloadFormat` stores the preference; `hasRecords` for a run comes from page flags only (#1013's `listArchivedEncounters`).

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 (14.368) ApplicationV2 journal sheet, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-ai-history-journal-download-design.md`

## Global Constraints

- **Existing facts (verified):** the shared handler already exists as `downloadAiHistory({ format }, deps)` in `scripts/ai-history-download.mjs` (not in `ai-history-export.mjs`, which holds only the pure builders `buildHistoryJson`/`buildHistoryMarkdown`/`exportFilename`); it derives `historyId` from the scene via `historyIdForScene` and collects with `collectArchivedEncounters({ historyId, isGM })`, saves through `foundry.utils.saveDataToFile`, notifies via `ui.notifications`, and never throws (returns `{ ok, filename?, bytes?, reason? }`; `reason: "none"` when no encounters); `api.downloadAiHistory` is registered at `module.mjs` ~line 296; the journals are flagged `flags.pf2e-dungeon-crawl.aiHistory = { historyId, kind, sceneId }` and pages `aiHistory.combatId` / `records`; `listArchivedEncounters({ historyId, isGM })` returns entries with `hasRecords`; client-scoped hidden settings are registered in `module.mjs` (~lines 197-205, `scope: "client"`); **Foundry's source is not in this repo**, so the hook is discovered in Task 1.
- **Spec-versus-code correction:** the spec's `downloadRunHistory` is **not** a new function -- `downloadAiHistory` is extended instead (adds `historyId?` and `dungeonName?` inputs, defaults unchanged so the window and `api.downloadAiHistory` keep current behavior). **If #1150 has merged,** it already added these inputs: reuse them; otherwise add them here (same names: `historyId`, `dungeonName`) and #1150's plan then finds them present. The dungeon name for the journal path comes from the journal's own name via `dungeonNameFromJournalName` (#1150's helper in `ai-history-pages.mjs`; if absent, strip the `AI Action History — ` / `AI Action Details — ` prefix and ` (GM)` suffix locally in this plan's module and note the duplicate for the #1150 merge), falling back to the scene name for `flags.aiHistory.sceneId`, then "run".
- **Discovery (Task 1, first step):** against Foundry 14.368 (the installed app's `resources/app/client/applications/sheets/journal/` or the running world's console) confirm: the journal entry sheet class and the hook name(s) it fires for header controls (generic `getHeaderControlsApplicationV2` and/or class-specific `getHeaderControlsJournalEntrySheet`/`getHeaderControlsDocumentSheetV2` through the inheritance chain; **register on exactly one that fires once per sheet** and test that it does), the control entry shape (`{ icon, label, action, visible, onClick }` -- whether `onClick` or an `actions` map entry on the class is what fires), and whether header controls rebuild on each open. Record the verified names in a comment at the top of the new module. If a control cannot be a menu entry on the installed Foundry, fall back to a header **button** via the same hook and say so in the PR.
- **Entries (spec):** for a sheet whose document has a valid `aiHistory.historyId`: two entries, `aiHistoryDownloadMd` (`fa-solid fa-file-lines`, "Download Markdown") and `aiHistoryDownloadJson` (`fa-solid fa-file-code`, "Download JSON"), preferred format first and prefixed "✓ "; a document without the flag, or with a missing `historyId`, gets none. Labels are plain English (localization is #1240). The click handler calls `downloadAiHistory({ format, historyId, dungeonName })` with `isGM` from the **current user** (never from the journal opened); a player cannot open the GM journal, and `collectArchivedEncounters` reads the user's own kind of journal, so no GM content reaches a player.
- **No structured data:** `hasRecords` for the run = at least one entry from `listArchivedEncounters({ historyId, isGM })` with `hasRecords === true` (page flags only, no record parsing). When false (no pages, or only legacy pages) the entries still render, but their handler shows `ui.notifications.info("This run has no structured data to export")` instead of saving, and the entry carries the same text as its tooltip/`title` (set via the entry's tooltip field if the shape has one, **discover**).
- **Preference:** hidden client-scoped setting `aiHistoryDownloadFormat` (`"md" | "json"`, default `"md"`), registered next to the other client settings in `module.mjs`; written after each **successful** download only (`result.ok`); read when building entries; invalid or missing -> `"md"`; never throws (a settings failure leaves the order as `md` first).
- **Hook safety:** the hook callback is wrapped in try/catch and logs (`console.error("pf2e-dungeon-crawl | #1152: ...")`); an error never prevents the sheet from rendering; the sheet root gets `data-ai-history="<kind>"` through a `renderJournalEntrySheet`-family render hook only if Task 1 confirms an inexpensive hook (spec: "for tests and styling"); otherwise drop this and say so in the PR (it carries no behavior).
- **Out of scope:** #1240 (localization), #1241 (Journal directory context-menu entries), #1153 (single-encounter download), per-page controls, changes to builders or archive content.
- **Architecture impact:** one new module `scripts/ai-history-journal-controls.mjs`, imported by `module.mjs`, importing `ai-history-download.mjs`, `ai-history-store.mjs` (and `ai-history-pages.mjs` for the name helper) -- run the `update-architecture-docs` skill in the same PR (Task 3).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.37 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A GM opening the **public** journal exports GM content, and a player on the public journal exports public rows only; the journal opened never changes the audience (Task 2 test with stubbed `isGM`).
- An ordinary (non-AI-history) journal, a journal with a hand-edited flag lacking `historyId`, and a sheet with no document get no entries and no error (Task 1 test).
- A run with only legacy pages or no pages shows the explanation notification and saves nothing (Task 2 test); a failed save (browser blocked) notifies and does not throw into the sheet.
- The hook fires **once per sheet** (no duplicated entries when the sheet inherits from several bases) and a re-render does not stack entries (Task 1 test).
- An invalid stored preference falls back to Markdown-first, and the preference is written only after a successful download (Task 2 test).

---

### Task 1: Discovery and the pure entry builder

**Files:**
- Create: `scripts/ai-history-journal-controls.mjs` (`buildJournalDownloadControls`, `readDownloadPreference`)
- Test: `tests/ai-history-journal-controls.test.mjs` (new)

**Interfaces:**
- `buildJournalDownloadControls({ document, isGM, preference, deps }) -> Array<{ action, icon, label, visible, onClick, tooltip? }>` (empty array when the document has no valid flag); `readDownloadPreference(getSetting) -> "md" | "json"`; `hasStructuredData(historyId, isGM, deps) -> boolean`.

- [x] **Step 1: Discovery** (see Global Constraints): confirm the hook name(s), the entry shape and fire-once behavior against Foundry 14.368; record in the module header comment.
- [x] **Step 2: Write failing tests** (stubbed documents, `listArchivedEncounters`, `downloadAiHistory`, `ui`): flagged public and GM journals yield two entries in order `[preferred, other]` with the "✓ " prefix on the preferred label; ordinary journal / missing `historyId` / null document yield `[]`; clicking an entry calls `downloadAiHistory` with `{ format, historyId, dungeonName }` and the current user's role; no-structured-data runs notify the explanation and do not call it, and carry the tooltip; `hasStructuredData` true only when some entry has `hasRecords`; invalid preference -> `md`.
- [x] **Step 3: Run** `npx vitest run tests/ai-history-journal-controls.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Interfaces.
- [x] **Step 5: Run** the same command. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1152: journal-sheet download entries for AI-history journals"
```

---

### Task 2: Shared handler inputs, preference and hook registration

**Files:**
- Modify: `scripts/ai-history-download.mjs` (`downloadAiHistory` accepts `historyId`/`dungeonName`; skip if #1150 already added them), `scripts/ai-history-journal-controls.mjs` (`registerJournalDownloadControls(Hooks, deps)`, preference write after success), `scripts/module.mjs` (register the `aiHistoryDownloadFormat` setting and call the registration)
- Test: `tests/ai-history-download.test.mjs` (extend), `tests/ai-history-journal-controls.test.mjs` (extend)

**Interfaces:**
- `downloadAiHistory({ format, historyId?, dungeonName? }, deps)` (additive), `registerJournalDownloadControls(Hooks, deps) -> void` (adds entries to the hook's `controls` array; wraps errors; registers on the one hook Task 1 verified).

- [x] **Step 1: Write failing tests**: `downloadAiHistory` with an explicit `historyId`/`dungeonName` collects that run and uses that name in the filename/document, while the no-argument call (window and `api.downloadAiHistory`) is **unchanged** (regression using the existing fixtures); the registered callback appends entries to the passed controls array only for flagged documents, once per call, and swallows a thrown error with a log; the preference is written after `ok: true` and **not** after `ok: false`; a settings read failure falls back to `md`; the same builder output for the same fixtures as the window path (Markdown and JSON text equal for a shared run fixture).
- [x] **Step 2: Run** `npx vitest run tests/ai-history-download.test.mjs tests/ai-history-journal-controls.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/ai-history*.test.mjs tests/ai-action-log*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1152: wire journal-sheet downloads to the shared handler and remember the format"
```

---

### Task 3: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new module and its imports).
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1152: docs and version for journal-sheet download"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). As a GM and as a player open the public journal for a finished run, download Markdown and JSON from the header menu; confirm the player's file has no GM-only content and the GM's does; open an earlier run's journal and a legacy run and confirm the explanation; confirm an ordinary journal has no download entries and the remembered format shows first with a check.

## Self-review

- Spec coverage: header-menu entries on AI-history journals only, both kinds, any run (Tasks 1-2); audience from the user's role (Task 2, Review Focus); no-structured-data explanation and tooltip (Task 1); remembered format with preferred-first ordering (Tasks 1-2); error handling (hook safety, missing flag, save failure); window/API behavior unchanged (Task 2 regression).
- Deviations (planning-time): the shared handler is the existing `downloadAiHistory`, extended additively, not a new `downloadRunHistory` in `ai-history-export.mjs`; the hook name and entry shape are discovered at implementation time because Foundry's client source is not in the repo; the `data-ai-history` root tag is optional and dropped if the render hook is not trivial.
- Names consistent: `ai-history-journal-controls.mjs`, `buildJournalDownloadControls`, `readDownloadPreference`, `hasStructuredData`, `registerJournalDownloadControls`, `aiHistoryDownloadFormat`, `aiHistoryDownloadMd`, `aiHistoryDownloadJson`, `downloadAiHistory({ format, historyId, dungeonName })`.
