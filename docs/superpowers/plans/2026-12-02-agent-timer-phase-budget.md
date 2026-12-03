# AI Turn Fallback Timer: Budget Per Phase Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each phase of an AI turn (setup, candidates call, decision call) its own full `AGENT_TIMEOUT_MS` by re-arming the fallback timer at every phase start, supersede earlier timers with a per-turn generation, and report the pending phase as `timeoutPhase` on the fallback record, the GM warning and the whispered chat.

**Architecture:** In `scripts/dungeon-combat.mjs`: an in-memory per-turn phase map (`noteAgentPhase`, `takeAgentPhase`) and generation map (`nextAgentTimerGeneration`) keyed by `agentTurnKey` and bounded like `agentFallbackReasons`; `armAgentTimeout` captures its generation at arm time and bails out unless it is still the latest (in addition to the existing combatant/round/turn/counter checks); `runAgentDecisionLoop` notes phases and re-arms before the candidates call and before a decision call that has no candidates stage; `decisionInfo.meta` gains `timeoutPhase`.

**Tech Stack:** Vanilla JS (ESM), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-agent-timer-phase-budget-design.md`

## Global Constraints

- **Existing facts (verified):** `AGENT_TIMEOUT_MS = 45000` (line ~1563); `agentFallbackReasons` Map, `AGENT_FALLBACK_REASONS_MAX = 200`, `agentTurnKey(combat, combatantId)` = `combatId:combatantId:round:turn`, `noteAgentFallbackReason`, `clearAgentFallbackReason`, `takeAgentFallbackReason` (returns `"timeout"` when none noted); `armAgentTimeout(combat, combatant, { playHeuristic })` (line ~1622) sleeps `AGENT_TIMEOUT_MS`, then bails if the combat is gone, the combatant is no longer current, round/turn moved, or the stored turn-state `counter` changed, otherwise warns (`PF2EDC.Dungeon.Combat.AgentTimeoutWarning`), whispers (`AgentTimeoutChat`) and plays the heuristic with `decisionInfo = { source: "fallback", fallbackReason, meta: { provider: "heuristic", timeoutMs? } }`; it is invoked **un-awaited** at turn start (call sites ~9850, ~16898, ~18129) and via the injected `armTimeout` in `runAgentDecisionLoop` (~1759, after the picks write) and `applyAgentDecision`; a re-arm **without** a turn-state write does not supersede the earlier timer today (only `setAgentTurnState` bumps the counter), hence the generation.
- **Phases:** `"setup" | "candidates" | "decision"`. `noteAgentPhase(combat, combatantId, phase)` / `takeAgentPhase(combat, combatant.id) -> phase | null` (consumed when the timer fires; bounded Map, `AGENT_PHASE_MAX = 200`, same eviction discipline as the reasons map). Notes: `setup` at turn start (where the timer is first armed) **and** at `runAgentDecisionLoop` start; `candidates` just before the candidates call; `decision` just before each decision call and in `applyAgentDecision`'s re-arm after an applied action.
- **Re-arm points:** turn start (`setup`, as today); after `getPendingAgentTurn` returns and before the candidates call (`candidates`, **new**); after the picks write (`decision`, as today); before the decision call when no candidates stage runs (**new**: arm once when the candidates branch is skipped); after each applied action (as today). Each arm calls `nextAgentTimerGeneration(combat, combatantId)` (increments and returns a per-turn integer in a bounded Map) and the timer captures it; on fire, `isLatestAgentTimer(combat, combatantId, gen)` must be true **plus** all existing checks. A superseded timer exits silently. **Do not double-arm at the same boundary** (the picks-write re-arm already follows the candidates call).
- **Reporting:** `fallbackReason` stays `"timeout"` when none noted; `decisionInfo.meta` gains `timeoutPhase` (the pending phase, omitted when null) next to `timeoutMs`; the warning and chat name the phase via new keys `PF2EDC.Dungeon.Combat.AgentTimeoutWarningPhase` / `AgentTimeoutChatPhase` with a localized `{phase}` label (`PF2EDC.Dungeon.Combat.AgentPhase.setup|candidates|decision` = "setup", "the candidates call", "the decision call"); **no phase (null) -> the existing messages unchanged**. GM details renderer: show `timeoutPhase` minimally by appending it to the existing fallback line in `scripts/ai-decision-details.mjs` if one exists (`grep -n timeoutMs scripts/ai-decision-details.mjs`), else skip and note it in the PR.
- **Timers in tests:** Vitest fake timers; `armAgentTimeout`'s `setTimeout(AGENT_TIMEOUT_MS)` is the seam.
- **Unchanged:** `AGENT_TIMEOUT_MS`, #1204's 20 s candidates cap, the 35 s decision client cap, retry/resume behavior (none). The worst-case stall on a hung turn is 45 s per phase (owner-accepted).
- **Interactions:** #1204 (candidates cap) and #1148 (candidate-stage record) edit the same loop region -- whichever lands later rebases; keep this plan's edits minimal there (one `noteAgentPhase` + one `armTimeout` call before the candidates call).
- **Architecture impact:** none (no imports change). **Deployment impact:** none (module code and `lang/` only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.57 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- Re-arming at the candidates boundary cancels the turn-start timer: only the latest generation fires, with **no** turn-state write between them (Task 1 test).
- A hang in setup fires 45 s after setup began and says "setup"; a hang in the candidates call fires 45 s after **it** began (not after turn start) and says "the candidates call"; a hang in the decision call likewise (Task 2 tests).
- A turn with no candidates stage goes setup -> decision with a re-arm at the boundary and never reports "candidates" (Task 2 test).
- A turn resumed after a reload (no phase noted) falls back with today's wording and no `timeoutPhase` (Task 2 test).
- A stale generation or phase from an earlier turn of the same combatant never leaks into a later turn (keyed by round/turn) and the maps stay bounded (Task 1 test).

---

### Task 1: Generation and phase bookkeeping

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`noteAgentPhase`, `takeAgentPhase`, `nextAgentTimerGeneration`, `isLatestAgentTimer`, `armAgentTimeout` generation check)
- Test: `tests/agent-timeout-phase.test.mjs` (new; model on the existing `armAgentTimeout` tests -- `grep -ln armAgentTimeout tests/*.mjs`)

**Interfaces:**
- Produces `noteAgentPhase(combat, combatantId, phase)`, `takeAgentPhase(combat, combatantId) -> string|null`, `nextAgentTimerGeneration(combat, combatantId) -> number`, `isLatestAgentTimer(combat, combatantId, gen) -> boolean`.

- [x] **Step 1: Write failing tests**: re-arm supersedes the earlier timer (fake timers, no counter bump); existing counter/round/turn/combatant checks still bail; only one heuristic play; maps bounded at their max; keys isolate turns; `takeAgentPhase` consumes; invalid phase names ignored.
- [x] **Step 2: Run** `npx vitest run tests/agent-timeout-phase.test.mjs` plus the existing `armAgentTimeout` test file. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same files. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1205: per-turn timer generation and phase tracking"
```

---

### Task 2: Phase notes, re-arms and reporting

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`runAgentDecisionLoop`, `applyAgentDecision` re-arm, `armAgentTimeout` messages and `decisionInfo.meta.timeoutPhase`, the three turn-start arm sites note `setup`), `scripts/ai-decision-details.mjs` (optional phase display), `lang/en.json`
- Test: `tests/agent-timeout-phase.test.mjs` (extend), the loop test file used by #1204

**Interfaces:**
- Consumes: Task 1. Produces `timeoutPhase` on the fallback record and the phase-aware messages.

- [x] **Step 1: Write failing tests (fake timers, injected `fetchCandidates`/`fetchDecision`/`armTimeout`)**: hang in each phase fires 45 s after that phase began with the right `timeoutPhase`; a no-candidates turn skips the candidates phase and re-arms at the decision boundary; null phase keeps today's text and omits `timeoutPhase`; `fallbackReason` stays `"timeout"`; warning/chat include the localized phase label; existing tests unchanged.
- [x] **Step 2: Run** the test files. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/agent-timeout*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1205: re-arm the fallback timer per phase and report the pending phase"
```

---

### Task 3: Version

**Files:**
- Modify: `module.json`

- [x] **Step 1:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 2: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 3: Commit**
```bash
git add module.json
git commit -m "#1205: version bump"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Stall each phase in turn (or use a delayed upstream) and confirm the fallback fires 45 s after that phase begins, with the phase named in the GM warning and the AI details.

## Self-review

- Spec coverage: phase tracking and note points (Tasks 1-2); re-arm points and per-turn generation superseding (Tasks 1-2); `timeoutPhase` alongside `fallbackReason: "timeout"`, localized GM warning/chat (Task 2); missing-phase and bounded maps (Tasks 1-2); regression (existing tests).
- Deviations (planning-time): the generation check is additive to the existing counter checks; the phase is consumed when the timer fires; the details-renderer display is conditional on an existing fallback line.
- Names consistent: `noteAgentPhase`, `takeAgentPhase`, `nextAgentTimerGeneration`, `isLatestAgentTimer`, `timeoutPhase`, `AGENT_PHASE_MAX`, keys `PF2EDC.Dungeon.Combat.AgentTimeout*Phase`, `PF2EDC.Dungeon.Combat.AgentPhase.*`.
