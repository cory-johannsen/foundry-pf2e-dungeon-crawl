# AI Action Log: Sidebar Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An always-available "AI Log" Foundry sidebar tab, visible to every user, hosting the same view as the #950 window with the same live-update path.

**Architecture:** Extract the window's view logic (context building, filters, round-group state, scroll/filter wiring, row/round actions) into a mixin `AiActionLogViewMixin(Base)` in a new `scripts/ui/ai-action-log-core.mjs`. `AiActionLogApp` (window) and a new `AiActionLogTab` (sidebar, extends Foundry's `AbstractSidebarTab`) are thin shells over it. The tab is registered by mutating `Sidebar.TABS` and `CONFIG.ui` in the `init` hook, behind a feature check. `refreshAiActionLogWindow` is generalized to also re-render the tab when it is the active sidebar tab.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 `ApplicationV2`/Handlebars/`AbstractSidebarTab`, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-action-log-sidebar-tab-design.md`

## Global Constraints

- Builds on #950 (`ai-action-log-app.mjs`, `ai-action-log-view.mjs`, `templates/ai-action-log.hbs`) and #1003 (round groups, already merged). `buildAiLogView` stays pure and unchanged; the tab calls it exactly as the window does, with the same privacy rules (`isGM` from `game.user.isGM`; non-GM output strips GM-only rows, rationale, fallback tags and stall notes).
- Tab id is exactly `"pf2edcAiLog"`; icon `"fa-solid fa-scroll"`; no `gmOnly`/`hasPermission` flag, no `documentName`, no settings.
- **Use the existing lang keys** `PF2EDC.AiActionLog.*` (the spec's `PF2EDC.AiLog.*` names do not exist). Add one key: `PF2EDC.AiActionLog.Tab` = "AI Log" (alphabetical in `lang/en.json`). Tab tooltip and popout title use `PF2EDC.AiActionLog.Tab` and `PF2EDC.AiActionLog.Title` respectively.
- Registration failure (no `Sidebar.TABS` object, no `AbstractSidebarTab`, frozen registry, any throw) logs exactly one `console.warn` and leaves the window as the only entry point; nothing else may break.
- Existing exports of `ai-action-log-app.mjs` keep working (existing tests import `isScrolledToBottom`, `refreshAiActionLogWindow`, `shouldRefreshAiActionLog`, `aiLogCombat`, `panToLogToken`, `openAiActionLog`, `aiActionLogSceneTool`, `bindAiActionLogCardLink`, `AiActionLogApp`).
- **Architecture impact:** new file `scripts/ui/ai-action-log-core.mjs` and `scripts/ui/ai-action-log-tab.mjs` with new imports -> run the `update-architecture-docs` skill in the same PR and update `docs/architecture.md` (the AI action log paragraph near line 419).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side files only; no `tools/agent-service/` change, so no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from the version on `origin/main` at merge time (0.129.1 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- Tab registered when `Sidebar.TABS` is a writable object; a stub with no `TABS`, a frozen `TABS`, or a missing `AbstractSidebarTab` logs one warning, registers nothing and never throws (Task 2 tests).
- Inactive tab must not render on a log change (it would instantiate/render a hidden tab on every agentLog update); it renders on activation (Task 3 tests).
- Non-GM user in the tab gets the same redacted view as in the window (Task 1 golden test uses `isGM:false`).
- A chat-card link with a `combatantId` while the tab exists sets the tab's filter without rendering/switching tabs; with no tab instance it is a silent no-op (Task 3 test).
- Refresh with `ui` undefined or `ui.sidebar` missing (early load, canvas-less client) never throws into the combat pipeline (Task 3 test).

---

### Task 1: Extract `AiActionLogViewMixin` into `ai-action-log-core.mjs`

Pure refactor: window behavior unchanged, existing tests stay green.

**Files:**
- Create: `scripts/ui/ai-action-log-core.mjs`
- Modify: `scripts/ui/ai-action-log-app.mjs`
- Test: `tests/ai-action-log-core.test.mjs` (new), existing `tests/ai-action-log-app.test.mjs`, `tests/ai-action-log-entry-points.test.mjs` must still pass untouched

**Interfaces:**
- Produces (all exported from `ai-action-log-core.mjs`, none touch `foundry.*` at module top level so the file imports cleanly under test without a global stub):
  - `MODULE_ID` (`"pf2e-dungeon-crawl"`), `isScrolledToBottom(el, tolerance = 20)`, `aiLogCombat(combat)`, `panToLogToken(tokenId, cv = globalThis.canvas)`, `combatantInfo(combat, isGM)` -- moved verbatim from `ai-action-log-app.mjs` (`combatantInfo` becomes exported).
  - `buildAiLogContext({ combat, state, isGM, info })` -> context object: pure-ish helper holding the body of today's `_prepareContext`, where `state` is `{ combatId, combatantId, round, roundState }` and the return is `{ context, state }` (next state). With no log combat it returns `{ context: { hasCombat:false, rows:[], groups:[], combatants:[], rounds:[], roundOptions:[] }, state }` unchanged.
  - `AiActionLogViewMixin(Base)` -> class extending `Base` (which must already be Handlebars-capable) that provides: `static DEFAULT_OPTIONS = { actions: { selectRow, toggleRound } }`, `static PARTS = { main: { template: "modules/pf2e-dungeon-crawl/templates/ai-action-log.hbs" } }`, `toggleRound(key)`, `setFilters({combatantId, round})`, `get filters()`, `_prepareContext()`, `_preRender()`, `_onRender()` -- all with the exact behavior they have in `AiActionLogApp` today.
- Consumes: `advanceRoundState`, `buildAiLogView`, `logCombatantLabel`, `parseRoundKey`, `roundCounts` from `ai-action-log-view.mjs`.

- [ ] **Step 1: Write failing tests** in `tests/ai-action-log-core.test.mjs`: (a) `AiActionLogViewMixin(class { async _prepareContext(){} })` produces a class whose instance `setFilters({combatantId:"c1", round:"2"})` yields `filters` `{combatantId:"c1", round:2}`, and `""`/`null` clear them; (b) `buildAiLogContext` with `combat: null` returns `hasCombat:false` and empty `groups`; (c) golden test: with a fake combat (`getFlag` returning a 2-record `agentLog`, one record `gmOnly:true`; two combatants) `buildAiLogContext(... isGM:true)` equals `{hasCombat:true, isGM:true, ...buildAiLogView(log, info, {...})}` for the same inputs, and with `isGM:false` the GM-only row is absent from every group's rows; (d) a changed `combat.id` resets `combatantId`, `round` and `roundState` in the returned state; (e) `toggleRound` on an unknown round key returns `false` and a known key flips `expanded` and clears its unread.
- [ ] **Step 2: Run** `npx vitest run tests/ai-action-log-core.test.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3: Create `ai-action-log-core.mjs`**: move `isScrolledToBottom`, `aiLogCombat`, `panToLogToken`, `combatantInfo` over unchanged; implement `buildAiLogContext` from `_prepareContext`'s body (state in/out instead of private fields); implement the mixin with private fields `#state` (the four values) and `#wasAtBottom`, reading `game.combat`/`game.user` inside `_prepareContext` only. The mixin's `_onRender` keeps the two `change` listeners on `select[data-pf2edc-filter]` and the auto-scroll on `.pf2edc-ai-action-log-groups`; `selectRow` keeps the `.pf2edc-ai-details` guard then `panToLogToken(target?.dataset?.tokenId)`; `toggleRound` action calls `this.toggleRound` then `this.render()`.
- [ ] **Step 4: Rewrite `AiActionLogApp`** as `class AiActionLogApp extends AiActionLogViewMixin(HandlebarsApplicationMixin(ApplicationV2))` keeping only `DEFAULT_OPTIONS` (`id`, `tag`, `window`, `position`; actions come from the mixin via Foundry's options merge, so do not repeat them) and nothing else. In `ai-action-log-app.mjs` re-export the moved helpers (`export { isScrolledToBottom, aiLogCombat, panToLogToken } from "./ai-action-log-core.mjs"`) so existing imports keep resolving. Keep `refreshAiActionLogWindow`, `shouldRefreshAiActionLog`, `openAiActionLog`, `aiActionLogSceneTool`, `bindAiActionLogCardLink` in place.
- [ ] **Step 5: Run** `npx vitest run tests/ai-action-log-core.test.mjs tests/ai-action-log-app.test.mjs tests/ai-action-log-entry-points.test.mjs tests/ai-action-log-view.test.mjs`. Expected: all PASS. If an existing test reaches into `AiActionLogApp`'s private behavior via the stub `ApplicationV2`, adjust the stub (not the assertions).
- [ ] **Step 6: Commit**
```bash
git add scripts/ui/ai-action-log-core.mjs scripts/ui/ai-action-log-app.mjs tests/ai-action-log-core.test.mjs
git commit -m "#1004: extract AiActionLogViewMixin shared by window and sidebar tab"
```

---

### Task 2: `AiActionLogTab` and registration

**Files:**
- Create: `scripts/ui/ai-action-log-tab.mjs`
- Modify: `scripts/module.mjs` (the first `Hooks.once("init", ...)` block, line ~157), `lang/en.json`, `styles/dungeon.css`
- Test: `tests/ai-action-log-tab.test.mjs` (new)

**Interfaces:**
- Consumes: `AiActionLogViewMixin` from Task 1.
- Produces (exported from `ai-action-log-tab.mjs`):
  - `AI_LOG_TAB_ID = "pf2edcAiLog"`
  - `createAiActionLogTab(AbstractSidebarTab) -> class` : `class extends AiActionLogViewMixin(AbstractSidebarTab)` with `static tabName = AI_LOG_TAB_ID`, `static DEFAULT_OPTIONS = { id: "pf2edc-ai-action-log-tab", classes: ["pf2edc-ai-action-log-tab"], window: { title: "PF2EDC.AiActionLog.Title", icon: "fa-solid fa-scroll" } }`, and `async _onActivate(...args)` that calls `super._onActivate?.(...args)` then `this.render()` (an inactive tab re-renders on activation).
  - `registerAiActionLogTab({ Sidebar = foundry?.applications?.sidebar?.Sidebar, AbstractSidebarTab = foundry?.applications?.sidebar?.AbstractSidebarTab, ui: uiConfig = globalThis.CONFIG?.ui, warn = console.warn } = {}) -> boolean`: when `Sidebar.TABS` is a non-frozen object, `AbstractSidebarTab` is a function and `uiConfig` is an object, sets `Sidebar.TABS[AI_LOG_TAB_ID] = { tooltip: "PF2EDC.AiActionLog.Tab", icon: "fa-solid fa-scroll" }` and `uiConfig[AI_LOG_TAB_ID] = createAiActionLogTab(AbstractSidebarTab)`, returns `true`; otherwise (or on any throw) calls `warn` exactly once with a message starting `` `${MODULE_ID} | #1004:` `` and returns `false`. Idempotent: a second call when already registered returns `true` without a warning.

- [ ] **Step 1: Write failing tests** (`tests/ai-action-log-tab.test.mjs`, no global `foundry` needed because the registrar takes injected deps): (a) with `Sidebar = { TABS: {} }`, `AbstractSidebarTab = class { async _onActivate(){} render(){} }`, `uiConfig = {}` -> returns `true`; `TABS.pf2edcAiLog` equals `{ tooltip: "PF2EDC.AiActionLog.Tab", icon: "fa-solid fa-scroll" }` (no `gmOnly`, no `documentName`); `uiConfig.pf2edcAiLog.tabName === "pf2edcAiLog"`; (b) `Sidebar = {}` -> `false`, `warn` called once, `uiConfig` untouched; (c) `Object.freeze({})` as `TABS` -> `false`, one warning, no throw; (d) `AbstractSidebarTab` undefined -> `false`, one warning; (e) second call returns `true` with zero warnings; (f) the created tab's `_onActivate` calls `render` once and the base `_onActivate` once; (g) `JSON.parse(lang/en.json)` has `PF2EDC.AiActionLog.Tab`; (h) `module.mjs` source contains `registerAiActionLogTab(` inside the `Hooks.once("init"` block (read as text, like `ai-action-log-entry-points.test.mjs` does for `module.mjs`).
- [ ] **Step 2: Run** `npx vitest run tests/ai-action-log-tab.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `ai-action-log-tab.mjs` per the Interfaces block (wrap the registration body in `try/catch`; freeze check via `Object.isFrozen`/`Object.isExtensible`). In `module.mjs`'s init hook add `registerAiActionLogTab();` (own `try/catch` is unnecessary since it never throws) and its import. Add the lang key. CSS: `.pf2edc-ai-action-log-tab { display: flex; flex-direction: column; overflow: hidden; }` next to the existing `#pf2edc-ai-action-log-app .window-content` rule, so the tab content scrolls inside `.pf2edc-ai-action-log-groups` as the window's does.
- [ ] **Step 4: Run** `npx vitest run tests/ai-action-log-tab.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/ui/ai-action-log-tab.mjs scripts/module.mjs lang/en.json styles/dungeon.css tests/ai-action-log-tab.test.mjs
git commit -m "#1004: register the AI Log sidebar tab"
```

---

### Task 3: Live update, filter hand-off, docs, version bump

**Files:**
- Modify: `scripts/ui/ai-action-log-app.mjs`, `scripts/module.mjs` (hooks at lines ~995-1000), `docs/architecture.md`, `module.json`
- Test: `tests/ai-action-log-tab.test.mjs` (add), `tests/ai-action-log-entry-points.test.mjs` (module.mjs wiring assertions)

**Interfaces:**
- Consumes: `AI_LOG_TAB_ID` (Task 2), `AiActionLogApp`/`openAiActionLog` (existing).
- Produces in `ai-action-log-app.mjs`:
  - `refreshAiActionLogViews(instances, uiRef = globalThis.ui)`: re-renders the open window (`instances?.get?.(APP_ID)?.render()`) **and**, only when `uiRef?.sidebar?.tabGroups?.primary === AI_LOG_TAB_ID`, `uiRef[AI_LOG_TAB_ID]?.render()`. Never throws (same `console.error` convention with `#1004:` prefix).
  - `refreshAiActionLogWindow(instances)` stays exported and keeps its window-only behavior (existing tests), now documented as the window half; `module.mjs` switches to `refreshAiActionLogViews`.
  - `openAiActionLog(filters, deps)` gains an optional `deps.tab = globalThis.ui?.[AI_LOG_TAB_ID]`: after setting the window filters, `tab?.setFilters?.({ combatantId, round })` **without** calling `tab.render()` or switching tabs.

- [ ] **Step 1: Write failing tests**: (a) `refreshAiActionLogViews` with an active tab (`ui.sidebar.tabGroups.primary === "pf2edcAiLog"`) renders both the window stub and `ui.pf2edcAiLog`; (b) with another tab active, only the window renders and the tab's `render` is not called; (c) `uiRef` `undefined` / `{}` / `{sidebar:{}}` do not throw and still render the window; (d) a `render` that throws is caught and logged, and the other view still renders; (e) `openAiActionLog({combatantId:"c9"}, { instances, create, tab })` calls `tab.setFilters` with `{combatantId:"c9", round: undefined}` and never `tab.render`; with `tab` undefined it does not throw; (f) `module.mjs` source calls `refreshAiActionLogViews(` in the `updateCombat` hook and the `createCombat/deleteCombat/canvasReady` loop and no longer calls `refreshAiActionLogWindow(` there.
- [ ] **Step 2: Run** `npx vitest run tests/ai-action-log-tab.test.mjs tests/ai-action-log-entry-points.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the three changes per Interfaces; update the two hook call sites in `module.mjs`; import `AI_LOG_TAB_ID` into `ai-action-log-app.mjs` from the tab file (tab imports core only, so no cycle). The existing `combatStart`/`combatRound` need no new wiring: the `updateCombat` hook already covers `started`, and round changes don't alter the log.
- [ ] **Step 4: Docs.** Run the `update-architecture-docs` skill: refresh the `docs/architecture.md` import diagram for `ai-action-log-core.mjs` and `ai-action-log-tab.mjs` and update the AI action log paragraph (~line 419) to say the window and the sidebar tab share `AiActionLogViewMixin`. Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts/ui/ai-action-log-app.mjs scripts/module.mjs docs/architecture.md module.json tests/ai-action-log-tab.test.mjs tests/ai-action-log-entry-points.test.mjs
git commit -m "#1004: live-update the AI Log sidebar tab; share filters with the window"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). On the Foundry 14.368 world, as a GM and a player account: the "AI Log" tab appears in the sidebar (open question from the spec: its position is wherever `Sidebar.TABS` insertion order puts it, last; accept unless it is hidden or breaks layout); `ui[pf2edcAiLog]` is the tab instance (if not, the refresh lookup in `refreshAiActionLogViews` must use the sidebar's own tab accessor instead -- confirm and fix in the same PR); run an AI combat and rows appear live while the tab is active; the player sees no GM-only rows/rationale; the tab pops out; the window still opens from the scene tool; clicking the chat-card link filters the window and the tab.

## Self-review

- Spec coverage: registration + fallback (Task 2), tab class/popout/`_onActivate` (Task 2), shared view code (Task 1), live update active/inactive (Task 3), window interaction + filter hand-off (Task 3), privacy (Task 1 golden test), testing list (all four spec groups covered), no settings (none added). Spec's `PF2EDC.AiLog.*` keys intentionally replaced by existing `PF2EDC.AiActionLog.*`.
- Types: `AI_LOG_TAB_ID`, `AiActionLogViewMixin`, `createAiActionLogTab`, `registerAiActionLogTab`, `refreshAiActionLogViews` are named identically across tasks.
