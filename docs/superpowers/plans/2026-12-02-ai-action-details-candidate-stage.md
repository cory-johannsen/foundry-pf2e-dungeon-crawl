# AI Action Details: Candidate-Stage Metadata Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The GM-only "Details" disclosure (#952) gains a "Candidate stage" block -- vocabulary summary, picks returned/accepted/dropped with reasons, latency, model/tier, token usage and cost -- recorded on the first action record of each turn.

**Architecture:** The agent service's `/v1/combat-candidates` returns an optional `meta` next to `picks` (and on 502 bodies). `runAgentDecisionLoop` times the call, builds a bounded `candidateStage` object with two new pure helpers in `agent-candidates.mjs`, and hands it to the first `applyAgentDecision` of the turn through `decisionInfo`; `decisionDetailFields` writes it on the record. `buildDecisionDetails`/`renderDecisionDetailsHtml` (the one pair every surface -- chat card, #950 log, #951 tracker, digest, history pages -- already uses) render the block.

**Tech Stack:** Node ESM, Vitest, Foundry VTT module client code, `tools/agent-service` (litellm proxy).

**Spec:** `docs/superpowers/specs/2026-10-09-ai-actor-candidate-stage-details-design.md`

## Global Constraints

- Backward compatible both ways: an old service (no `meta`) and an old record (no `candidateStage`) must work; every field optional; a missing field is not displayed (never "undefined"/"NaN"). Malformed `meta` (non-object/array) is ignored.
- GM-only: `buildDecisionDetails` returns `null` for non-GM exactly as today; the candidate block is part of that same return.
- Size bounds: vocabulary `ids` <= 12 with `moreCount`; `dropped` <= 12 with `droppedMore`. Constant names `CANDIDATE_STAGE_ID_CAP = 12`, `CANDIDATE_STAGE_DROPPED_CAP = 12`.
- Only the first record of a turn carries `candidateStage`; later records of that turn omit it.
- Drop reasons are exactly `unknown-id`, `wrong-target`, `not-legal`, `duplicate`. Failure/timeout/deterministic-fallback recording is **out of scope** (#1148).
- Reuse `usageMeta` from `tools/agent-service/providers/decision-meta.mjs` (#952) for usage/cost; do not re-derive token math.
- **Architecture impact:** none (no new files, no new imports between `scripts/`/`tools/agent-service/` files). Task 4 only touches the prose of the #952 paragraph in `docs/architecture.md` (~line 442); no graph regeneration is needed unless an import changes.
- **Deployment impact:** `tools/agent-service/` changes (Tasks 1) require the `agent-service` container to be rebuilt/restarted -> the worker files an `ops` ticket right after merge (merge with no closing keyword; ticket goes to `verification`). Module client files reload with Foundry.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.129.4 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- Service returns picks only (no `usage`, no cost header): `meta` still has `provider`, `model`, `tier`, `serverMs`, and no `usage`/`costUsd` keys (Task 1 test).
- A 502 from the generator carries `meta: { provider, serverMs }` in the body and the module still treats it as a failed call (`picks` stays `[]`; no `candidateStage` is recorded -- #1148's job) (Tasks 1 and 3 tests).
- Picks that are junk (null, a string, missing `slug`) are counted as dropped with reason `not-legal`, never throw (Task 2 test).
- A turn whose vocabulary is empty makes no candidate call, so no record ever carries `candidateStage` (Task 3 test).
- A `candidateStage` with an oversized `dropped`/`ids` list from a hand-edited flag is still rendered bounded, and HTML in an id/reason is escaped (Task 4 test).

---

### Task 1: Service `meta` on `/v1/combat-candidates`

**Files:**
- Modify: `tools/agent-service/candidate-generator.mjs`, `tools/agent-service/server.mjs` (`handleCombatCandidates`, ~line 59)
- Test: `tests/agent-service-candidate-generator.test.mjs`, `tests/agent-service-server.test.mjs`

**Interfaces:**
- Consumes: `usageMeta(usage, { fallbackCost })` from `./providers/decision-meta.mjs`.
- Produces:
  - `generateCombatCandidatesWithMeta(context, vocabulary, opts) -> Promise<{ result, meta }>` where `result` is the parsed tool arguments (`{ picks }`) and `meta` is `{ provider: "litellm", model: "reasoning", tier: "reasoning", serverMs, usage?, costUsd? }` (`serverMs` = rounded `performance.now()` delta around the litellm fetch+parse; `usage`/`costUsd` from `usageMeta(payload.usage, { fallbackCost: res.headers?.get?.("x-litellm-response-cost") })` -- mirror how `providers/litellm.mjs` reads that header, exporting its `headerValue` helper if needed rather than copying). Every thrown error from this function gets an `err.meta = { provider: "litellm", serverMs }` property before it propagates.
  - `generateCombatCandidates(...)` stays exported with its current return (`result` only), implemented as a wrapper over the new function, so existing callers/tests are unchanged.
  - `/v1/combat-candidates` 200 body: `{ ...result, meta }`; 502 body: `{ error, meta? }` with `meta = err.meta` only when present.

- [ ] **Step 1: Write failing tests.** `candidate-generator.test.mjs` (extend `fakeFetch` to accept `usage` and `headers`): (a) `generateCombatCandidatesWithMeta` returns `result` equal to the tool args and `meta` `{provider:"litellm", model:"reasoning", tier:"reasoning", serverMs: <number>, usage:{promptTokens:4210, completionTokens:182, totalTokens:4392}, costUsd:0.021}` for a payload `usage:{prompt_tokens:4210, completion_tokens:182, total_tokens:4392, cost:0.021}`; (b) a payload without `usage` and no cost header yields `meta` with no `usage` and no `costUsd` keys; (c) the cost header is used when the payload has no `cost`; (d) a `!res.ok` rejection has `err.meta` with `provider:"litellm"` and numeric `serverMs`; (e) the existing `generateCombatCandidates` tests still pass untouched. `agent-service-server.test.mjs` (the file `vi.mock`s the generator at line ~22 -- extend the mock to also export `generateCombatCandidatesWithMeta`): (f) 200 body equals `{ picks, meta }`; (g) 502 body contains `error` and `meta` when the rejection carries one, and no `meta` key when it doesn't.
- [ ] **Step 2: Run** `npx vitest run tests/agent-service-candidate-generator.test.mjs tests/agent-service-server.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces; `handleCombatCandidates` calls `generateCombatCandidatesWithMeta` and spreads.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add tools/agent-service tests/agent-service-candidate-generator.test.mjs tests/agent-service-server.test.mjs
git commit -m "#1009: /v1/combat-candidates returns meta (latency, model, usage, cost)"
```

---

### Task 2: Pure stage helpers in `agent-candidates.mjs`

**Files:**
- Modify: `scripts/agent-candidates.mjs` (add next to `buildManeuverCandidates`, ~line 1126)
- Test: `tests/agent-candidates-stage-info.test.mjs` (new)

**Interfaces:**
- Produces (all pure, exported):
  - `CANDIDATE_STAGE_ID_CAP = 12`, `CANDIDATE_STAGE_DROPPED_CAP = 12`.
  - `summarizeVocabulary(vocabulary) -> { total, byType: {[type]: count}, ids: string[], moreCount }`. An entry's id is `` `${type}:${slug}${targetId ? ":" + targetId : ""}` `` (`slug` falls back to `baseSlug`/`name`; a non-array input -> `{ total: 0, byType: {}, ids: [], moreCount: 0 }`).
  - `classifyPicks(picks, vocabulary) -> { returned, accepted, dropped: [{ id, reason }], droppedMore }`. Decision (planning-time detail the spec left open): classification is done against the **vocabulary**, not inside the six `build*Candidates` validators, so those stay untouched. Per pick in order: non-object or missing `slug` -> `not-legal`; same `(type, slug, targetId||null)` seen before -> `duplicate`; no vocabulary entry with that `(type, slug)` -> `unknown-id`; entries exist but none with that `targetId` (`null`/`undefined`/`""` all equal `null`; an entry with `targetId == null` accepts any pick for a self-targeting `npcSelf`, mirroring `buildNpcSelfCandidates`) -> `wrong-target`; otherwise accepted. `id` of a dropped pick uses the same id format as `summarizeVocabulary` (`"?"` for a junk pick). `accepted` counts accepted picks; `dropped` capped at `CANDIDATE_STAGE_DROPPED_CAP` with the rest in `droppedMore`. A non-array `picks` -> `{ returned: 0, accepted: 0, dropped: [], droppedMore: 0 }`.
  - `buildCandidateStageInfo({ meta, clientMs, vocabulary, picks }) -> { meta?, vocabulary, picks }`: `meta` = the response meta object (ignored unless a plain object) merged with `clientMs` (only when finite); `vocabulary = summarizeVocabulary(vocabulary)`; `picks = classifyPicks(picks, vocabulary)`. The key `meta` is omitted when empty.

- [ ] **Step 1: Write failing tests** with exact values: `summarizeVocabulary` of 31 mixed entries (6 maneuver, 9 feat, 2 npcAbility, rest npcSelf) -> `total:31`, correct `byType`, `ids.length === 12`, `moreCount === 19`; `classifyPicks` for one test per reason (`unknown-id`: slug not in vocab; `wrong-target`: right slug, other target; `duplicate`: same pick twice, first accepted; `not-legal`: `null`, `"x"`, `{type:"feat"}`), an npcSelf pick with `targetId: null` against an entry with `targetId: null` accepted, 15 junk picks -> `dropped.length === 12`, `droppedMore === 3`, `returned === 15`; non-array picks; `buildCandidateStageInfo` merges `clientMs`, drops a non-object `meta` and a NaN `clientMs`, and omits `meta` when nothing is left.
- [ ] **Step 2: Run** `npx vitest run tests/agent-candidates-stage-info.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the four exports per Interfaces (no Foundry globals; `agent-candidates.mjs` has none).
- [ ] **Step 4: Run** it plus `npx vitest run tests/agent-candidates.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/agent-candidates.mjs tests/agent-candidates-stage-info.test.mjs
git commit -m "#1009: pure helpers to summarize the candidate vocabulary and classify dropped picks"
```

---

### Task 3: Capture in the decision loop and write on the record

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`runAgentDecisionLoop` ~line 1707-1735 and the `applyDecision` call ~1766; `applyAgentDecision` `recordInfo` ~line 15887; `decisionDetailFields` ~line 15803)
- Test: `tests/dungeon-combat-agent-service-loop.test.mjs`, `tests/dungeon-combat-agent-decision-details.test.mjs`

**Interfaces:**
- Consumes: `buildCandidateStageInfo` (Task 2); the response's `meta` (Task 1).
- Produces:
  - In `runAgentDecisionLoop`: a loop-local `let candidateStage = null`. Around the `fetchCandidates` call time it with `performance.now()` (same monotonic convention as `startedAt` below it). On a **successful** call set `candidateStage = buildCandidateStageInfo({ meta: response?.meta, clientMs, vocabulary: <the same concatenated array sent>, picks })`; on a thrown call leave it `null` (failure recording is #1148). The first `applyDecision` call of the turn passes `{ source: "model", meta: {...}, candidateStage }`, then the variable is set to `null` so later iterations omit it. (Planning-time decision: loop-local rather than persisted in `turnState`, so no new turn-state field or size bound is needed; a mid-turn reload simply loses the block.)
  - `applyAgentDecision`: `recordInfo = { alternatives, moreCount, meta: decisionInfo?.meta ?? null, candidateStage: decisionInfo?.candidateStage ?? null }`.
  - `decisionDetailFields`: copies `decisionInfo.candidateStage` onto `out.candidateStage` only when it is a plain object with at least one key.

- [ ] **Step 1: Write failing tests.** `...agent-service-loop.test.mjs` (stubs `fetchCandidates`/`applyDecision`): (a) with a non-empty vocabulary and a `fetchCandidates` resolving `{ picks: [good, unknown], meta: { model:"reasoning", serverMs:3120 } }`, the first `applyDecision` call's 5th argument has `candidateStage.picks` `{ returned:2, accepted:1, dropped:[{id, reason:"unknown-id"}], droppedMore:0 }`, `candidateStage.meta` containing `model`, `serverMs` and a numeric `clientMs`, and `candidateStage.vocabulary.total` equal to the vocabulary length; (b) a second loop iteration's `applyDecision` call carries no `candidateStage`; (c) `fetchCandidates` rejecting -> no `candidateStage` anywhere and `picks` persisted as `[]` (existing behavior); (d) an empty vocabulary -> `fetchCandidates` not called and no `candidateStage`. `...agent-decision-details.test.mjs`: (e) a record written for `decisionInfo.candidateStage` set carries `candidateStage` verbatim; (f) absent/`null`/`[]`/`{}` -> the key is not on the record.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-agent-service-loop.test.mjs tests/dungeon-combat-agent-decision-details.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces. Keep the existing "failed call persists `[]`" behavior and the `armTimeout` re-arm untouched.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-agent-service-loop.test.mjs tests/dungeon-combat-agent-decision-details.test.mjs
git commit -m "#1009: record the candidate stage on the turn's first AI action"
```

---

### Task 4: Render the "Candidate stage" block; docs; version

**Files:**
- Modify: `scripts/ui/ai-decision-details.mjs` (`buildDecisionDetails` ~line 122, `renderDecisionDetailsHtml` ~line 144), `styles/dungeon.css` (next to `.pf2edc-ai-decision-meta`), `docs/architecture.md` (#952 paragraph ~line 442), `module.json`
- Test: `tests/ai-decision-details.test.mjs`

**Interfaces:**
- Consumes: the record's `candidateStage` shape from Task 3.
- Produces: `buildDecisionDetails(record, { isGM })` return gains `stage: { lines: string[] } | null` (`null` when the record has no usable `candidateStage`; the overall return is still `null` when alternatives, lines and stage are all empty; non-GM still `null`). `stage.lines`, each present only when its fields exist:
  1. `"Candidate stage: {total} options → {returned} picks ({accepted} accepted, {n} dropped)"` (the "(...)" part omitted if `picks` missing; "dropped" count = `dropped.length + droppedMore`, clause omitted when 0);
  2. `"Model: {model}[ ({tier} tier)] · {clientMs as seconds} (server {serverMs as seconds})"` reusing the existing `seconds`, provider/model/tier/latency wording rules from `metadataLines` (factor a shared helper rather than duplicating; the new lines drop `Provider:` only if absent);
  3. `"Tokens: 4,392 (≈ $0.021)"` / `"Cost: ..."` via the existing `costText`;
  4. `"Vocabulary: maneuver 6, feat 9, npcAbility 2"` (from `byType`, in insertion order) and `"+{moreCount} more options"` is **not** shown (ids are not listed; only counts);
  5. one line per dropped pick: `"Dropped: {id} ({reason label})"` with labels `unknown-id` -> "not in the offered options", `wrong-target` -> "wrong target", `not-legal` -> "not legal", `duplicate` -> "duplicate"; an unknown reason string is shown as-is; then `"+{droppedMore} more dropped"` when `droppedMore > 0`. Render at most `CANDIDATE_STAGE_DROPPED_CAP` dropped lines even if the flag holds more.
  `renderDecisionDetailsHtml` appends, after the existing lines, `<div class="pf2edc-ai-candidate-stage"><div class="pf2edc-ai-alternatives-label">Candidate stage</div>` + `<div>line</div>` per stage line (all escaped with `escapeHtml`) + `</div>`; absent when `stage` is null.

- [ ] **Step 1: Write failing tests** with exact strings: a record with the spec's example `candidateStage` renders `stage.lines` `["Candidate stage: 31 options → 8 picks (6 accepted, 2 dropped)", "Model: reasoning · 3.3 s (server 3.1 s)", "Tokens: 4,392 (≈ $0.021)", "Vocabulary: maneuver 6, feat 9, npcAbility 2", "Dropped: <id> (wrong target)", ...]` (use the file's existing `seconds`/`costText` expectations for exact formatting); non-GM -> `null`; a record with only `candidateStage` (no alternatives/meta) still returns details; a stage missing `meta` shows no Model/Tokens lines; `candidateStage: "junk"` / `[]` / `{}` -> `stage: null`; an id of `<img onerror=x>` and a reason of `"<b>"` are escaped in the HTML; 30 dropped entries in a hand-edited flag render at most 12 dropped lines; `renderDecisionDetailsHtml` output contains `pf2edc-ai-candidate-stage` exactly once for a record with a stage and not at all without.
- [ ] **Step 2: Run** `npx vitest run tests/ai-decision-details.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces; add a small CSS rule (`.pf2edc-ai-candidate-stage { margin-top: 0.3rem; }`). Update the #952 paragraph in `docs/architecture.md` to say the Details block also carries the candidate-stage block. Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 4: Run** the full suite `npx vitest run`. Expected: PASS. Also run `npm run architecture:graph` and confirm `git diff docs/architecture.md` shows no graph change.
- [ ] **Step 5: Commit**
```bash
git add scripts/ui/ai-decision-details.mjs styles/dungeon.css docs/architecture.md module.json tests/ai-decision-details.test.mjs
git commit -m "#1009: render the candidate-stage block in the GM details"
```

## After merge

Merge with an explicit `--subject/--body` (no closing keyword). File the `ops` ticket for the `agent-service` rebuild (Task 1's change), comment its number on #1009, move #1009 to `verification`. Live check once the service is rebuilt: run an AI turn that uses the reasoning stage as GM -- the chat card Details, #950 log and #951 tracker show the "Candidate stage" block (vocabulary counts, dropped picks with reasons, latency, tokens/cost) on the turn's first action only; as a player none of it is visible.

## Self-review

- Spec coverage: service `meta` + 502 meta (Task 1); `summarizeVocabulary`, drop reasons with caps, `stageInfo` assembly (Tasks 2-3); first-record-only placement (Task 3 test b); render, GM-only, missing-field handling (Task 4); testing groups (service, module, rendering) all present; live verification listed.
- Deviations from the spec (both within its "planning-time details"): reasons are classified against the vocabulary rather than by extending the six `build*Candidates` validators (so `not-legal` is only produced for junk picks and stale-target drops at build time are not reported); `candidateStage` is loop-local, not stored on `turnState`.
- Names consistent across tasks: `generateCombatCandidatesWithMeta`, `summarizeVocabulary`, `classifyPicks`, `buildCandidateStageInfo`, `candidateStage`, `CANDIDATE_STAGE_ID_CAP`, `CANDIDATE_STAGE_DROPPED_CAP`.
