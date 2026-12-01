# Player-Rolled Initiative Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Party actors with a connected, non-GM owning player roll their own initiative; AI-controlled combatants still autoroll at creation; the combat starts automatically when the last waiting player has rolled, or when the GM clicks **Start now**.

**Architecture:** `startCombat` partitions combatants with a pure helper. With nobody waiting the path is byte-for-byte today's. With waiters it autorolls the rest (detection deferred), records the waiter ids on the combat (`flags[MODULE_ID].awaitingInitiative`), posts one chat prompt with a GM **Start now** button, and returns without starting. A GM-side `updateCombatant` hook calls `finishPendingInitiative(combat)` once no waiter is still pending; that function (idempotent) builds the detection matrix, starts the combat and unpauses a GM-less run.

**Tech Stack:** Foundry VTT v13 module, ES modules, Vitest (node environment, hand-built stubs).

**Spec:** `docs/superpowers/specs/2026-12-01-player-rolled-initiative-design.md` (issue #1327). This plan amends the spec in one place: "all waiters are in" is derived from the combatants' current `initiative` (`pendingInitiativeIds`) instead of removing ids from the flag, which removes the read-modify-write race when two players roll at once. The pure `markInitiativeRolled` in the spec's test list is replaced by `pendingInitiativeIds`.

## Global Constraints

- A combatant waits only if its actor is in the party ids, the run is not GM-less, and some active non-GM user has OWNER permission on the actor. Everything else autorolls. (spec Resolved decision 3, Partitioning)
- With no waiting combatant, `startCombat` makes exactly today's calls: `rollStealthInitiativeAndDetect(combat, combatants, { partyIds })`, `combat.startCombat()`, `unpauseIfGmLessRun`. (spec Anti-goals)
- The combat must never start twice (two players rolling at once) and must never stall for an absent player: **Start now** always exists. (spec Anti-goals)
- Staged / manual-start encounter scenes (`stageCombatForEncounterId`) are untouched and never set `awaitingInitiative`. (spec Non-goals)
- Detection (stealth matrix) is computed once, after every initiative exists; waiting Avoiding-Notice members are told to roll Stealth. (spec Stealth)
- Only the active GM client acts in the auto-start hook, using `game.users?.activeGM?.isSelf ?? game.user?.isGM` (the pattern already in `module.mjs`). (spec Auto-start hook)
- A hook handler must never throw: catch and `console.error("pf2e-dungeon-crawl | #1327: ...")`.
- User-visible strings are localized under `PF2EDC.Dungeon.Combat.` in `lang/en.json`; chat strings are escaped as `stealthDefaults.chat` does.
- Bump `module.json` `version` (patch) from the current `origin/main` value at merge time, never reuse a number. Run the `update-architecture-docs` skill; the spec expects no import changes. (CLAUDE.md)
- Work in a git worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Run `npx vitest run` before each commit. (CLAUDE.md)

## Review Focus

- No online player owners (solo GM, GM-less run, AI-only party): the exact old call sequence, nothing new posted. (Tasks 3, 4)
- Two players roll simultaneously, or the last roll arrives while **Start now** is clicked: one `startCombat`. (Task 5)
- A waiting Avoiding-Notice member: prompt says Stealth, and the detection matrix uses their rolled initiative and is built once. (Tasks 2, 5)
- GM begins the combat from Foundry's tracker while a flag is pending: flag cleared, no second start. (Task 6)
- A waiter's token is deleted before rolling: they stop counting as pending. (Task 1)

---

### Task 1: Pure helpers

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (export next to `isAgentEligible`, ~L240)
- Test: `tests/dungeon-combat-player-initiative.test.mjs` (new)

**Interfaces:**
- Produces:
  - `partitionInitiativeRollers(combatants, { partyIds, isGmLess, ownerOnline }): { waiting: Combatant[], autoroll: Combatant[] }` — a combatant waits iff `!isGmLess && partyIds.has(c.actor?.id) && ownerOnline(c.actor)`; order preserved in both lists.
  - `pendingInitiativeIds(flagIds: string[], combatants: Iterable<{id, initiative}>): string[]` — the flag ids whose combatant still exists in `combatants` and has `initiative == null` (ids no longer in the combat do not count as pending).
  - `defaultOwnerOnline(actor): boolean` — `game.users.some(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"))` (not unit-tested beyond a small stub test).

- [x] **Step 1: Write failing tests** in the new test file: online owner waits; offline owner autorolls; `isGmLess:true` autorolls everyone; non-party actor autorolls; party actor whose `ownerOnline` is false autorolls; empty waiting returns every combatant in `autoroll`; order preserved. `pendingInitiativeIds(['a','b'], [{id:'a',initiative:12},{id:'b',initiative:null}])` is `['b']`; an id missing from the combatants is dropped; `[]` flag gives `[]`; `initiative: 0` counts as rolled (use `== null`, not falsy). `defaultOwnerOnline` with a stub `game.users` returns true only for an active non-GM OWNER, false for an active GM-only owner and for an inactive non-GM owner.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-player-initiative.test.mjs` — expect FAIL (not exported).
- [x] **Step 3: Implement** the three functions. Pure except `defaultOwnerOnline`, which reads `game.users`.
- [x] **Step 4: Run** the file, then `npx vitest run`.
- [x] **Step 5: Commit** `#1327: initiative partition helpers`.

### Task 2: Split detection out of `rollStealthInitiativeAndDetect`

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`rollStealthInitiativeAndDetect`, ~L362-456)
- Test: `tests/dungeon-combat-stealth-start.test.mjs` (existing — must pass unchanged) and `tests/dungeon-combat-player-initiative.test.mjs`

**Interfaces:**
- Produces (exported for tests):
  - `findSneakers(combatants, partyIds): Combatant[]` — the existing "party combatants whose actor is Avoiding Notice and has a stealth skill" selection, lifted verbatim.
  - `applyDetection(combat, combatants, rolled, d, partyIds): Promise<void>` — everything from `const sneakerSides` through the chat loop, taking `rolled: {combatant, result}[]`.
  - `rollStealthInitiativeAndDetect(combat, combatants, deps)` keeps its signature and behavior, composed from the two; new optional `deps.deferDetection` (default false): when true it still rolls initiative (others via `rollInitiative`, sneakers via Stealth + `setMultipleInitiatives`) but returns before `applyDetection`.

- [x] **Step 1: Write failing tests** (player-initiative file): `findSneakers` returns only an Avoiding-Notice party member with a stealth skill; `rollStealthInitiativeAndDetect(..., { ...deps, deferDetection: true })` with one sneaker makes the same `rollInitiative`/`setMultipleInitiatives` calls as the existing test but never calls `setFlag` for `detection`, `setCondition` or `chat`; `applyDetection` with a `rolled` list produces the same `detection` flag as the existing "one sneaker" test (reuse that fixture shape from `dungeon-combat-stealth-start.test.mjs`).
- [x] **Step 2: Run** the new tests — expect FAIL; `dungeon-combat-stealth-start.test.mjs` currently passes.
- [x] **Step 3: Refactor** with no behavior change when `deferDetection` is false. Keep the "no sneakers → one `rollInitiative(allIds, { skipDialog: true })` and nothing else" branch exactly.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat-stealth-start.test.mjs tests/dungeon-combat-player-initiative.test.mjs` — expect PASS; then the full suite.
- [x] **Step 5: Commit** `#1327: split stealth detection out of initiative roll`.

### Task 3: `startCombat` waiting path and chat prompt

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`startCombat` ~L283-311; new `postInitiativePrompt`)
- Modify: `lang/en.json`
- Test: `tests/dungeon-combat-player-initiative.test.mjs`

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces:
  - `startCombat` internals take injectable deps for tests (`deps = { ownerOnline: defaultOwnerOnline, isGmLess, postPrompt: postInitiativePrompt }`, trailing optional arg; production callers unchanged).
  - `postInitiativePrompt(combat, waiting, sneakerIds)` creates one public ChatMessage with `flags[MODULE_ID].initiativePrompt = { combatId }` and a `<button data-pf2edc-start-now>` ("Start now").
  - Lang keys: `PF2EDC.Dungeon.Combat.InitiativePrompt` = "Roll initiative: {names}. Combat begins when everyone has rolled.", `InitiativeStealthName` = "{name} (roll Stealth)", `InitiativeStartNow` = "Start now".

- [x] **Step 1: Write failing tests** (stub `Combat`/`game` the way `dungeon-combat-stealth-start.test.mjs` and `dungeon-combat-stage-encounter.test.mjs` do for `startCombatForRoom`):
  - No waiters (ownerOnline false everywhere, or `isGmLess` true): `combat.calls` equals today's `[["rollInitiative", allIds, {skipDialog:true}], ["startCombat"]]`, no prompt posted, no `awaitingInitiative` flag.
  - Waiters: `startCombat` not called; only autoroll ids passed to `rollInitiative`; flag `awaitingInitiative` equals the waiter ids; `postPrompt` called once with the waiters; the call returns the combat.
  - A waiting Avoiding-Notice member is passed in `sneakerIds` and the combatant text uses `InitiativeStealthName`.
  - AI-only party with waiters absent still starts immediately.
- [x] **Step 2: Run** — expect FAIL.
- [x] **Step 3: Implement.** After `createCombat`: `const { waiting, autoroll } = partitionInitiativeRollers(combatants, { partyIds, isGmLess: isGmLessRunState(getRunState(scene.id)), ownerOnline })`. `waiting` empty → existing three lines unchanged. Otherwise: `await rollStealthInitiativeAndDetect(combat, autoroll, { partyIds, deferDetection: true })` (skip the call when `autoroll` is empty), `await combat.setFlag(MODULE_ID, "awaitingInitiative", waiting.map(c => c.id))`, `await postPrompt(combat, waiting, new Set(findSneakers(waiting, partyIds).map(c => c.id)))`, return `combat`. Escape names in the chat HTML.
- [x] **Step 4: Run** the file and the full suite — expect PASS.
- [x] **Step 5: Commit** `#1327: stage combat for player initiative`.

### Task 4: `finishPendingInitiative` and `forceStartPendingInitiative`

**Files:**
- Modify: `scripts/dungeon-combat.mjs`
- Test: `tests/dungeon-combat-player-initiative.test.mjs`

**Interfaces:**
- Produces:
  - `finishPendingInitiative(combat, deps = {}): Promise<boolean>` — resolves `true` if it started the combat. Guards, in order, synchronously before any `await`: no `awaitingInitiative` flag → `false`; `combat.started` → clear the flag, `false`; combat id already in a module-level `finishing` Set → `false`; else add the id, then `unsetFlag awaitingInitiative`, run `applyDetection` for every sneaker in `findSneakers(all party combatants)` using each one's current `initiative` as `result` (skipped when there are no sneakers), `await combat.startCombat()`, `unpauseIfGmLessRun(combat.scene?.id)`, and always remove the id from `finishing` in `finally`. Returns `true`.
  - `forceStartPendingInitiative(combat, deps = {}): Promise<boolean>` — for every id in `pendingInitiativeIds(flag, combat.combatants)`: Avoiding-Notice sneakers roll Stealth (`d.rollStealth`) and are set via `setMultipleInitiatives` with `statistic: "stealth"`; the rest go through one `combat.rollInitiative(ids, { skipDialog: true })`; then `finishPendingInitiative`.

- [x] **Step 1: Write failing tests:** `finishPendingInitiative` twice (and concurrently via `Promise.all`) calls `startCombat` once; returns `false` with no flag; clears the flag and returns `false` when `combat.started`; with a sneaker it stores a `detection` flag computed from the sneaker's `initiative`; without sneakers it stores none; `unpauseIfGmLessRun` path runs (assert via the existing `game.paused`/`togglePause` stub pattern). `forceStartPendingInitiative` rolls only ids still pending (an id with an initiative already is not rolled), uses Stealth for a pending sneaker, and then starts the combat once.
- [x] **Step 2: Run** — expect FAIL.
- [x] **Step 3: Implement** with `try/finally` around the guarded section.
- [x] **Step 4: Run** the file and the full suite — expect PASS.
- [x] **Step 5: Commit** `#1327: finish and force-start pending initiative`.

### Task 5: Hooks, Start now button, stale-flag cleanup

**Files:**
- Modify: `scripts/module.mjs` (near the other `updateCombatant`/`updateCombat`/`renderChatMessageHTML` hooks, ~L650-880)
- Modify: `scripts/dungeon-combat.mjs` (small exported hook helpers so `module.mjs` stays thin)
- Test: `tests/dungeon-combat-player-initiative.test.mjs`

**Interfaces:**
- Produces in `dungeon-combat.mjs`:
  - `maybeFinishPendingInitiative(combatant, changes): Promise<boolean>` — no-op unless `changes.initiative` is a number and `combatant.parent` has an `awaitingInitiative` flag; when `pendingInitiativeIds(flag, combat.combatants)` is empty → `finishPendingInitiative(combat)`. Wrapped so it never throws.
  - `clearStaleAwaitingInitiative(combat, changes)` — when `changes.round !== undefined` (the combat began) and the flag is still set, `unsetFlag` it.
  - `initiativePromptActionFor(message, { isGM }): { combatId, enabled } | null`, same shape idea as `reactionConfirmActionFor`/`retreatCardActionFor`.
- `module.mjs`: `Hooks.on("updateCombatant", …)` guarded by `game.users?.activeGM?.isSelf ?? game.user?.isGM`, calling `maybeFinishPendingInitiative`; in the existing `updateCombat` handler call `clearStaleAwaitingInitiative` **before** the early `return`; `renderChatMessageHTML` binds `button[data-pf2edc-start-now]` (disabled for non-GMs, disables itself after click, re-enables on error), whose click calls `forceStartPendingInitiative(game.combats.get(action.combatId))`. Follow the existing #439/#931 button pattern at module.mjs:650-690; if the pattern differs from the spec's "rendered for everyone, ignored by non-GMs", follow the existing one.

- [x] **Step 1: Write failing tests:** `maybeFinishPendingInitiative` does nothing when `changes.initiative` is undefined, when no flag is set, or while another waiter is pending; finishes (and starts the combat once) when the last pending waiter's initiative arrives; two concurrent calls start once; a waiter whose combatant was deleted does not block completion. `clearStaleAwaitingInitiative` clears the flag on a round change and ignores turn-only changes. `initiativePromptActionFor` returns `{ combatId, enabled: true }` for a GM, `enabled: false` for a player, `null` for a message without the flag.
- [x] **Step 2: Run** — expect FAIL.
- [x] **Step 3: Implement** the helpers and wire the three hooks; `catch` + `console.error("pf2e-dungeon-crawl | #1327: …")` in each.
- [x] **Step 4: Run** `npx vitest run` — expect PASS.
- [x] **Step 5: Commit** `#1327: auto-start hook and Start now button`.

### Task 6: Version bump, ship and verification

**Files:**
- Modify: `module.json`

- [x] **Step 1: Bump** `module.json` `version` by one patch from the value on current `origin/main`. Run the `update-architecture-docs` skill; expected: no change (no imports added/rewired). If `dungeon-combat.mjs` gained a new import, refresh `docs/architecture.md` in the same PR.
- [x] **Step 2: Run** `npx vitest run` — expect PASS.
- [x] **Step 3: PR** with an explicit `gh pr merge --squash --subject/--body` and no closing keyword. After merge: apply `verification`, remove `in progress` and `claimed`, keep #1327 open.
- [ ] **Step 4: Live check** (Foundry, a connected player): trigger a dungeon room combat and an automatic encounter — prompt posts, AI actors already show initiative, combat starts when the player rolls; **Start now** works with the player not rolling; Avoiding-Notice player is told to roll Stealth and the detection matrix is correct afterward; a GM-less run and a table with no connected player start immediately with no prompt; start a combat by hand from the tracker while waiting and confirm no second start. Close #1327 only after this passes.
