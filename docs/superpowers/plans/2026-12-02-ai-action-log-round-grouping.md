# AI Action Log: Collapsible Round Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** The AI Action Log window groups rows under per-round headers that collapse/expand, with "+N new" badges for rows arriving in collapsed rounds.

**Architecture:** `buildAiLogView` gains a `groups` array (rows bucketed by round) and takes the expand/unread state as inputs. A new pure helper `advanceRoundState` computes the next expand/unread state from per-round row counts, so the diffing logic is testable without Foundry. `AiActionLogApp` owns the state on the instance, calls the helper in `_prepareContext`, and handles a `toggleRound` action. The template renders groups; `rows` stays in the context for existing callers.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT `ApplicationV2`/Handlebars, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-action-log-round-grouping-design.md`

## Global Constraints

- Built on #950's window (`scripts/ui/ai-action-log-app.mjs`, `scripts/ui/ai-action-log-view.mjs`, `templates/ai-action-log.hbs`); no new imports between `scripts/` files, so **Architecture impact: none** (no `docs/architecture.md` refresh).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side files only; no `tools/agent-service/` change, so no `ops` ticket).
- `buildAiLogView` must stay pure (no Foundry globals); GM-only rows never reach non-GM groups (groups are built from the already-redacted `rows`).
- Collapsed bodies use the `hidden` attribute, never DOM removal. Header is a `<button aria-expanded>`.
- Records without a numeric `round` go to a "No round" group placed first.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from the version on `main` at merge time (0.128.13 when this plan was written; recheck).
- Opening/closing the window discards group state (state lives on the app instance); a combat change resets it.

## Review Focus

- A round filter active: single group, forced expanded, even if the user had collapsed it (Task 1 test).
- A record with `round: null`/missing: "No round" group first, toggleable, never throws (Task 1 + Task 2 tests).
- A player's group counts reflect only rows they may see; a GM-only row in a round never inflates a player's count or unread badge (Task 2 test uses `visibleRecords`-based counts).
- Changing the combatant filter must not raise false "+N new" badges (counts for unread are taken from all visible records, not the filtered rows) (Task 2 test).
- A toggle for a round that no longer exists (combat changed) is ignored (Task 3 test).

---

### Task 1: `groups` in `buildAiLogView` and `advanceRoundState`

**Files:**
- Modify: `scripts/ui/ai-action-log-view.mjs`
- Test: `tests/ai-action-log-view.test.mjs`

**Interfaces:**
- Consumes: existing `buildAiLogView(records, combatantInfo, { combatantId, round, isGM })`, `visibleRecords`.
- Produces:
  - `buildAiLogView(..., { ..., expandedRounds = null, unreadByRound = null })` where `expandedRounds` is `Set<number|null>|null` and `unreadByRound` is `Map<number|null, number>|null`; returns the existing fields plus
    `groups: Array<{ round: number|null, key: string, count: number, rows: Row[], expanded: boolean, unread: number }>`. `key` is `String(round)` or `"none"` for `null` (used for `data-round`). Ordering: `null` group first, then ascending round; rows keep log order.
  - `roundKey(round: number|null): string` and `parseRoundKey(key: string|undefined): number|null|undefined` (returns `undefined` for an unparseable key, `null` for `"none"`).
  - `roundCounts(records, isGM): Map<number|null, number>`: row counts per round over `visibleRecords(records, isGM)`, ignoring combatant/round filters.
  - `advanceRoundState(state, counts): { expanded: Set, unread: Map, seen: Map }` where `state` is `{ expanded: Set|null, unread: Map, seen: Map }` (or `null` for first render) and `counts` is a `roundCounts` result.

- [x] **Step 1: Write failing tests** in `tests/ai-action-log-view.test.mjs` (reuse the file's existing `record()` helper):
  - `groups buckets filtered rows by round, ascending, null round first`: records in rounds 2, 1, `null`, 2 → `groups.map(g => g.round)` equals `[null, 1, 2]`, counts `[1,1,2]`, and group 2's rows keep log order.
  - `default expansion: highest round expanded, earlier collapsed` (`expandedRounds` omitted): `groups.map(g => g.expanded)` equals `[false, true]` for rounds 1, 2. With only a null-round record, that group is expanded.
  - `expandedRounds and unreadByRound are copied in`: pass `new Set([1])` and `new Map([[1, 0], [2, 3]])` → group 1 `expanded: true, unread: 0`; group 2 `expanded: false, unread: 3`.
  - `a round filter yields one group, forced expanded` even when `expandedRounds` is `new Set()`.
  - `a player's counts exclude GM-only rows` (`isGM: false`, one `visibility: "gm"` record in round 1): group count excludes it.
  - `empty or malformed log gives groups []`.
  - `roundCounts ignores filters and redacts for players`.
  - `advanceRoundState`:
    - first call (`state: null`, counts `{1:2, 2:1}`) → `expanded` equals `Set{2}`, `unread` empty, `seen` equals counts;
    - a count rising in a collapsed round adds the delta to `unread`; in an expanded round adds nothing;
    - a round absent from `seen` (new round) is added to `expanded` with no unread, previous expansion untouched;
    - a count that falls or a round that vanishes drops stale `unread`/`expanded`/`seen` entries (combat log cleared);
    - with only a `null` round on first call, `expanded` equals `Set{null}`.
- [x] **Step 2: Run** `npx vitest run tests/ai-action-log-view.test.mjs`. Expected: FAIL (missing exports / `groups` undefined).
- [x] **Step 3: Implement** the four exports above in `scripts/ui/ai-action-log-view.mjs`. `groups` is bucketed from the already-built filtered `rows` (so redaction is inherited), Map-keyed by `round`. Default expanded set when `expandedRounds` is null: the maximum numeric round, else `{null}` if only the no-round group exists. When `selectedRound !== null`, force `expanded: true` and report `unread: 0` is NOT forced (copy as given). `advanceRoundState` never mutates its input; return fresh collections.
- [x] **Step 4: Run** the same command. Expected: PASS; also `npx vitest run tests/ai-action-log-app.test.mjs tests/ai-action-log-entry-points.test.mjs` still PASS (`rows` unchanged).
- [x] **Step 5: Commit**
```bash
git add scripts/ui/ai-action-log-view.mjs tests/ai-action-log-view.test.mjs
git commit -m "#1003: group AI action log rows by round (view + state helper)"
```

### Task 2: App state, `toggleRound` action, live-update diffing

**Files:**
- Modify: `scripts/ui/ai-action-log-app.mjs`
- Test: `tests/ai-action-log-app.test.mjs`

**Interfaces:**
- Consumes: Task 1's `buildAiLogView` (`expandedRounds`, `unreadByRound`), `roundCounts`, `advanceRoundState`, `parseRoundKey`.
- Produces: `AiActionLogApp` private state `#roundState` (`{expanded, unread, seen}` or `null`); `actions.toggleRound`; `_prepareContext()` now also returns `groups` (from the view). Exposed for tests: `AiActionLogApp#toggleRound(key: string): boolean` is reached via a public method `toggleRound(key)` returning `true` if the state changed (so tests need not simulate DOM events); the static action handler calls it and then `this.render()`.

- [x] **Step 1: Write failing tests** in `tests/ai-action-log-app.test.mjs` (use `setup`, `makeCombat`, `record`):
  - `context carries groups with the latest round expanded` (log in rounds 1 and 2).
  - `toggleRound expands a collapsed round and clears its badge`: after a second `_prepareContext` with a new round-1 row (round 1 collapsed), group 1 has `unread: 1`; `app.toggleRound("1")` returns `true`; next context shows `expanded: true, unread: 0`.
  - `a new row in a collapsed round raises the badge without expanding it`.
  - `a new round expands itself and leaves earlier rounds as the user left them`.
  - `toggling an expanded round collapses it`.
  - `a combatant filter change raises no badges` (set filter to `c2`, then back; badges stay 0).
  - `a player's unread excludes GM-only rows` (new `visibility: "gm"` row in a collapsed round: no badge).
  - `state resets when the combat changes` (switch `game.combat` to one with different `id`: expanded is `{latest}` again).
  - `toggleRound ignores an unknown round key` (`"99"`, `"bogus"`) returning `false`; `toggleRound("none")` works when a no-round group exists.
  - `the toggleRound action is registered` (`AiActionLogApp.DEFAULT_OPTIONS.actions.toggleRound` is a function).
- [x] **Step 2: Run** `npx vitest run tests/ai-action-log-app.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** in `ai-action-log-app.mjs`: add `#roundState = null` and reset it to `null` alongside the filters when `#combatId` changes. In `_prepareContext`, after the combat-change reset and before `buildAiLogView`, compute `counts = roundCounts(log, isGM)`, set `#roundState = advanceRoundState(#roundState, counts)`, and pass `expandedRounds: #roundState.expanded, unreadByRound: #roundState.unread` to `buildAiLogView`. `toggleRound(key)`: `parseRoundKey`; return `false` if `undefined` or the round is not in `#roundState.seen`; otherwise flip membership in `expanded`, delete its `unread` entry, return `true`. Static `#onToggleRound(event, target)` calls `this.toggleRound(target.dataset.round)` and `this.render()` (a full re-render of the single `main` part; filters live on the instance so nothing is lost). Auto-scroll: no change; toggling must not scroll-to-bottom, so `_preRender`'s existing "was at bottom" logic stays as is.
- [x] **Step 4: Run** the app, view and entry-point tests. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/ui/ai-action-log-app.mjs tests/ai-action-log-app.test.mjs
git commit -m "#1003: track expanded rounds and unread badges in the action log app"
```

### Task 3: Template, styling, localization, version bump

**Files:**
- Modify: `templates/ai-action-log.hbs`, `styles/dungeon.css`, `lang/en.json`, `module.json`
- Test: `tests/ai-action-log-app.test.mjs` (the file already reads the template via `readFileSync`; add template assertions next to the existing ones)

**Interfaces:**
- Consumes: `groups[]` from Task 1/2 (`key`, `round`, `count`, `rows`, `expanded`, `unread`).
- Produces: markup contract: `<section class="pf2edc-ai-action-log-group">` per group containing `<button class="pf2edc-ai-action-log-group-header" data-action="toggleRound" data-round="{{key}}" aria-expanded="…" aria-controls="…">` (chevron, title, count, optional `.pf2edc-ai-action-log-unread` badge) and an `<ol class="pf2edc-ai-action-log-rows" id="…" {{#unless expanded}}hidden{{/unless}}>` holding the existing row `<li>` markup unchanged.
- New lang keys (alphabetical in `lang/en.json`): `PF2EDC.AiActionLog.NoRound` = "No round", `PF2EDC.AiActionLog.ActionCount` = "{count} actions" (via `{{localize ... count=this.count}}`), `PF2EDC.AiActionLog.NewBadge` = "+{count} new".

- [x] **Step 1: Write failing tests** (template read as text, like the existing template tests): the template contains `data-action="toggleRound"`, `aria-expanded`, `{{#each groups}}`, `hidden`, and the `selectRow` row markup still appears exactly once (rows not duplicated); `lang/en.json` defines the three new keys; no `{{#each rows}}` remains. Also a `JSON.parse` of `lang/en.json` succeeds.
- [x] **Step 2: Run** `npx vitest run tests/ai-action-log-app.test.mjs`. Expected: FAIL.
- [x] **Step 3: Edit** the template: replace the single `<ol>…{{#each rows}}` block with `{{#each groups}}` sections as in the Interfaces block (header title is "Round N" via the existing `PF2EDC.AiActionLog.Round` key, or `NoRound` when `round` is null; the `{{#if rows.length}}` empty-state guard stays outside the groups loop, keyed on `groups.length`). Give each `<ol>` a unique id (`pf2edc-ai-log-round-{{key}}`). CSS: header button full-width flex row, chevron rotates via `[aria-expanded="true"]`, badge pill, `.pf2edc-ai-action-log-rows[hidden] { display: none; }`; the scroll container moves from the single `<ol>` to a new wrapper `<div class="pf2edc-ai-action-log-groups">` (flex 1, `overflow-y: auto`), and `_preRender`/`_onRender` in the app must query `.pf2edc-ai-action-log-groups` instead of `.pf2edc-ai-action-log-rows` (update both selectors and the existing auto-scroll tests that name the old class). Bump `module.json` `version` (patch) after re-reading `origin/main`'s version.
- [ ] **Step 4: Run** `npx vitest run` (full suite). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add templates/ai-action-log.hbs styles/dungeon.css lang/en.json module.json tests/ai-action-log-app.test.mjs scripts/ui/ai-action-log-app.mjs
git commit -m "#1003: render collapsible round groups in the AI action log"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Run a multi-round AI combat with the window open: earlier rounds collapsed, latest expanded; a row landing in a collapsed round shows "+N new" and clears on expand; a new round auto-expands; the round select narrows to one expanded group; a player sees no GM-only rows or counts.

## Self-review

- Spec coverage: grouping/order/counts, default expansion, forced expand under filter, copy-in of state (Task 1); instance state, toggle, badge, new-round expansion, combat reset (Task 2); header button/`aria-expanded`/`hidden`, empty state, no-round group (Task 3); out-of-scope items not touched.
- The spec's open question (re-render part vs direct DOM) is settled: full `render()` of the single part; filters live on the instance.
- Spec says to diff "record ids per round"; log records carry no stable id, so the plan diffs per-round visible row counts instead (log is append-only, so a count delta is the number of new rows).
