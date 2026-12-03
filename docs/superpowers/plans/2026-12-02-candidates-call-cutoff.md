# Cut Off a Slow Candidates Call Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cap the once-per-turn `/v1/combat-candidates` call at 20 s so a slow reasoning call costs the AI only its maneuver/ability picks for that turn, not the whole turn to the heuristic fallback; the turn continues to its normal `/v1/combat-decision` call.

**Architecture:** Export `CANDIDATES_TIMEOUT_MS = 20000` beside `AGENT_TIMEOUT_MS` in `scripts/dungeon-combat.mjs`; `fetchCombatCandidates` (`scripts/agent-service-client.mjs`) accepts and forwards `timeoutMs` to `postJson` (as `fetchCombatDecision` already does); `runAgentDecisionLoop` passes the constant. The existing `catch` already logs, keeps `picks = []`, persists `maneuverPicks`, re-arms the fallback timer and rebuilds `pending`.

**Tech Stack:** Vanilla JS (ESM), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-candidates-call-cutoff-design.md`

## Global Constraints

- **Existing facts (verified):** `fetchCombatCandidates({ baseUrl, apiKey, context, vocabulary, fetchImpl })` (`agent-service-client.mjs` line 47) calls `postJson(baseUrl, "/v1/combat-candidates", {...}, { apiKey, fetchImpl })`; `postJson(..., { apiKey, fetchImpl = fetch, timeoutMs = CLIENT_TIMEOUT_MS })` uses `AbortSignal.timeout(timeoutMs ?? CLIENT_TIMEOUT_MS)` with `CLIENT_TIMEOUT_MS = 35000`; `AGENT_TIMEOUT_MS = 45000` is exported at `dungeon-combat.mjs` line 1563; `runAgentDecisionLoop` takes an injectable `fetchCandidates = fetchCombatCandidates` (line ~1673) and calls it at ~1735 inside a `try` whose `catch` logs `agent-service: combat-candidates call failed:` (line ~1749), then `setAgentTurnState(... maneuverPicks: picks)` and `armTimeout`.
- **Value:** `CANDIDATES_TIMEOUT_MS = 20000`, a constant, **not** a world setting.
- **Timeout handling:** no new control flow -- the `TimeoutError` rides the existing catch; the log line for a timeout names the cutoff ("timed out after 20 s", derived from the constant) instead of raw error text alone (detect via `err.name === "TimeoutError"` or `AbortError`); no retry within the turn; a late response after the abort is discarded (the aborted fetch cannot resolve into turn state -- assert `picks` stays `[]`).
- **#1148 interaction:** #1148's plan text for the `timeout` status was patched in this PR to use `CANDIDATES_TIMEOUT_MS`; implementers of #1148 import/accept the constant. If #1148 already merged with a hard-coded 35, Task 2 fixes it in the same PR.
- **Unchanged:** unconfigured service URL, empty vocabulary, a turn that already has picks; no agent-service change (it runs to its own 30 s cap); no GM visibility added (#1148/#1233/#1234); fallback budget (#1205) out of scope.
- **Architecture impact:** none (no imports change). **Deployment impact:** none (module code only; no `tools/agent-service/` change, no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.55 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A rejecting `TimeoutError` still reaches the decision call with `maneuverPicks: []` persisted and the candidates call is **not** repeated later that turn (Task 1 test).
- Without a `timeoutMs` argument the client default (35 s) still applies to other callers (Task 1 test).
- A non-timeout failure (HTTP 500, network) keeps its existing log text (Task 1 test).

---

### Task 1: Client forwarding and the loop cutoff

**Files:**
- Modify: `scripts/agent-service-client.mjs` (`fetchCombatCandidates` gains `timeoutMs`), `scripts/dungeon-combat.mjs` (`CANDIDATES_TIMEOUT_MS`, pass it, timeout log wording)
- Test: `tests/agent-service-client.test.mjs` (extend), the loop's existing test file (`ls tests | grep -i agent-decision`; extend)

**Interfaces:**
- `fetchCombatCandidates({ ..., timeoutMs })`; `export const CANDIDATES_TIMEOUT_MS`.

- [x] **Step 1: Write failing tests**: client forwards `timeoutMs` to the abort signal (stub `fetchImpl` and spy on `AbortSignal.timeout`) and uses 35000 without it; the loop passes `timeoutMs: CANDIDATES_TIMEOUT_MS` to the injected `fetchCandidates`; a rejecting `TimeoutError` logs "timed out after 20 s", persists `maneuverPicks: []`, reaches the decision call, and the candidates call runs once per turn; other errors keep the old log text.
- [x] **Step 2: Run** the two test files. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/agent-service-client.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1204: cap the candidates call at 20 s"
```

---

### Task 2: Version and #1148 text check

**Files:**
- Modify: `module.json`; `scripts/ai-decision-details.mjs` or wherever #1148's `classifyCandidateStage` lives, **only if** it merged with a hard-coded 35

- [ ] **Step 1:** `grep -rn "35 s" scripts tests`; replace any candidates-timeout text with `CANDIDATES_TIMEOUT_MS / 1000` and update its test.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add module.json scripts tests
git commit -m "#1204: version and candidates timeout text"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). With a delayed upstream, an AI turn proceeds to a model decision about 20 s in instead of falling back to the heuristic, and the console shows the timeout line.

## Self-review

- Spec coverage: constant, client forwarding, loop passes it, timeout log wording, late-response discard, #1148 patch (Tasks 1-2 and the patched #1148 plan).
- Deviations (planning-time): none beyond the Task 2 conditional fix for a #1148 that merged first.
- Names consistent: `CANDIDATES_TIMEOUT_MS`, `fetchCombatCandidates`, `timeoutMs`.
