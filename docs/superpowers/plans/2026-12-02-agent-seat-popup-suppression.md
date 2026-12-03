# GM-less Mode: Suppress Popups on the Agent Seat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In a GM-less run, keep the automated Agent user's screen clean: suppress **every toast** on that seat with one `ui.notifications` wrapper, and route the dialogs that can open there through a `seatDialog` wrapper that auto-resolves (or skips) them, so a run never waits on the seat. A human GM or a player is never silenced.

**Architecture:** New pure-plus-thin `scripts/agent-seat.mjs` (`isAgentSeat`, `installToastGate`, `seatDialog`); a world setting `agentUserId` registered in `scripts/module.mjs` (the module has no `settings.mjs`; settings are registered in `module.mjs`, see `game.settings.register` ~line 173); the toast gate installed at `ready` on every client; `seatDialog` adopted at the reachable dialog sites (`encounter-forces-dialog.mjs`, `choice-prompts.mjs`, `room-description.mjs`, `trait-picker.mjs`).

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 `DialogV2` / `ui.notifications`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-agent-seat-popup-suppression-design.md`

## Global Constraints

- **Existing facts (verified):** `isGmLessRunState(run)` (`npc-reactions.mjs` line 859) is `!!run?.hostUserId && !run.completed`; runs are read with `getRunState(sceneId)` (`module.mjs` imports it; runs live in the `dungeonRuns` world setting); `DialogV2` sites: `choice-prompts.mjs` (`promptChooseAbility` line 14, `promptChooseOption` 45, `promptChooseMany` 83, `promptKeepOne` 140; each `DialogV2.wait`), `encounter-forces-dialog.mjs` (`chooseEncounterForces`), `trait-picker.mjs` (line ~54, `DialogV2.wait`, used by the forces dialog and `ui/dungeon-app.mjs`), `room-description.mjs` (`showRoomDescriptionPopup` line 159 renders `new DialogV2(config).render({ force: true })`, information only), plus click-driven `ui/puzzle-stage-dialog.mjs`, `ui/trap-disable-dialog.mjs`, `ui/skill-challenge-dialog.mjs` and the abandon confirm in `ui/dungeon-app.mjs` (**left alone**); **card prompts are addressed to a specific user**: `player-choice.mjs` `registerChoiceSocket` only acts on `choice-request` messages whose `msg.userId === game.user.id`, so the four `choice-prompts` dialogs reach the Agent seat only when the card's owner **is** the seat user (the GM-side asker also shows `PF2EDC.Choice.Waiting` toast, covered by the toast gate); the 54 `ui.notifications` calls are informational.
- **Seat test (`isAgentSeat({ user, agentUserId, gmLessRunActive }) -> boolean`, pure):** true only when `gmLessRunActive` and `user` is the designated Agent user: `agentUserId` non-empty -> `user.id === agentUserId`; empty -> `user.name` equals "Agent" case-insensitively (trimmed). A human GM, a player, no user, no active run, an unknown id -> false. **Evaluated at each call, never cached** (a GM-less run can start after load). `gmLessRunActive` helper `isGmLessRunActive()` (Foundry side): any run in the `dungeonRuns` setting (**find the accessor** used for "active hosted run" -- e.g. iterate the setting's runs with `isGmLessRunState`) -- unreadable state -> false.
- **Setting:** `agentUserId` (world, `config: true`, String, default `""`), a select of the world's users with an empty choice labelled "The user named Agent" (`choices` built from `game.users` at registration; strings in `lang/en.json` under `PF2EDC.Settings.AgentUserId.*`).
- **Toast gate (`installToastGate(notifications = ui.notifications, deps)`):** wraps `info`, `warn`, `error` once (idempotent; guard flag) on every client at `ready`; the wrapper calls the original unless `isAgentSeat(...)` is true, in which case it logs `[pf2e-dungeon-crawl] suppressed toast (<level>): <text>` to the console and returns `undefined` (callers ignore the return; if `ui.notifications.info` is documented to return a Notification object, return a harmless stub `{ id: null, remove() {}, update() {} }` -- decide by checking what existing call sites do with the return value: `grep -n "= ui.notifications" scripts`). **A failure inside the gate falls through to the original** (never throws, never swallows a toast for a human); formatted/localized text args pass through unchanged.
- **Dialog gate (`seatDialog(configOrFn, { autoResult, render })`):** off the seat it behaves **exactly as today** (invokes the supplied render function: `DialogV2.wait(config)` / `new DialogV2(config).render(...)`); on the seat it does not render, logs `[pf2e-dungeon-crawl] auto-resolved dialog "<title>"` and returns `autoResult`. Adoption: `chooseEncounterForces` -> `autoResult` = **the dialog's own default** (a result built from `defaultForce(0)` with the default difficulty `"moderate"`, no scene options -- build it with the same normalizers used on submit so the shape is identical); `choice-prompts` four dialogs -> **first option** (choose-many: first `count`; choose-ability: first ability), logged; `trait-picker` -> its current default selection; `room-description` popup -> **not shown** (information only). **Task 1 audit:** record in the PR which `choice-prompts` flows can reach the seat (per the facts above: only when the card owner is the seat user) and whether any first-option default is harmful (e.g. a destructive "keep one"/discard choice); a harmful flow instead returns `null` (the existing "no choice / declined" contract the GM-side asker already handles via its timeout/`null` path) and is noted for the owner -- **do not invent new routing to players**.
- **Never silenced by mistake:** unreadable run state, unresolved Agent user, missing `game.user` -> not the seat.
- **Out of scope:** chat-card whispers to the GM, suppression for a human GM or player clients, an AI-log audit trail (console only), changing which flows prompt a player, the click-driven puzzle/trap/skill-challenge dialogs and the abandon confirm.
- **Architecture impact:** new `scripts/agent-seat.mjs` imported by `module.mjs`, `choice-prompts.mjs`, `encounter-forces-dialog.mjs`, `trait-picker.mjs`, `room-description.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 3). Keep `agent-seat.mjs` free of imports from those files (no cycles); it may import `isGmLessRunState` from `npc-reactions.mjs` only if that file has no import back into the dialog files -- otherwise inline the one-line test.
- **Deployment impact:** none beyond Foundry's normal module reload (module code and `lang/` only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.64 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A human GM on the same world during a GM-less run still sees every toast and dialog (Task 1 + 2 tests); a player is never silenced either.
- With the setting empty and no user named "Agent", nobody is the seat; with a user named "agent" (lowercase) that user is, and an explicit `agentUserId` wins over the name (Task 1 test).
- The seat test flips as a run starts and completes without a reload (no caching) (Task 1 test).
- A relay-driven "Generate Encounter" on the seat proceeds with default forces instead of hanging on the dialog (Task 2 test).
- An exception inside the toast gate or `seatDialog` falls back to showing the toast/dialog (Task 1 test).

---

### Task 1: Seat test, toast gate, `seatDialog`, setting

**Files:**
- Create: `scripts/agent-seat.mjs`
- Modify: `scripts/module.mjs` (setting registration, `installToastGate` at `ready`), `lang/en.json`
- Test: `tests/agent-seat.test.mjs` (new)

**Interfaces:**
- Produces `isAgentSeat`, `isGmLessRunActive()`, `installToastGate`, `seatDialog`.

- [x] **Step 1: Write failing tests**: seat truth table (matching id, default name any case, human GM, player, no run, run starts later, empty/unknown id, no user); toast wrapper passes through off the seat, suppresses and logs on the seat for info/warn/error, idempotent install, gate failure falls through; `seatDialog` renders off the seat and returns `autoResult` on the seat with a log, and falls back to rendering on an internal error.
- [x] **Step 2: Run** `npx vitest run tests/agent-seat.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1269: agent seat test, toast gate and seat dialog wrapper"
```

---

### Task 2: Adopt `seatDialog` at the reachable dialog sites

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs`, `scripts/choice-prompts.mjs`, `scripts/trait-picker.mjs`, `scripts/room-description.mjs`
- Test: `tests/agent-seat-dialogs.test.mjs` (new), existing tests of those files stay green

**Interfaces:**
- Consumes: Task 1's `seatDialog`. Produces seat-aware dialog entry points with unchanged off-seat behavior.

- [x] **Step 1: Write failing tests (stub `game`, `foundry.applications.api.DialogV2`)**: on the seat `chooseEncounterForces` returns the default result shape without rendering; each of the four choice prompts returns its first option (choose-many first `count`); `trait-picker` returns its default; the room-description popup is not rendered on the seat and is rendered elsewhere; off the seat every site renders exactly as before (assert the `DialogV2` stub receives the same config); record the audit result (which flows are reachable) as a comment in `choice-prompts.mjs`.
- [x] **Step 2: Run** `npx vitest run tests/agent-seat-dialogs.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/agent-seat*.test.mjs tests/encounter-forces-dialog.test.mjs tests/choice-prompts*.test.mjs tests/room-description*.test.mjs tests/player-choice*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1269: auto-resolve reachable dialogs on the agent seat"
```

---

### Task 3: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [x] **Step 1:** Run the `update-architecture-docs` skill (new file and edges).
- [x] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 4: Commit**
```bash
git add docs module.json
git commit -m "#1269: docs and version for agent seat suppression"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). On the Agent session during a GM-less run no toast or popup appears and the run proceeds (including a relay-driven Generate Encounter); a human GM joined to the same world still sees toasts and dialogs; the console shows the suppressed lines.

## Self-review

- Spec coverage: designated-user seat test with the "Agent" default and per-call evaluation (Task 1); `agentUserId` setting (Task 1); one toast wrapper on every client (Task 1); `seatDialog` at the reachable sites with the defined auto-results and the audit (Tasks 1-2); untouched click-driven dialogs (Global Constraints); error handling (Task 1); architecture docs (Task 3).
- Deviations (planning-time): the setting is registered in `module.mjs` (there is no `settings.mjs`); the card prompts reach the seat only when the seat user owns the card (socket requests are addressed by `userId`), so the choice-prompts adoption is defensive; a harmful first-option default returns `null` instead of inventing player routing; `trait-picker` is adopted because the forces dialog and tracker open it.
- Names consistent: `isAgentSeat`, `isGmLessRunActive`, `installToastGate`, `seatDialog`, `autoResult`, setting `agentUserId`, keys `PF2EDC.Settings.AgentUserId.*`.
