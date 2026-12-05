# Candidate-Stage Failure Whisper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a configurable run of consecutive candidate-stage fallbacks in one combat, whisper the GM once per outage that the AI reasoning service looks unavailable.

**Architecture:** A pure `nextFailureRun` helper in `scripts/agent-candidates.mjs` beside `classifyCandidateStage`; a `candidateFailureRun` combat flag `{ run, notified }` written only by the active GM; one best-effort call site right after the existing candidate-stage classification in `runAgentDecisionLoop` (`scripts/dungeon-combat.mjs` ~line 2107); a world setting for the threshold.

**Tech Stack:** Node ESM, vitest, Foundry v14.

**Spec:** `docs/superpowers/specs/2026-12-04-candidate-failure-whisper-design.md`

## Global Constraints

- `nextFailureRun({ run, notified }, stage, threshold)` returns `{ state, whisper }`. `stage.fallback === true` -> `run + 1`. Status `ok` or `ok-empty` -> `run: 0, notified: false`. `whisper` true only when the new `run >= threshold`, `notified` was false, and `threshold > 0`; the returned state then has `notified: true`. A null/absent stage, or one with neither signal, returns the state unchanged with `whisper: false`.
- Run is per combat across all AI combatants; flag name `candidateFailureRun` (module scope flag on the combat), shape `{ run: number, notified: boolean }`.
- Only the active GM (`game.users?.activeGM?.isSelf`) writes the flag and whispers. Players never see the whisper (GM recipients only, `ChatMessage.getWhisperRecipients("GM")`).
- The whole call site is wrapped so no failure (flag write, whisper, setting read) can change or throw into the turn; log with `console.error("agent-service: ...")`.
- World setting `candidateFailureWhisperThreshold`: integer, default 3, 0 disables, `config: true`, read at each stage so changes apply mid-combat. Non-integer/negative stored values are treated as the default 3... except 0 (off).
- Whisper text (localized, with HTML-escaped substitutions): "The AI reasoning service looks unavailable ({count} turns in a row failed, last: {status}: {reason}). Creatures are acting on deterministic candidates." `{status}`/`{reason}` come from the stage record that tripped the threshold; a null reason renders as an empty string without a dangling colon.
- No recovery whisper, no per-combatant runs, no retry (non-goals).
- Existing #1148, #1009, #952 tests still pass. Patch bump `module.json` above the highest on `origin/main` at merge time. Architecture impact: none (no new file or import edge; `dungeon-combat.mjs` already imports from `agent-candidates.mjs`). Deployment impact: none (`scripts/`, `lang/` only).

## Review Focus

- An outage that recovers (ok) and recurs whispers again; one that stays down whispers exactly once (Task 1 test).
- Threshold 0 never whispers and never writes the flag needlessly (Tasks 1, 2 tests).
- Two failures on different combatants count toward the same run (Task 2 test).
- A non-GM / non-active-GM client neither writes nor whispers (Task 2 test).
- A throwing `setFlag` or `ChatMessage.create` leaves the turn's behavior and stage persistence unchanged (Task 2 test).

---

### Task 1: Pure run counter

**Files:**
- Modify: `scripts/agent-candidates.mjs` (add after `classifyCandidateStage`)
- Test: `tests/agent-candidates-stage-info.test.mjs`

**Interfaces:**
- Produces: `export function nextFailureRun(prev, stage, threshold): { state: { run: number, notified: boolean }, whisper: boolean }`. `prev` may be undefined/malformed (treated as `{ run: 0, notified: false }`); never mutates `prev`; never throws.

- [ ] **Step 1: Write failing tests**: failures 1..threshold-1 -> no whisper; the failure that reaches threshold (3) -> `whisper: true`, `state.notified: true`; a 4th and 5th failure -> `whisper: false`, `run` keeps counting; `ok` and `ok-empty` after notification -> `{ run: 0, notified: false }` and a later 3-run whispers again; threshold 0 -> never whispers (run may still count); threshold 1 whispers on the first failure; `null`/`{}` stage leaves state unchanged; malformed `prev` (undefined, string, NaN run) behaves as fresh; input object unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/agent-candidates-stage-info.test.mjs` — Expected: FAIL (not exported).
- [ ] **Step 3: Implement** `nextFailureRun` using `isFallbackStatus`-consistent logic: fallback is `stage.fallback === true`; reset is `stage.status` in `ok`, `ok-empty`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/agent-candidates.mjs tests/agent-candidates-stage-info.test.mjs && git commit -m "#1234: nextFailureRun helper for candidate-stage outages"`

### Task 2: Call site, flag, and whisper

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (import `nextFailureRun`; export `noteCandidateFailureRun(combat, stage, deps?)`; call it right after `noteCandidateStageInfo(combat, pending.combatantId, candidateStage)` inside the existing try, in its own nested try/catch so a failure cannot null `candidateStage`)
- Modify: `lang/en.json`
- Test: `tests/dungeon-combat-candidate-stage.test.mjs`

**Interfaces:**
- Consumes: `nextFailureRun` (Task 1); the setting from Task 3 read via `game.settings.get("pf2e-dungeon-crawl", "candidateFailureWhisperThreshold")`.
- Produces: `export async function noteCandidateFailureRun(combat, stage, deps = {}): Promise<void>` — returns immediately unless the active GM; reads the flag `candidateFailureRun`, applies `nextFailureRun`, writes the flag only when the state changed (JSON compare), and when `whisper` is true creates one GM-recipient `ChatMessage` with the localized text. Never throws (catches and logs). `deps` (`getThreshold`, `isActiveGm`, `createMessage`) are optional test seams defaulting to the globals.
- Lang key: `PF2EDC.Dungeon.Combat.CandidateFailureWhisper` with `{count}`, `{status}`, `{reason}`.

- [ ] **Step 1: Write failing tests** using the file's existing `makeCombat` fixture: three consecutive failing candidate stages (use `AgentServiceError`-style `kind: "timeout"` errors through `runAgentDecisionLoop`, or call `noteCandidateFailureRun` directly with stage records) produce exactly one `ChatMessage.create` with `whisper` equal to the GM ids and content containing "3 turns in a row" and the last status; the fourth failure adds none; an `ok` stage clears and a new run of 3 whispers again; failures from two different combatant ids share one run; threshold 0 -> no message; threshold changed to 2 mid-combat takes effect on the next stage; not-active-GM -> no flag write and no message; `setFlag` rejecting and `ChatMessage.create` rejecting both leave `runAgentDecisionLoop` completing with the stage still persisted (`takeCandidateStageInfo` still returns it); a reason containing `<b>` is escaped in the content; flag survives (a fresh call reading the stored `{ run: 2, notified: false }` whispers on the next failure).
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-candidate-stage.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** `noteCandidateFailureRun` and the guarded call; add the lang key.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat-candidate-stage.test.mjs tests/agent-candidates-stage-info.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/dungeon-combat.mjs lang/en.json tests/dungeon-combat-candidate-stage.test.mjs && git commit -m "#1234: whisper the GM after repeated candidate-stage failures"`

### Task 3: World setting

**Files:**
- Modify: `scripts/module.mjs` (register beside `suffocationConfirm`, ~line 237), `lang/en.json`
- Test: `tests/module-candidate-failure-setting.test.mjs` (new; follow the style of `tests/module-force-presets-setting.test.mjs`)

**Interfaces:**
- Produces: setting `pf2e-dungeon-crawl.candidateFailureWhisperThreshold` `{ scope: "world", config: true, type: Number, default: 3, range: { min: 0, max: 20, step: 1 } }`, name/hint keys `PF2EDC.Settings.CandidateFailureWhisperThreshold.Name` / `.Hint` (hint says 0 turns the whisper off).

- [ ] **Step 1: Write failing test**: after the init hook runs against a fake `game.settings.register`, the setting is registered with default 3, world scope, `config: true`, range min 0.
- [ ] **Step 2: Run** `npx vitest run tests/module-candidate-failure-setting.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the registration and lang keys.
- [ ] **Step 4: Run** that file, then full `npx vitest run` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/module.mjs lang/en.json tests/module-candidate-failure-setting.test.mjs && git commit -m "#1234: candidate failure whisper threshold setting"`

### Planner decisions (spec was silent)

- Setting is a bounded Number (0-20) so a bad value cannot be entered from the UI; invalid stored values fall back to 3.
- The flag is written only when the state changes, to avoid a write per healthy turn.
- A stage with no classification (`fallback` undefined) is treated as "no candidate-stage call" and neither counts nor resets.
- Tasks 2 and 3 both add `lang/en.json` keys; if run in parallel they will conflict textually, so run in order.
- The worker sends the ticket to `verification` after merge; the whisper needs a live outage (stop the agent service) to confirm.
