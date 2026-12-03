# Candidate-Stage Failure, Timeout and Deterministic Fallback Details Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the `/v1/combat-candidates` stage fails, times out or returns something unusable and the turn falls back to the deterministic candidate set, record **why** (status category, short bounded reason, latency to the failure) in the GM-only "Candidate stage" details, show a small `fallback` badge, record a 200 with zero picks as `ok-empty` (not a fallback), and link the candidate-stage and decision-stage fallbacks when both happen in one turn.

**Architecture:** A typed `AgentServiceError` in `scripts/agent-service-client.mjs` (message text unchanged); a pure `classifyCandidateStage({ error, response })` in `scripts/agent-candidates.mjs` beside #1009's `buildCandidateStageInfo`; the capture in the `fetchCandidates` block of the agent turn loop (`dungeon-combat.mjs` ~line 1733) measures `clientMs` on failure too and keeps the stage info in a turn-keyed side store so the heuristic fallback path (`armAgentTimeout`) can attach it; `scripts/ui/ai-decision-details.mjs` (`candidateStageLines`, `buildDecisionDetails`, `renderDecisionDetailsHtml`) renders the new lines, the badge and the joined linked line -- every surface already routes through it.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-candidate-stage-failure-details-design.md`

## Global Constraints

- **Existing facts (verified in the current repo -- #1009 and #952 have merged):** `postJson(baseUrl, path, body, { apiKey, fetchImpl, timeoutMs })` in `agent-service-client.mjs` (lines 14-32) throws `new Error("agent-service-client: <path> failed (<status>): <payload.error | unknown error>")` on a non-OK response and lets `fetch` rejections (`TypeError`), `AbortSignal.timeout` rejections (`TimeoutError` DOMException) and `res.json()` `SyntaxError`s propagate; **existing message strings must not change** (tests and log lines match them); `buildCandidateStageInfo({ meta, clientMs, vocabulary, picks })` is in `agent-candidates.mjs` (~line 1178) and returns `{ meta?, vocabulary, picks }`; the call site (`dungeon-combat.mjs` ~lines 1731-1749) builds it only on **success** and on a throw only `console.error("agent-service: combat-candidates call failed:", err.message)`, then persists `maneuverPicks: picks` (`[]`) so the stage is never retried this turn and re-arms the fallback timer; the loop-local `candidateStage` is handed to the turn's first `applyDecision` as `{ source: "model", meta: {...}, candidateStage }`; `decisionDetailFields(decisionInfo)` (~line 17100) copies `decisionInfo.candidateStage` to the record **when it is a non-empty object**; the decision-stage fallback reason is `noteAgentFallbackReason(combat, combatantId, reason)` / `takeAgentFallbackReason` (`"error"`, `"apply-error"`, `"unconfigured"`, default `"timeout"`, keyed `agentTurnKey`) consumed in `armAgentTimeout` (~line 1642) which builds `decisionInfo = { source: "fallback", fallbackReason, meta }` and records every heuristic action with it; rendering is `candidateStageLines(stage)`, `buildDecisionDetails(record, { isGM })` (returns `{ alternatives, moreCount, lines, stage }` or null; strictly null for non-GM) and `renderDecisionDetailsHtml(details, { gmVisibility })` in `scripts/ui/ai-decision-details.mjs`, consumed by `agent-action-display.mjs`, `ai-action-digest.mjs`, `ai-history-export.mjs`, `ai-history-pages.mjs` and `ui/ai-action-log-view.mjs` (`visibleRecords` copies the stage field for GMs only).
- **`AgentServiceError extends Error` (spec):** `{ kind: "http" | "timeout" | "network" | "malformed", status?, serviceMessage? }`; export it by name from `agent-service-client.mjs` (additive export -- no existing import breaks). `postJson` throws `http` (same message text; `status`, `serviceMessage = payload?.error`) for a non-OK response, `timeout` when the abort signal fires (`error.name === "TimeoutError"`; keep the original as `cause`), `network` for any other `fetch` rejection, `malformed` when `res.json()` throws. Wrap **only** in `postJson` so every endpoint benefits; callers reading `err.message` are unaffected (**discover** with a test that each wrapped error keeps a message containing the original text for network/timeout: use `err.message = "agent-service-client: <path> <kind>: <original message>"` only for the new kinds, never for `http`).
- **`classifyCandidateStage({ error, response }) -> { status, message?, httpStatus? }` (spec table, pure):** thrown `timeout` -> `timeout` "no response after N s" where N = `CANDIDATES_TIMEOUT_MS / 1000` (#1204 caps the candidates call at 20 s; import the constant from `dungeon-combat.mjs`, or accept it as a parameter to keep the helper pure; never hard-code 35); thrown `network` -> `network` with the error text; thrown `http` -> `http` with `serviceMessage` or "unknown error" and `httpStatus`; thrown `malformed` -> `malformed` "response was not JSON"; any other thrown value -> `network` with its string form (an unexpected thrown value defaults to `network`, never throws); 200 with `picks` not an array -> `malformed` "response had no picks array"; 200 with `picks.length === 0` -> `ok-empty`; length > 0 -> `ok`. Messages are plain text collapsed to one line and capped at **160 characters**. `fallback` is true exactly for `timeout`/`network`/`http`/`malformed`.
- **Capture:** wrap the call so `clientMs` is measured with the same monotonic clock (`performance.now()`) **whether it succeeds or fails**; after the call build `candidateStage` via an extended `buildCandidateStageInfo({ meta, clientMs, vocabulary, picks, classification })` that adds `status`, `reason` (message or null), `httpStatus` (or null), `fallback`, `deterministicUsed: fallback`; on failure `meta = { clientMs }` only (`response?.meta` merged when present), `vocabulary` is still summarized, `picks` is `{ returned: 0, accepted: 0, dropped: [], droppedMore: 0 }` (**read** `classifyPicks` for the exact zero shape). **Turn behavior is unchanged**: the stage still persists `[]`, is not retried this turn, re-arms the fallback timer (regression test with the real call-site loop via the existing injected `fetchCandidates`). An older record with no `status` is treated as `ok` and renders nothing new.
- **Linking with the decision stage:** the loop-local `candidateStage` is lost when the decision call fails (the loop `return`s before `applyDecision`), so keep a turn-keyed side store beside `agentFallbackReasons` -- `noteCandidateStageInfo(combat, combatantId, info)` / `takeCandidateStageInfo(combat, combatantId)` (same `agentTurnKey`, same bounded `Map` pattern, consumed once) -- written at capture time **only when `fallback` is true or the info will otherwise be dropped (always write; take clears)**; `armAgentTimeout` takes it and puts it in `decisionInfo.candidateStage` so the **first** heuristic fallback record carries it (`decisionDetailFields` already forwards it; later records of the turn must not repeat it -- build `decisionInfo` per action: the first call includes it, the rest omit it). A successful decision path continues to use the loop-local variable and must also clear the side store entry (no double attach). No new storage on records beyond the fields above.
- **Rendering (`ai-decision-details.mjs`):** `candidateStageLines(stage)`: for `fallback` -> "Candidate stage: failed (`<status>`) after `<seconds>` s — used deterministic candidates" plus a "Reason: `<message>`" line (and "HTTP `<status>`" folded into the first line when present); `ok-empty` -> "Candidate stage: no picks proposed" (a quiet note, **no badge**); `ok`/missing status -> the existing #1009 lines unchanged; **linked line:** `buildDecisionDetails` renders, when the record has both a fallback candidate stage and a `fallbackReason`, one joined line "Candidate stage fell back (`<status>`, `<s>` s) → deterministic candidates; decision stage fell back (`<label from FALLBACK_LABELS>`)" (candidate-only and decision-only render individually as today); `buildDecisionDetails` returns `badges: ["fallback"]` when the candidate stage fell back (and nothing for `ok-empty`), and `renderDecisionDetailsHtml` renders each badge as `<span class="pf2edc-ai-badge">fallback</span>` inside the `<summary>` (so the chat card, log row, tracker row, export and journal all show it without per-consumer edits -- **verify** the digest/log/tracker consumers print `<summary>` as-is, and add the CSS class to the module stylesheet next to `pf2edc-ai-details`); non-GM clients never get any of it (`buildDecisionDetails` stays strictly null for non-GM; `visibleRecords` never copies the new fields for non-GMs -- test both).
- **Errors:** classification never throws; a hand-edited record with odd field types renders without throwing (bounded strings, ignore unknown `status`); size limits from #1009 hold.
- **Out of scope:** #1233 (per-combat failure counter), #1234 (repeated-failure whisper), retrying the stage within a turn, changing the fallback behavior itself.
- **Architecture impact:** none expected (no new module, no new import between existing modules): `AgentServiceError` is exported from an existing file and the other changes are inside existing files -- **verify with the `update-architecture-docs` skill's import-graph check in Task 4** (if it reports a changed edge, refresh `docs/architecture.md`).
- **Deployment impact:** none beyond Foundry's normal module reload (module client code only; `tools/agent-service/` is **not** touched -- the service's responses are unchanged -- no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.35 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A 200 response with `picks: []` is `ok-empty` (no badge, quiet line), and a 200 whose `picks` is not an array is `malformed` (badge) -- the two are never confused (Task 2 test).
- When **both** stages fall back in a turn, the heuristic's first record carries the candidate-stage block and renders the joined line; the second heuristic record does not repeat it (Task 3 test).
- The failure path never changes behavior: `[]` persisted, no retry, fallback timer re-armed, and a throw inside classification still lets the turn continue (Task 3 test).
- A non-GM sees no badge, reason, status or joined line anywhere (chat card, log, tracker), and an old record without `status` renders exactly as before (Task 4 tests).
- Reason text is bounded to 160 chars on one line even for a multi-line or huge service error, and is HTML-escaped when rendered (Task 2/4 tests).

---

### Task 1: Typed client errors

**Files:**
- Modify: `scripts/agent-service-client.mjs` (`AgentServiceError`, `postJson`)
- Test: `tests/agent-service-client.test.mjs` (extend; `ls tests | grep agent-service-client`)

**Interfaces:**
- `export class AgentServiceError extends Error { kind, status?, serviceMessage? }`; `postJson` throws it per Global Constraints.

- [x] **Step 1: Write failing tests**: a non-OK response throws `AgentServiceError` with `kind: "http"`, `status`, `serviceMessage` and the **exact existing message** (`agent-service-client: /v1/combat-candidates failed (502): boom`, and the `unknown error` variant); an abort/`TimeoutError` rejection gives `kind: "timeout"`; a rejected `fetch` (`TypeError`) gives `kind: "network"`; a non-JSON body gives `kind: "malformed"`; `err instanceof Error` still holds; `fetchCombatDecision`/`fetchFlavorCustomization` inherit the typing.
- [x] **Step 2: Run** `npx vitest run tests/agent-service-client.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints (wrap fetch and json in try/catch inside `postJson`).
- [x] **Step 4: Run** `npx vitest run tests/agent-service-client.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/agent-service-client.mjs tests
git commit -m "#1148: typed agent-service client errors"
```

---

### Task 2: Pure classification and the extended stage info

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`classifyCandidateStage`, `buildCandidateStageInfo`)
- Test: `tests/agent-candidates-stage.test.mjs` (extend or new; `grep -ln buildCandidateStageInfo tests`)

**Interfaces:**
- `classifyCandidateStage({ error, response, timeoutSeconds }) -> { status, message?, httpStatus? }`, `isFallbackStatus(status) -> boolean`, `buildCandidateStageInfo({ meta, clientMs, vocabulary, picks, classification }) -> info` (new optional `classification`; the existing call shape keeps working).

- [ ] **Step 1: Write failing tests**: every row of the spec table (timeout, network, http with and without `serviceMessage`, malformed JSON, other thrown value, non-array `picks`, empty `picks`, non-empty `picks`); messages collapsed to one line and capped at 160 chars; `fallback`/`deterministicUsed` flags; failure `meta = { clientMs }`, zero picks shape, vocabulary still summarized; success output unchanged byte-for-byte for the existing call shape (regression, #1009 tests untouched).
- [ ] **Step 2: Run** `npx vitest run tests/agent-candidates-stage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/agent-candidates*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/agent-candidates.mjs tests
git commit -m "#1148: classify the candidate stage's outcome into a status and bounded reason"
```

---

### Task 3: Capture at the call site and the fallback link

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the `fetchCandidates` block, `noteCandidateStageInfo`/`takeCandidateStageInfo`, `armAgentTimeout`'s `decisionInfo` for the first fallback record, clear on the success path)
- Test: `tests/dungeon-combat-candidate-stage.test.mjs` (extend or new; `grep -ln "fetchCandidates" tests`)

**Interfaces:**
- `noteCandidateStageInfo(combat, combatantId, info)`, `takeCandidateStageInfo(combat, combatantId) -> info | null` (bounded `Map`, consumed once), `decisionInfo.candidateStage` on the first fallback record only.

- [ ] **Step 1: Write failing tests (mocked loop with the injected `fetchCandidates`)**: a throwing call persists `maneuverPicks: []`, records `status`/`reason`/`clientMs`/`deterministicUsed`, is not retried this turn and re-arms the timer; `ok-empty` records no fallback; success unchanged; a classification throw is swallowed and the turn continues; decision-stage failure after a candidate-stage failure stores the info so `armAgentTimeout`'s first heuristic record carries `candidateStage` and the second does not; a successful decision after a stage failure attaches the block to the first model record and clears the side store; the store is bounded and a hand-advanced turn leaves nothing behind that attaches to a later turn (key includes round/turn).
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-candidate-stage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/agent*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1148: record candidate-stage failures and link them to the decision-stage fallback"
```

---

### Task 4: Rendering, badge, docs and version

**Files:**
- Modify: `scripts/ui/ai-decision-details.mjs` (`candidateStageLines`, `buildDecisionDetails` `badges` and joined line, `renderDecisionDetailsHtml` badge in `<summary>`), the module stylesheet (`pf2edc-ai-badge`), `docs/architecture.md` (only if the import-graph check shows a change), `module.json`
- Test: `tests/ai-decision-details.test.mjs` (extend), `tests/ai-action-log-view*.test.mjs` / `tests/ai-action-digest*.test.mjs` (extend for the badge and non-GM gating)

**Interfaces:**
- `buildDecisionDetails(...)` gains `badges: string[]` (empty array when none; strictly `null` for non-GM as today), the joined linked line in `lines`.

- [ ] **Step 1: Write failing tests**: the failed-stage lines ("failed (timeout) after 35.0 s — used deterministic candidates", the reason line, HTTP status), `ok-empty` quiet note without a badge, `ok` unchanged; the joined candidate+decision line; candidate-only and decision-only render individually; `badges: ["fallback"]` and the escaped `<span>` in the summary; reason text escaped; non-GM gets `null` and `visibleRecords` omits the new fields for non-GM; an old record without `status` and a hand-edited odd record both render without throwing; the log row, tracker/digest row, export and journal page output include the badge for a GM record (one assertion each).
- [ ] **Step 2: Run** `npx vitest run tests/ai-decision-details.test.mjs tests/ai-action-log-view*.test.mjs tests/ai-action-digest*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4:** Run the `update-architecture-docs` skill's import-graph check; refresh `docs/architecture.md` only if an edge changed; bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts docs module.json tests
git commit -m "#1148: show candidate-stage failures and a fallback badge in the GM details"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Point the module at an unreachable agent-service (network), a hung one (timeout) and one returning 502, and confirm each shows the right status, reason and `fallback` badge in the chat card, the log and the tracker for the GM only; a service that returns zero picks shows the quiet "no picks proposed" note.

## Self-review

- Spec coverage: typed errors (Task 1); classification table, bounded messages, `ok-empty`, fallback flag (Task 2); capture incl. failure latency and unchanged turn behavior (Task 3); linking with the decision-stage fallback (Task 3 side store, Task 4 joined line); badge on log row and tracker row via the shared details renderer, GM-only gating, old-record tolerance (Task 4).
- Deviations (planning-time): the badge is rendered inside the shared `<summary>` so every consumer shows it without per-surface edits; the candidate-stage info needs a small turn-keyed side store because the loop-local variable is lost when the decision call fails (the spec's "no extra storage" holds for records, not for in-flight state); no architecture doc change is expected.
- Names consistent: `AgentServiceError`, `classifyCandidateStage`, `isFallbackStatus`, `buildCandidateStageInfo` (extended), `noteCandidateStageInfo`, `takeCandidateStageInfo`, `candidateStage.status/reason/httpStatus/fallback/deterministicUsed`, `badges`, `pf2edc-ai-badge`, `ok-empty`.
