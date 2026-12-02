# AI Action History: Markdown and JSON Download Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A **Download** control in the AI Action Log window's History mode exports the current run's archived AI action history (all encounters, oldest first) as Markdown or JSON, honoring the public/GM split; `api.downloadAiHistory({ format })` exposes the same for macros.

**Architecture:** Two pure builders in a new `scripts/ai-history-export.mjs` (`buildHistoryJson`, `buildHistoryMarkdown`) turn already-loaded archived encounters into file text; they reuse `visibleRecords`/`buildAiLogView` (#950) and `buildDecisionDetails` (#952) so redaction and wording come from one place. A thin Foundry-side `scripts/ai-history-download.mjs` collects encounters through #1013's store, builds the text, saves it with `foundry.utils.saveDataToFile` and notifies. The window (History mode) and the module API call it.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 `ApplicationV2`/Handlebars, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-history-download-design.md`

**Depends on #1013** (plan merged, **not yet implemented**): this plan consumes `scripts/ai-history-store.mjs` (`listArchivedEncounters`, `loadArchivedEncounter`, `historyIdForScene`), the structured `records`/`names`/`truncated` page flag, and the window's `#mode`/`setMode` History mode, all defined in `docs/superpowers/plans/2026-12-02-ai-action-log-history-mode.md`. A worker must not start until #1013 has merged (the ticket carries `blocked`). Names below follow that plan; if #1013's implementation renamed anything, adapt to the merged code.

## Global Constraints

- Privacy identical to History mode: GM audience gets GM content (all rows, rationale, alternatives, metadata); everyone else public only. Builders apply `visibleRecords(records, isGM)` **defensively** even though the source page is already filtered, so a mis-stored GM-only record in a public page never leaks (test it).
- `audience` is `"gm"` iff `isGM === true`, else `"public"`.
- Export is oldest-first (`recordedAt` ascending; entries without a finite `recordedAt` first, input order preserved among them).
- Legacy encounters (no structured data) appear in Markdown as "(no structured data)" under their heading and are **omitted from JSON `encounters`**, with the count in a top-level `legacyOmitted` number (so nothing is silently lost). Malformed `records` export as an empty list plus a note.
- Markdown escaping: every cell/text escapes `\`, `|`, `` ` ``, `*`, `_`, `<`, `>`, `[`, `]`, collapses newlines to a space, and prefixes a leading `#`, `-`, `+`, `>`, digit-dot (`1.`) with a backslash. HTML in input must come out inert.
- Filename: `ai-history-<dungeon-slug>-<YYYYMMDD-HHmm>.{md,json}`, slug = lowercased name, non-alphanumerics -> `-`, trimmed, max 40 chars, empty -> `run`. Timestamp source (planning-time decision): the **wall clock** (`new Date()`, local time), injectable as `now`.
- Exports over 5,000,000 characters warn but still save. Failures never throw into the window/API: notify an error and return `{ ok: false }`.
- No new settings. Journal-sheet button (#1152) and single-encounter download (#1153) are out of scope.
- **Architecture impact:** new files `ai-history-export.mjs` (imports `ui/ai-action-log-view.mjs`, `ui/ai-decision-details.mjs`) and `ai-history-download.mjs` (imports `ai-history-export.mjs`, `ai-history-store.mjs`, `dungeon-runner.mjs`), and `ai-action-log-app.mjs`/`module.mjs` import the latter -> run the `update-architecture-docs` skill in the same PR.
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change, no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.129.15 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A public-audience export of a page that (wrongly) contains a GM-only record and rationale/alternatives/meta fields contains none of them in either format (Task 1 test).
- Summaries/names containing `|`, backticks, newlines, `<script>`, a leading `#` or `-` cannot break the table or inject markup (Task 1 test).
- A run whose only archived pages are legacy produces a Markdown listing, a JSON with `encounters: []` and `legacyOmitted: N`, and still saves (Task 2 test); a run with no archive saves nothing and notifies (Task 2 test).
- Two encounters with equal `recordedAt` keep a deterministic order (Task 1 test).
- `saveDataToFile` throwing, or `listArchivedEncounters` throwing, notifies an error and returns `{ ok: false }` without throwing (Task 2 test).

---

### Task 1: Pure builders in `scripts/ai-history-export.mjs`

**Files:**
- Create: `scripts/ai-history-export.mjs`
- Test: `tests/ai-history-export.test.mjs` (new)

**Interfaces:**
- Consumes: `visibleRecords`, `buildAiLogView` from `./ui/ai-action-log-view.mjs`; `buildDecisionDetails` from `./ui/ai-decision-details.mjs`.
- Input type `Encounter = { combatId, label, recordedAt, hasRecords, truncated, records, names }` (`names` is `{[combatantId]: string}`).
- Produces (all pure, no Foundry globals):
  - `escapeMarkdown(text) -> string` per the escaping rule above (non-strings coerce via `String`, `null`/`undefined` -> `""`).
  - `sortEncountersOldestFirst(encounters) -> Encounter[]` (stable, new array).
  - `exportFilename({ dungeonName, format, now = new Date() }) -> string` (`format` `"md"|"json"`).
  - `buildHistoryJson(encounters, { isGM, dungeonName, historyId, exportedAt }) -> object` exactly: `{ schemaVersion: 1, module: "pf2e-dungeon-crawl", run: { dungeonName, historyId }, exportedAt, audience, legacyOmitted, encounters: [{ combatId, label, recordedAt, truncated, records }] }` where `records = visibleRecords(e.records, isGM)` and legacy (`hasRecords !== true`) encounters are counted in `legacyOmitted` and omitted. (`exportedAt` is passed in as an ISO string; the builder never reads the clock.)
  - `buildHistoryMarkdown(encounters, { isGM, dungeonName, exportedAt }) -> string`: `# AI Action History -- <dungeonName>`, a metadata block (`Exported: ...`, `Audience: GM|Public`, encounter count), then per encounter `## <label>` (+ `(truncated -- older actions trimmed)` when `truncated`, or `(no structured data)` for legacy and no table), then per round `### Round N` (`### No round` for a null round) and a table with header `| Combatant | Action | Target | Result |` (cost glyph not included; summary only). **GM format decision:** a Markdown table cannot hold per-row detail blocks, so for `isGM` each round section is a bullet list instead of a table: `- **<combatant>** -- <summary> -> <target> (<result>)` with nested bullets `Rationale: ...`, `Fallback heuristic` (when source is fallback), `GM note: ...`, `Alternatives:` (one nested bullet per alternative, the chosen one marked `(chosen)`, then `+N more` when `moreCount > 0`) and each metadata line from `buildDecisionDetails(record, { isGM: true }).lines`. Public audience uses the table. Rows come from `buildAiLogView(records, namesAsInfo, { isGM })` with `namesAsInfo = Object.fromEntries(Object.entries(names ?? {}).map(([id, name]) => [id, { name, img: null }]))`; the GM details come from the parallel `visibleRecords(records, true)` array (same order because no filters are applied; assert equal length and skip details if not).

- [x] **Step 1: Write failing tests** with exact expectations: (a) JSON public audience: for two encounters (one with a GM-only record carrying `rationale`, `alternatives`, `meta`, and `visibility: "gm"`, plus a public record that also carries `rationale`), the output records contain neither the GM-only record nor `rationale`/`gmNote`/`alternatives`/`moreCount`/`meta`/`fallbackReason`/`source` on any record; GM audience keeps everything unchanged; (b) JSON top-level fields and `legacyOmitted` count for one legacy encounter, `audience` values, `encounters` order oldest-first with the tie case (equal `recordedAt` keeps input order), an encounter without `recordedAt` first; (c) Markdown public: contains the title, `Audience: Public`, an `## <label>` heading, a `### Round 1` heading, a table header row and one row per visible record, and none of the rationale/alternatives/metadata strings; (d) Markdown GM: bullet list with `Rationale:`, `Alternatives:` with `(chosen)` and `+2 more`, the metadata lines (e.g. `Model: reasoning`) and `Fallback heuristic`; (e) escaping: a summary `a | b `code` <script>x</script>\n# not a heading` yields a single-line cell with escaped pipe/backtick/angle brackets and no raw `<script>`; names with `*`/`_` escaped; (f) legacy -> `(no structured data)` heading note, truncated -> note; malformed `records` (`"x"`) -> heading plus `(no records)`; null-round records under `### No round` first; (g) `exportFilename({dungeonName:"The Sunken Crypt!", format:"md", now:new Date(2026,9,9,18,5)})` equals `ai-history-the-sunken-crypt-20261009-1805.md`, empty name -> `ai-history-run-...`, a 100-character name is cut to 40 slug characters, json extension.
- [x] **Step 2: Run** `npx vitest run tests/ai-history-export.test.mjs`. Expected: FAIL (module not found).
- [x] **Step 3: Implement** the five exports per Interfaces.
- [x] **Step 4: Run** it. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/ai-history-export.mjs tests/ai-history-export.test.mjs
git commit -m "#1014: pure Markdown and JSON builders for the AI action history"
```

---

### Task 2: Foundry-side download action `scripts/ai-history-download.mjs`

**Files:**
- Create: `scripts/ai-history-download.mjs`
- Modify: `scripts/module.mjs` (`api` object, next to `openAiActionLog` ~line 269), `lang/en.json`
- Test: `tests/ai-history-download.test.mjs` (new), `tests/ai-action-log-entry-points.test.mjs` (module.mjs source assertion)

**Interfaces:**
- Consumes: Task 1 builders; `listArchivedEncounters`, `loadArchivedEncounter`, `historyIdForScene` from `./ai-history-store.mjs` (#1013); `getRunState` from `./dungeon-runner.mjs`.
- Produces:
  - `collectArchivedEncounters({ historyId, isGM }, { list = listArchivedEncounters, load = loadArchivedEncounter } = {}) -> Promise<Encounter[]>`: for each entry from `list({ historyId, isGM })` merges `load(entry.pageUuid)` (`records`, `names`, `truncated`, `hasRecords`) with the entry's `combatId`, `label`, `recordedAt`; a throwing `load` for one entry yields that encounter with `records: []`, `hasRecords: true`, `names: {}` (a note is added by the builder for empty records) -- never aborts the whole export.
  - `downloadAiHistory({ format = "md" } = {}, deps = {}) -> Promise<{ ok: boolean, reason?: string, filename?: string, bytes?: number }>`. `deps` (all injectable, defaults read globals lazily): `game`, `canvas`, `ui`, `saveDataToFile` (`foundry.utils.saveDataToFile`), `getRunState`, `now` (`() => new Date()`), `collect`. Steps: normalise `format` to `"md"|"json"` (anything else -> `"md"`); `isGM = game.user?.isGM === true`; `sceneId = canvas.scene?.id`; `historyId = historyIdForScene(sceneId, { getRunState })`; `encounters = await collect({ historyId, isGM })`; **no encounters** -> `ui.notifications.warn(localize("PF2EDC.AiActionLog.DownloadNone"))` and `{ ok:false, reason:"none" }` without saving; else build text with `buildHistoryMarkdown`/`buildHistoryJson` (JSON serialised with `JSON.stringify(obj, null, 2)`, mime `application/json`; Markdown mime `text/markdown`), `exportedAt = now().toISOString()`, `dungeonName = canvas.scene?.name ?? "run"`, filename from `exportFilename`; text length > 5,000,000 -> `ui.notifications.warn(localize("PF2EDC.AiActionLog.DownloadLarge"))` (still saves); call `saveDataToFile(text, mime, filename)`; success -> `ui.notifications.info(localize("PF2EDC.AiActionLog.DownloadDone", {filename}))` (use `game.i18n.format`) and `{ ok:true, filename, bytes: text.length }`; any throw -> `console.error` with `#1014:` prefix, `ui.notifications.error(localize("PF2EDC.AiActionLog.DownloadFailed"))`, `{ ok:false, reason:"error" }`.
  - `api.downloadAiHistory: (opts) => downloadAiHistory(opts)` in `module.mjs`.
  - Lang keys (alphabetical): `PF2EDC.AiActionLog.Download` "Download", `.DownloadDone` "Saved {filename}", `.DownloadFailed` "Downloading the AI action history failed.", `.DownloadJson` "JSON", `.DownloadLarge` "This export is large (over 5 MB); saving anyway.", `.DownloadMarkdown` "Markdown", `.DownloadNone` "There is no archived AI action history to download.".

- [ ] **Step 1: Write failing tests** (inject every dep; no Foundry globals): (a) GM, two encounters, `format:"md"`: `saveDataToFile` called once with Markdown text containing both labels, mime `text/markdown`, filename `ai-history-<slug>-<stamp>.md` for a fixed `now`, info notification, `{ ok:true }`; (b) `format:"json"` -> parseable JSON with `audience:"gm"`, mime `application/json`; (c) non-GM -> `audience:"public"` and `collect` called with `isGM:false`; (d) no encounters -> warn notification, nothing saved, `{ ok:false, reason:"none" }`; (e) only legacy encounters -> saved, Markdown lists `(no structured data)`, JSON `legacyOmitted` equals the count and `encounters` is `[]`; (f) `saveDataToFile` throws -> error notification, `{ ok:false, reason:"error" }`, no throw; (g) `collect` throws -> same; (h) a text over 5,000,000 characters (stub the builder or pass a huge record) warns and still saves; (i) unknown `format` -> Markdown; (j) `collectArchivedEncounters` with one throwing `load` still returns all encounters, the failed one with empty records; (k) `lang/en.json` has the seven keys and parses; (l) `module.mjs` source contains `downloadAiHistory`.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history-download.test.mjs tests/ai-action-log-entry-points.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/ai-history-download.mjs scripts/module.mjs lang/en.json tests/ai-history-download.test.mjs tests/ai-action-log-entry-points.test.mjs
git commit -m "#1014: download action and api.downloadAiHistory"
```

---

### Task 3: Download control in the window's History mode; docs; version

**Files:**
- Modify: `scripts/ui/ai-action-log-app.mjs`, `templates/ai-action-log.hbs`, `styles/dungeon.css`, `docs/architecture.md`, `module.json`
- Test: `tests/ai-action-log-app.test.mjs`

**Interfaces:**
- Consumes: `downloadAiHistory` (Task 2); History-mode context from #1013 (`mode`, `encounters`).
- Produces: in `AiActionLogApp` a `downloadHistory` action (`data-action="downloadHistory" data-format="md|json"`) whose handler calls `downloadAiHistory({ format: target.dataset.format })` and never throws (the function already never does; add no extra catch). The History header (rendered only when `mode === "history"`) gains `<details class="pf2edc-ai-action-log-download"><summary>{{localize "PF2EDC.AiActionLog.Download"}}</summary>` holding two `<button type="button" data-action="downloadHistory" data-format="md|json">` (labels `DownloadMarkdown`/`DownloadJson`); when `encounters` is empty both buttons carry `disabled` and `title="{{localize "PF2EDC.AiActionLog.DownloadNone"}}"`. CSS: small inline menu next to the filters (`.pf2edc-ai-action-log-download { margin-inline-start: auto; }`).

- [ ] **Step 1: Write failing tests**: (a) template text contains `data-action="downloadHistory"` with both `data-format="md"` and `data-format="json"`, wrapped in the History-only block, and `disabled` is conditional on empty `encounters`; (b) the `downloadHistory` action handler calls the (mocked via `vi.mock("../scripts/ai-history-download.mjs")`) `downloadAiHistory` with `{ format: "json" }` for a `data-format="json"` target and `{ format: "md" }` for md; (c) the button is not in the Current-mode block (assert via template structure, or via the context `mode`).
- [ ] **Step 2: Run** `npx vitest run tests/ai-action-log-app.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the template block, action, CSS. Run the `update-architecture-docs` skill: refresh `docs/architecture.md`'s import graph (`npm run architecture:graph`) and add the download builders/action to the AI action log / history paragraphs. Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 4: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/ui/ai-action-log-app.mjs templates/ai-action-log.hbs styles/dungeon.css docs/architecture.md module.json tests/ai-action-log-app.test.mjs
git commit -m "#1014: Download control in the AI action log History mode"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Finish two combats in one run; as GM open the log -> History -> Download -> Markdown and JSON: files named `ai-history-<dungeon>-<YYYYMMDD-HHmm>.{md,json}`, both encounters oldest first, GM content present. Repeat as a player account: files contain no rationale, alternatives, metadata or GM-only rows. With no archive the buttons are disabled with the tooltip; `game.modules.get("pf2e-dungeon-crawl").api.downloadAiHistory({ format: "json" })` from a macro saves the same JSON.

## Self-review

- Spec coverage: both formats and exact JSON shape (Task 1); Markdown structure/escaping/GM block (Task 1); defensive `visibleRecords` (Task 1); History-header button with gating and tooltip (Task 3); oldest-first, legacy handling with a note count, filename, notifications, failure handling, 5 MB warning (Task 2); `api.downloadAiHistory` (Task 2); testing groups (builders, window, visibility) covered; live verification listed. Filename timestamp source decided (wall clock).
- Spec ambiguity resolved: the spec says GM rows are "followed by an indented block" under a table, which Markdown tables cannot hold, so GM audience uses a bullet list per round (public keeps the table).
- Names consistent: `buildHistoryJson`, `buildHistoryMarkdown`, `escapeMarkdown`, `exportFilename`, `sortEncountersOldestFirst`, `collectArchivedEncounters`, `downloadAiHistory`.
