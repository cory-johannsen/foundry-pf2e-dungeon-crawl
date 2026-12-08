# GM Curse Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only ApplicationV2 window, opened from a scene-control tool, that lists every curse on the actors of the current scene's tokens plus the party (target, source, counteract level and DC, remaining duration, status) with a one-click Remove through the existing `removeCurse`.

**Architecture:** A pure collector and row formatter in a new `scripts/curse-panel.mjs` (no Foundry imports), a thin ApplicationV2 `CursePanelApp` in `scripts/ui/curse-panel-app.mjs` with a Handlebars template, and the scene-control tool wired in `module.mjs` next to the marching-order and AI-log tools. Live updates come from effect/token hooks that re-render an open window.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`, ApplicationV2 + Handlebars), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-gm-curse-panel-design.md` (#1209)

## Global Constraints

- GM only: the tool is `visible: game.user.isGM`; opening and every action re-check `game.user.isGM`.
- Rows: every curse effect (`findCurses(actor)`) of the actor of each token on `canvas.scene` plus `game.actors.party.members`; a linked actor present as several tokens, or also in the party, lists each curse once (dedupe by effect uuid); tokens/actors that are unreadable or have no curse record are skipped. Sorted by target name, then source ability. Empty state when no rows.
- Columns: target, source ability (`curse.sourceAbility`), counteract level and DC (`counteractLevel`, `counteractDC`, DC may be null), remaining duration (`"unlimited"` for `isUnlimitedCurse`), status note: `"suppressed until round N"` when `suppressedUntil` is set (round from `suppressedUntil.round`, plain "suppressed" when null), `"removable only by Wish"` when `removableOnlyBy === "wish"`.
- Remove: `removeCurse(effect, { reason: "removed by GM" }, deps)` (clears the token filter and granted item); a Wish-only curse asks `foundry.applications.api.DialogV2.confirm` first; a failed removal is reported in the window and logged and the row stays; counteract and Wish chat-card flows unchanged.
- Open actor: each row links to the actor sheet.
- A curse stays listed after combat ends (the collector reads effects, never combat state); no polling.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code, template and lang only; no `tools/agent-service/` change, no `ops` ticket. A GM window needs a live check, so the worker moves #1209 to `verification` (open) after merge, merging with explicit `--subject/--body` containing only "Refs #1209".

## Architecture impact

New files `scripts/curse-panel.mjs` (imports `curse.mjs`) and `scripts/ui/curse-panel-app.mjs` (imports `curse-panel.mjs`, `curse.mjs`; imported by `module.mjs`). Task 3 refreshes `docs/architecture.md` via the `update-architecture-docs` skill.

## Planner decisions

- **Duration reading** (`formatCurseDuration(effect, { currentRound })`): `isUnlimitedCurse(effect)` → `"unlimited"`; else from `system.duration` `{ value, unit }`: unit `rounds` → `"N rounds"`, `seconds`/`minutes`/`hours`/`days` → `"N <unit>"` (value 1 singular), anything else or a non-finite value → `"?"`. No attempt to compute elapsed time (the effect's own remaining value is not readable reliably across systems).
- **Names:** scene tool `pf2edc-curse-panel` (icon `fa-solid fa-skull-crossbones`), lang keys `PF2EDC.SceneControl.CursePanelLabel` and `PF2EDC.CursePanel.*` (Title, Empty, Remove, Open, ConfirmWish, RemoveFailed, Unlimited/Suppressed/WishOnly strings are code constants in the pure module, not lang keys, to keep it Foundry-free), template `templates/curse-panel-app.hbs`, window id `pf2edc-curse-panel-app`.
- **Live updates:** `registerCursePanelRefresh(instances = foundry.applications.instances)` hooks `createItem`/`updateItem`/`deleteItem` (curse-record items only), `canvasReady` and `createToken`/`deleteToken`; each re-renders the window if it is open, debounced 100 ms (injected timer).
- **Tool wiring:** a `cursePanelSceneTool(localize, open)` factory mirroring `marchingOrderSceneTool` in `curse-panel-app.mjs`; `module.mjs`'s `getSceneControlButtons` pushes/assigns it exactly where the marching-order and AI-log buttons go.

## Review Focus

- Two tokens of one linked actor (and the actor also in the party) list a curse once (Task 1 test).
- A curse on an actor not on the scene and not in the party is not listed (Task 1 test).
- A curse record with null DC, `suppressedUntil` without a round, and `removableOnlyBy: "wish"` format without error (Task 1 test).
- A Wish-only Remove declined at the confirm removes nothing; a failing `removeCurse` leaves the row and shows the error (Task 2 test).
- A non-GM user: tool not visible, action refuses (Task 2 test).

### Task 1: Collector and row formatter (pure)

**Files:**
- Create: `scripts/curse-panel.mjs`
- Test: `tests/curse-panel.test.mjs`

**Interfaces:**
- Produces:
  - `formatCurseDuration(effect): string` (Planner decisions).
  - `curseStatus(curse): string` — `""`, `"suppressed until round N"` / `"suppressed"`, `"removable only by Wish"`, joined with `"; "` when both.
  - `collectCurseRows({ tokens, partyActors }): Row[]` where `Row = { effectUuid, effectId, actorId, actorUuid, target, source, level, dc, duration, status, wishOnly }`; `tokens` are token documents/placeables with `.actor`; dedupe by `effect.uuid`; sorted by `target` then `source` (`localeCompare`); never throws (a bad token/actor is skipped).

- [ ] **Step 1: Write the failing tests** with fake actors/effects (`itemTypes.effect` array, `flags["pf2e-dungeon-crawl"].curse`, `system.duration`): the Review Focus dedupe and scope cases; sort order; unlimited duration (`system.duration.unit === "unlimited"`) reads `"unlimited"`; 10 rounds → `"10 rounds"`, 1 minute → `"1 minute"`, odd unit → `"?"`; status strings for each combination; null DC passes through as `null`; a token whose `actor` getter throws is skipped; empty input → `[]`.
- [ ] **Step 2: Run** `npx vitest run tests/curse-panel.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1209: curse panel collector"`

### Task 2: Window, remove action, tool and refresh

**Files:**
- Create: `scripts/ui/curse-panel-app.mjs`, `templates/curse-panel-app.hbs`
- Modify: `scripts/module.mjs` (import and tool wiring; `safeRegister("registerCursePanelRefresh", ...)`), `lang/en.json`
- Test: `tests/curse-panel-app.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `removeFromPanel(row, { findEffect(uuid), confirmWish(row), removeCurse, announce, whisper, isGm }): Promise<{ removed: boolean, reason?: string }>` — pure-ish and tested without Foundry: refuses when not GM; resolves the effect from `row.effectUuid` (`not found` reason when gone); for `row.wishOnly` awaits `confirmWish` and returns `{ removed: false, reason: "declined" }` on false; calls `removeCurse(effect, { reason: "removed by GM" }, { announce, whisper })`; a false return gives `{ removed: false, reason: "failed" }`; never throws.
  - `CursePanelApp` (`ApplicationV2` + Handlebars, `id: "pf2edc-curse-panel-app"`, actions `removeCurse` and `openActor`), `_prepareContext` builds rows with `collectCurseRows({ tokens: canvas.scene?.tokens ?? [], partyActors: game.actors?.party?.members ?? [] })`, a `canRemove` flag and any `error` message from the last failed removal; a second tool click re-focuses (`render(true)` on the existing instance via `foundry.applications.instances.get(id)`).
  - `cursePanelSceneTool(localize, open)`, `registerCursePanelRefresh(instances, hooks, { setTimer, clearTimer })`.

- [ ] **Step 1: Write the failing tests:** `removeFromPanel` for each path (not GM, gone, normal removal passes the exact reason string, Wish-only declined/accepted, `removeCurse` false, `removeCurse` throwing); `cursePanelSceneTool(...)` has `name: "pf2edc-curse-panel"`, `button: true`, and `visible` reflects `game.user.isGM` (test both with a stubbed `game`); `registerCursePanelRefresh` with fake hooks and timers re-renders an open window once for three quick curse-item events, ignores a non-curse item, and does nothing when the window is closed.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the app, template (table with the Task 1 columns, Remove and Open buttons per row, the empty state, an error line), lang keys, and the `module.mjs` wiring. **Step 4: Run** `npx vitest run tests/curse-panel-app.test.mjs tests/curse-panel.test.mjs` → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1209: GM curse panel window, remove action and scene tool"`

### Task 3: Architecture docs, version, gate

- [ ] **Step 1:** Run the `update-architecture-docs` skill: add `curse-panel.mjs` and `ui/curse-panel-app.mjs` to the graph and a one-sentence subsystem note (GM-only panel over `curse.mjs`'s `findCurses`/`removeCurse`, opened from a scene-control tool like the marching-order window).
- [ ] **Step 2:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s (0.131.164 when planned).
- [ ] **Step 3: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 4: Commit** `git add -A && git commit -m "#1209: architecture docs and version bump"`; open the PR "Refs #1209"; merge with explicit `--subject/--body`; apply `verification`; release `in progress` and `claimed`.
