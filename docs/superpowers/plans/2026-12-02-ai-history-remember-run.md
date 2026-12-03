# AI Action Log History: Remember the Last-Viewed Run Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist the History-mode run selection in a hidden **client-scope** setting so reopening History returns to the run the user last viewed, while a **new run resets History to the current run** and a remembered run that no longer exists falls back silently.

**Architecture:** A hidden client setting `aiHistoryLastRun` holding `{ viewed, current }`; a pure `resolveRememberedRun({ stored, currentHistoryId, runs })` in `scripts/ai-history-store.mjs`; `AiActionLogApp` (`scripts/ui/ai-action-log-app.mjs`) initializes `#historyRunId` from the resolver on each History open (using #1150's `listArchivedRuns`) and writes the setting when the user chooses a run (`setRun`).

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 client settings, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-ai-history-remember-run-design.md`

## Global Constraints

- **Hard dependency:** #1150's plan (`docs/superpowers/plans/2026-12-02-ai-history-run-selector.md`) must be implemented first -- this plan uses its `listArchivedRuns({ isGM, currentHistoryId }, deps)`, `#historyRunId`, `setRun(historyId)`, `onRunsChange()` and the guard that clears `#historyRunId` when the current run changes. **If `listArchivedRuns` or `#historyRunId` is missing at implementation time, stop and report; do not recreate them.**
- **Existing facts (verified):** settings are registered in `scripts/module.mjs` with `game.settings.register(MODULE_ID, key, { scope, config, type, default })` (there is **no `scripts/settings.mjs`**; the spec's file name is wrong -- register beside the other settings, e.g. near `dungeonRuns` ~line 173); `ai-history-store.mjs` is the pure/injected-deps store module #1150 extends; #1150's run entries are `{ historyId, label, ..., isCurrent, ... }` newest first with the current run always included (except when `currentHistoryId` is null); #1150's default selection = the current run, else the newest run; `#historyId` = the current run when History was opened.
- **Setting:** `aiHistoryLastRun` -- `scope: "client"`, `config: false` (hidden), `type: Object`, default `{}`; value `{ viewed: <historyId>, current: <historyId or null> }`; a client-scope setting is per browser and per world.
- **Resolver (`resolveRememberedRun({ stored, currentHistoryId, runs }) -> historyId | null`, pure):** returns `stored.viewed` **only** when `stored` is an object with string `viewed`, `stored.current === currentHistoryId` (so a new run resets; `null === null` counts as a match for the no-current-run case) and `viewed` is among `runs` (an array of `{ historyId }` or of ids -- accept the #1150 entry shape); otherwise returns `currentHistoryId` when it is truthy, else the newest run's `historyId` (`runs[0]`), else `null`. Missing, empty, array or malformed `stored` falls back the same way; never throws; never mutates inputs.
- **Window:** opening History initializes `#historyRunId` **once per open** from `resolveRememberedRun` with `runs` = `listArchivedRuns(...)` (when the resolver returns the current run, set `#historyRunId = null` so #1150's "viewing the current run" representation is unchanged -- match whatever #1150 uses for "current" and note it); `setRun(chosen)` additionally writes `{ viewed: chosen, current: <present currentHistoryId> }` via an injected writer; choosing the current run stores it (equivalent to clearing); **closing the window no longer discards the choice** -- remove the #1150 reset-on-close for the viewed run (keep the reset of transient filters/encounter/round state) and let the resolver restore it on next open; #1150's reset when the current run changes now also falls out of the resolver comparing `current`, and its in-window guard stays as is. Current mode, Download, the encounter selection and the combatant/round filters are unchanged (**only the run is remembered**).
- **Accessor:** the window reads/writes through an injectable pair `{ readLastRun(), writeLastRun(value) }` defaulting to `game.settings.get/set(MODULE_ID, "aiHistoryLastRun")`; **a read or write failure is swallowed** (read -> `{}`, write -> logged at debug) so the window never breaks.
- **Errors:** a deleted remembered run, a value from an older run, and a malformed stored value all fall back to the current run silently (no message).
- **Out of scope:** remembering encounter/combatant/round, syncing across users or devices, the API deep link (#1237), pruning (#1238), any change to Current mode or Download.
- **Architecture impact:** none (a setting registration and one function in an existing file; no import edges change) -- still run the `update-architecture-docs` import-graph check in Task 2 to confirm.
- **Deployment impact:** none beyond Foundry's normal module reload (module code only; no `tools/agent-service/` change; no `ops` ticket).
- **Sequencing:** after #1150 (and it composes with #1152/#1153, which read the viewed run; no change needed there).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.66 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A new run started while an older run is remembered opens History on the **new current run** (stored `current` differs) (Task 1 test).
- A remembered run whose journal was deleted (not in `runs`), a stored value from another world's run, and malformed stored values (string, array, number, `viewed` not a string) all fall back without throwing (Task 1 test).
- With no current run (`currentHistoryId` null) the stored choice is honored only when it was stored with `current: null` and still exists; otherwise the newest run (Task 1 test).
- Closing then reopening History restores the choice; switching to Current mode and back does not lose it; a failing `game.settings.set` leaves the window working (Task 2 test).
- Nothing stored behaves exactly as #1150 (regression, Task 2 test).

---

### Task 1: Pure resolver

**Files:**
- Modify: `scripts/ai-history-store.mjs` (`resolveRememberedRun`)
- Test: `tests/ai-history-store.test.mjs` (extend; `ls tests | grep ai-history-store`)

**Interfaces:**
- Produces `resolveRememberedRun({ stored, currentHistoryId, runs })` per Global Constraints.

- [ ] **Step 1: Write failing tests**: remembered run returned when current matches and the run exists; new run (current differs) -> current; deleted run -> current; empty/malformed stored (each of `undefined`, `null`, `{}`, `[]`, `"x"`, `{ viewed: 3 }`) -> current; no current run -> newest run, and the `current: null` match case; accepts runs as entries or ids; inputs not mutated.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history-store.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1236: resolve the remembered History run"
```

---

### Task 2: Setting, window wiring and version

**Files:**
- Modify: `scripts/module.mjs` (register `aiHistoryLastRun`), `scripts/ui/ai-action-log-app.mjs` (initialize from the resolver, write on `setRun`, no discard on close, injectable accessor), `module.json`, `docs/architecture.md` (only if an edge changed)
- Test: `tests/ai-action-log-app*.test.mjs` (extend; `ls tests | grep ai-action-log`)

**Interfaces:**
- Consumes: Task 1; #1150's `listArchivedRuns`, `setRun`.

- [ ] **Step 1: Write failing tests (stub accessor)**: the choice is written on `setRun` with the present current id; restored on reopen after a close; choosing the current run stores it; a new current run resets to current on open; nothing stored -> #1150 behavior unchanged; read/write failures swallowed; Current mode and Download unaffected; transient filters still reset on close.
- [ ] **Step 2: Run** `npx vitest run tests/ai-action-log-app*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4:** Run the `update-architecture-docs` import-graph check (refresh only if an edge changed); bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts docs module.json tests
git commit -m "#1236: remember the last-viewed History run"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Pick an older run, close and reopen History and confirm it returns there; start a new run and confirm History opens on it; delete the remembered run's journal and confirm a silent fall back to the current run.

## Self-review

- Spec coverage: client-scope hidden setting `{ viewed, current }` (Task 2); pure resolver with the reset-on-new-run and missing-run rules (Task 1); initialize once per open, write on choice, survive close (Task 2); swallowed failures (Task 2); only the run is remembered (Global Constraints); regression (Task 2).
- Deviations (planning-time): the setting is registered in `module.mjs` (there is no `settings.mjs`); the resolver accepts #1150's run entries or plain ids; "current run" stays represented as #1150 represents it.
- Names consistent: `aiHistoryLastRun`, `resolveRememberedRun`, `readLastRun`, `writeLastRun`, `#historyRunId`, `setRun`, `listArchivedRuns`.
