# AI Action History: Download a Single Selected Encounter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a **scope** to the AI-history download -- the whole run or only one encounter -- so the History-mode Download menu in the AI Action Log window and the journal sheet's header menu (#1152) each offer four entries (Run / This encounter, as Markdown / JSON), `api.downloadAiHistory` accepts `scope`/`combatId`, and a single-encounter file is named after the encounter label and its recorded time.

**Architecture:** Extend the existing `downloadAiHistory` (`scripts/ai-history-download.mjs`; this is the spec's `downloadRunHistory`) with `scope` + `combatId`, select one entry from the collected list and pass a one-element array to the existing builders; the builders gain an additive `scope` option; `exportFilename` gains an encounter variant; the window template/handler and `ai-history-journal-controls.mjs` grow from two to four entries; a shared `slugify` helper replaces the filename helper's inline slug code.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 ApplicationV2/Handlebars, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-ai-history-encounter-download-design.md`

## Global Constraints

- **Sequencing and existing facts:** this plan builds on #1150 (viewed-run selection; `downloadAiHistory({ format, historyId?, dungeonName? })`) and #1152 (`scripts/ai-history-journal-controls.mjs`, the `aiHistoryDownloadFormat` setting, `buildJournalDownloadControls`); **both are planned but may not be merged when this is implemented -- check `origin/main` first and land after them** (if either is missing, stop and tell the dispatcher rather than recreating it). Verified in the current repo: `downloadAiHistory({ format }, deps)` collects through `collectArchivedEncounters({ historyId, isGM })` (entries `{ combatId, label, recordedAt, hasRecords, truncated, records, names }`), builds with `buildHistoryJson(encounters, { isGM, dungeonName, historyId, exportedAt })` / `buildHistoryMarkdown(encounters, { isGM, dungeonName, exportedAt })`, names the file with `exportFilename({ dungeonName, format, now })` (slug = lowercase, `[^a-z0-9]+` -> `-`, trimmed, 40 chars, fallback `"run"`), returns `{ ok, filename?, bytes?, reason? }` and never throws; JSON is `schemaVersion: 1` with `legacyOmitted`, `encounters` (structured only); Markdown title is `# AI Action History -- <dungeon>`; the window template (`templates/ai-action-log.hbs`) has two `data-action="downloadHistory" data-format=...` buttons inside a `<details>`; `onDownloadHistory(event, target)` reads `target.dataset.format`.
- **Handler (`downloadAiHistory`, additive):** new inputs `scope = "run"` (`"run" | "encounter"`; anything else -> `"run"`) and `combatId = null`; **`scope: "run"` is byte-for-byte unchanged**. `scope: "encounter"` requires `combatId`: pick the collected entry with that `combatId` and pass `[entry]` to the builders; an unknown `combatId` notifies "That encounter is no longer in the archive." (new key `PF2EDC.AiActionLog.EncounterGone`) and returns `{ ok: false, reason: "gone" }` saving nothing; a **legacy** (no structured data) single encounter: Markdown exports with its "(no structured data)" note, JSON is refused with a notification (`PF2EDC.AiActionLog.EncounterNoData`) and `{ ok: false, reason: "no-data" }`. Alias `downloadEncounterHistory({ historyId, combatId, format, ... }, deps)` = `downloadAiHistory({ ..., scope: "encounter" })`, exported for readability.
- **API:** `api.downloadAiHistory({ format, scope = "run", combatId })` (`module.mjs` ~line 296): `scope: "encounter"` with no `combatId` uses the newest archived encounter of the **current** run (first element of `listArchivedEncounters`) and the success notification names it ("Downloaded <label> ...", via a `PF2EDC.AiActionLog.DownloadDoneEncounter` key with `{ filename, label }`); no archived encounters -> the existing "none" warning.
- **Builders (pure, additive):** `buildHistoryJson(encounters, { ..., scope })` adds top-level `"scope": "run" | "encounter"` (default `"run"`; `schemaVersion` stays 1; existing output otherwise identical -- **a regression test deep-compares today's output apart from the new field**); with `scope: "encounter"` there is exactly one `encounters` entry. `buildHistoryMarkdown(encounters, { ..., scope })`: with `"encounter"` the title is `# AI Action History -- <encounter label>` (spec's example "AI Action History — Room 4 — Combat": keep the file's existing `--` dash convention, i.e. `<dungeon> -- <label>`) plus a metadata line `Scope: encounter`; the per-round tables and GM blocks are untouched; GM-only content stays absent for non-GM audiences.
- **Filenames:** `exportFilename({ dungeonName, format, now, encounterLabel, recordedAt })`: without `encounterLabel` it is **unchanged**; with it: `ai-history-<dungeon-slug>-<encounter-slug>-<YYYYMMDD-HHmm>.{md,json}` where `<encounter-slug>` = the label lowercased, reduced to `[a-z0-9-]`, trimmed of leading/trailing `-`, capped at **60** characters (re-trim after cap), fallback `"encounter"`, and the timestamp is `recordedAt` (a finite epoch-ms) in local time, falling back to `now` when `recordedAt` is missing/non-finite. Extract the shared `slugify(text, { max, fallback })` helper in `ai-history-export.mjs` and use it for both slugs (the dungeon slug keeps max 40, fallback `"run"` -- regression-tested).
- **Window:** the History-mode Download `<details>` becomes four buttons: `data-action="downloadHistory" data-scope="run|encounter" data-format="md|json"`; the two "This encounter" buttons are disabled with title "This encounter has no structured data." when there is no selected encounter or it lacks structured data (context flags `encounterDownloadDisabled`, from the selected entry's `hasRecords`; the existing "no encounters" disable for the run entries is kept); `onDownloadHistory` passes `scope` and, for `encounter`, the **selected encounter's `combatId`** and the viewed run's `historyId` (per #1150) -- add a getter `AiActionLogApp#selectedEncounterId` returning the context's resolved selected `combatId` (store it when `#historyContext` resolves `selected`). Entry order within each scope follows the remembered format if #1152's setting is readable from the window; **if the window has no ordering today, keep the fixed md, json order** (do not add ordering to the window beyond the spec's "orders the entries within each scope" -- see Task 3 for the sheet).
- **Journal sheet (`ai-history-journal-controls.mjs`, from #1152):** `buildJournalDownloadControls` grows from two to four entries (ids `aiHistoryDownloadRunMd`, `aiHistoryDownloadRunJson`, `aiHistoryDownloadEncounterMd`, `aiHistoryDownloadEncounterJson`; labels "Download run as Markdown/JSON", "Download this encounter as Markdown/JSON"; the remembered format orders and check-marks the preferred entry **within each scope**). **Keep #1152's existing ids working** if #1152 shipped `aiHistoryDownloadMd`/`aiHistoryDownloadJson` (rename them to the Run variants and note it in the PR). "This encounter" resolves the **viewed page**: **discover** (Foundry 14.368) how the journal sheet exposes its current page (e.g. the sheet's `pageIndex`/`#pages` accessor or the visible page element's `data-page-id`) and read `page.flags.pf2e-dungeon-crawl.aiHistory.combatId`; with no page or no `combatId` the encounter entries stay inactive with the tooltip "Open an encounter page to export just that encounter." (inactive = handler shows that text as a notification, nothing saved). Resolve the viewed page **at click time**, not at menu build time, so paging within the sheet takes effect.
- **Audience** is the user's role (never the journal opened); the encounter export reads pages the user can already open and applies the builders' `visibleRecords` filtering; a player's encounter export contains only public rows (test).
- **Errors:** a disappeared encounter, malformed records (exports an empty list with the existing note), missing `recordedAt`/label (fallbacks), save failure -- notify, never throw into the window or sheet; a disabled entry never calls the handler and programmatic calls validate the same conditions.
- **Out of scope:** #1243 (live in-progress combat), #1244 (round filter), #1245 (combatant filter), #1240 (localization of the new labels -- plain English like #1152, except the notification keys above which follow the existing `PF2EDC.AiActionLog.*` keys already in `lang/en.json`), #1241, archive content, per-encounter layout changes.
- **Architecture impact:** none expected (no new module or import edge) -- confirm with the `update-architecture-docs` import-graph check in Task 3.
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; `tools/agent-service/` untouched; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.38 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- The whole-run export (`scope: "run"`, no arguments, the macro with no arguments) is byte-for-byte what it is today apart from the additive JSON `scope` field (Task 1 + 2 regression tests).
- A single-encounter export for an unknown/removed `combatId`, a legacy encounter as JSON, and an encounter with no `recordedAt` or an empty/punctuation-only label each notify or fall back and never produce a nameless/`undefined` file (Task 1 + 2 tests).
- The sheet's encounter entries resolve the **viewed page at click time**: paging to another encounter changes what is exported; no page/no `combatId` -> inactive with the tooltip (Task 3 test).
- A player's single-encounter file never contains GM-only rows or fields, and a GM on the public journal gets GM content for that encounter (Task 2 + 3 tests).
- The window's encounter entries follow the encounter select **and the viewed run** (#1150): switching runs changes the `historyId`/`combatId` sent (Task 3 test).

---

### Task 1: Builders and filenames

**Files:**
- Modify: `scripts/ai-history-export.mjs` (`slugify`, `exportFilename`, `buildHistoryJson`/`buildHistoryMarkdown` `scope`)
- Test: `tests/ai-history-export.test.mjs` (extend; `ls tests | grep ai-history-export`)

**Interfaces:**
- `slugify(text, { max, fallback }) -> string`; `exportFilename({ dungeonName, format, now, encounterLabel?, recordedAt? }) -> string`; `buildHistoryJson(encounters, { ..., scope })`, `buildHistoryMarkdown(encounters, { ..., scope })`.

- [ ] **Step 1: Write failing tests**: slug rules (case, punctuation, non-ASCII, 60-char cap with trailing-dash re-trim, empty -> `encounter`), recorded-time stamp vs export-time fallback (missing and `NaN`), run filename unchanged (golden string), dungeon slug unchanged (40 chars, `run`); JSON `scope` field for both scopes with one `encounters` entry and `schemaVersion: 1`, deep-equal regression of the run output minus `scope`; Markdown single-encounter title and `Scope: encounter` line, run output identical to today; GM-only content absent for `isGM: false`; truncated and legacy encounters follow #1014's notes.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history-export.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1153: scope-aware history builders and encounter filenames"
```

---

### Task 2: Handler scope, alias and API

**Files:**
- Modify: `scripts/ai-history-download.mjs` (`scope`/`combatId`, `downloadEncounterHistory`), `scripts/module.mjs` (`api.downloadAiHistory` passthrough), `lang/en.json` (`EncounterGone`, `EncounterNoData`, `DownloadDoneEncounter`)
- Test: `tests/ai-history-download.test.mjs` (extend)

**Interfaces:**
- `downloadAiHistory({ format, historyId?, dungeonName?, scope?, combatId? }, deps)`, `downloadEncounterHistory({ historyId, combatId, format, dungeonName }, deps)`; reasons `"gone"`, `"no-data"` added to the result.

- [ ] **Step 1: Write failing tests** (existing stub pattern: `collect`, `saveDataToFile`, `ui`): `scope: "run"` unchanged; `scope: "encounter"` passes a one-element array and names the file with the encounter slug and recorded stamp; unknown `combatId` -> notification, `{ ok: false, reason: "gone" }`, no save; legacy encounter: Markdown saves with the note, JSON refused with `"no-data"`; API without `combatId` picks the newest of the current run and the notification includes the label; API with `combatId`; no encounters -> existing "none"; the alias equals the scoped call; a player (`isGM: false`) export holds only public rows; save failure -> `{ ok: false, reason: "error" }`.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history-download.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/ai-history*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1153: single-encounter scope in the shared download handler and API"
```

---

### Task 3: Window and journal-sheet entries, docs, version

**Files:**
- Modify: `templates/ai-action-log.hbs`, `scripts/ui/ai-action-log-app.mjs` (`selectedEncounterId`, `encounterDownloadDisabled`, `onDownloadHistory` scope), `scripts/ai-history-journal-controls.mjs` (four entries; viewed-page resolver), `docs/architecture.md` (only if the import graph changed), `module.json`
- Test: `tests/ai-action-log-app.test.mjs` (extend), `tests/ai-history-journal-controls.test.mjs` (extend)

**Interfaces:**
- `AiActionLogApp#selectedEncounterId`; `resolveViewedEncounter(sheet) -> { combatId, historyId } | null` (injectable `deps.viewedPage`); `buildJournalDownloadControls` returns four entries.

- [ ] **Step 1: Discovery**: confirm in Foundry 14.368 how the journal entry sheet exposes its current page (record in the module comment).
- [ ] **Step 2: Write failing tests**: the window renders four buttons with `data-scope`/`data-format`, the encounter buttons disabled (with title) when there is no encounter or no structured data, enabled otherwise; clicking "This encounter as JSON" calls `downloadAiHistory` with `{ scope: "encounter", combatId: <selected>, historyId: <viewed run>, format: "json" }`, and changing the encounter select or the run select changes the arguments; run entries unchanged; the sheet shows four entries with the preferred format first per scope, the encounter entries resolve the viewed page at click time (paging changes the `combatId`), no page / no `combatId` -> tooltip notification and no call; a hook error never breaks the sheet; **regression**: #1152's entries/behavior and #1014's window Download for the run scope.
- [ ] **Step 3: Run** `npx vitest run tests/ai-action-log-app.test.mjs tests/ai-history-journal-controls.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Global Constraints.
- [ ] **Step 5:** Run the `update-architecture-docs` import-graph check and refresh `docs/architecture.md` only if an edge changed; bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 6: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 7: Commit**
```bash
git add scripts templates docs module.json tests
git commit -m "#1153: run/encounter download entries in the window and journal sheet"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Download a single encounter as Markdown and JSON from the window and from the journal sheet (as GM and as a player); confirm the filename carries the encounter label and its recorded time, the player's file has only public rows, and the whole-run export is unchanged.

## Self-review

- Spec coverage: scope parameter and alias (Task 2); builders' `scope` field and single-encounter Markdown (Task 1); window four entries with enable rules (Task 3); journal-sheet four entries from the viewed page with tooltip states (Task 3); API default scope and newest-encounter fallback (Task 2); filenames with recorded time and slug caps (Task 1); error handling and audience (Tasks 1-3).
- Deviations (planning-time): the shared handler is the existing `downloadAiHistory` (spec's `downloadRunHistory`); the plan requires #1150 and #1152 to merge first and stops rather than recreating them; the window's entry ordering stays fixed unless the window already supports the remembered format; the Markdown title keeps the file's `--` separator.
- Names consistent: `slugify`, `exportFilename({ encounterLabel, recordedAt })`, `scope`, `combatId`, `downloadEncounterHistory`, `reason: "gone" | "no-data"`, `selectedEncounterId`, `encounterDownloadDisabled`, `resolveViewedEncounter`, `aiHistoryDownloadRunMd/RunJson/EncounterMd/EncounterJson`, keys `EncounterGone`/`EncounterNoData`/`DownloadDoneEncounter`.
