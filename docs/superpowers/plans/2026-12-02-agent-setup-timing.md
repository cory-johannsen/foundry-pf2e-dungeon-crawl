# Measure AI Turn Setup Time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure where `getPendingAgentTurn` spends its time: per-builder timing inside the function, recorded on the first record of each real AI turn, plus a GM-only on-demand benchmark `module.api.measureAgentSetup`. **Optimizes nothing**; the live cold-combat measurement is the acceptance step and the ticket ends at `verification`.

**Architecture:** New pure `scripts/setup-timing.mjs` (`createSetupTimer`, no-op default); `getPendingAgentTurn(combat, { timer } = {})` in `scripts/dungeon-combat.mjs` wraps each builder in `timer.time(name, fn)` with unchanged return values; `runAgentDecisionLoop` passes a timer on the turn's first `getPending` call only and carries the report to the turn's first record as `decisionInfo.meta.setup`; `measureAgentSetup` is registered on `module.api` in `scripts/module.mjs`.

**Tech Stack:** Vanilla JS (ESM), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-agent-setup-timing-design.md`

## Global Constraints

- **Existing facts (verified):** `getPendingAgentTurn(combat)` starts at `dungeon-combat.mjs` line ~10003; awaited builders include `computeSelfEffectVocabularyEntries` (~10118), `computeTargetedSelfEffectVocabularyEntries` (~10130), `computeNpcAbilityVocabulary` (~10149), `computeNpcSelfEntries` (~10185), `computeNpcProseEntries` (~10187), `computeNpcSummonEntries` (~10195) and `computeAreaPlacements` passes (~10269, ~10317, ~10393, ~10892) plus `computeConePlacements` (~10754) -- **re-grep `await compute` inside the function** for the full list at implementation time; the maneuver and feat vocabulary parts are built inline; `runAgentDecisionLoop` holds a loop-local `candidateStage` handed to the turn's first applied action via `applyDecision(..., { source: "model", meta: { ...serviceMeta, clientMs }, ...(candidateStage ? { candidateStage } : {}) })` (~1792) and `recordAgentAction`/its details-sanitizer copies `decisionInfo.candidateStage` (~18031, ~18110) -- **`setup` must be threaded through the same places** (find every spot that whitelists `candidateStage` and add `setup` beside it); `module.api = { ... }` is assigned in `module.mjs` (~line 290); `performance.now` is the monotonic clock used elsewhere.
- **Timer (`createSetupTimer(now = performance.now) -> { time(name, fn), report() }`, pure):** `time` runs `fn` (sync or async), records `{ name, ms }` and returns/rethrows exactly what `fn` did (it must not introduce failure modes: timing bookkeeping is wrapped in try/catch and swallowed); a repeated name accumulates (sum of ms, `count` incremented) so area-placement passes aggregate under `areaPlacements`; `report() -> { totalMs, entries: [{ name, ms, count? }] }` sorted slowest first, ms rounded to whole milliseconds; `totalMs` is the sum recorded under the reserved name `total` when present, else the sum of entries. `NOOP_TIMER` (default) runs `fn` and records nothing.
- **Instrumentation:** wrap each builder with stable names: `maneuvers`, `selfEffect`, `compositeFeats`, `targetedSelfEffect`, `targetedActions`, `npcAbility`, `npcMove`, `npcStrike`, `npcSelf`, `npcProse`, `npcSummon`, `areaPlacements`, `conePlacements` (map to what the function actually builds; unwrapped inline work is covered by `total`); a `total` entry wraps the whole function. **Behavior is identical with and without a timer** (golden comparison test on the return value).
- **Recording:** `runAgentDecisionLoop` creates a timer for the turn's **first** `getPending` call only (flag loop-local) and stores `timer.report()` trimmed to `{ totalMs, top: [{name, ms}] (top 5) }` as `decisionInfo.meta.setup` on the turn's first applied action (handed over like `candidateStage`, cleared after use); later `getPending` calls add none. When `totalMs > 2000` log one console line: `pf2e-dungeon-crawl: agent setup <totalMs> ms (<name> <ms>, <name> <ms>, <name> <ms>)` (top three). **Details renderer:** show `setup` minimally (one line "Setup: N ms" beside the existing timing line in `scripts/ai-decision-details.mjs` if such a line exists; else skip and note in the PR).
- **Benchmark:** `measureAgentSetup(combat = game.combat, { runs = 3, resetCaches = false } = {}) -> Promise<{ ok, message?, runs?: [{ label: "first"|"warm", totalMs, entries }] }>`; **GM only** (non-GM -> does nothing, returns `{ ok: false, message }`); measures the **current combatant** (no current NPC combatant -> `{ ok: false, message }` explaining, no data); calls `getPendingAgentTurn(combat, { timer })` `runs` times with a fresh timer each, `console.table` per run, returns the same data; **never applies a decision and never writes turn state** (assert no `setAgentTurnState`/flag writes in a test). `getPendingAgentTurn` itself must not write state on the read path -- verify by test; if it does write (e.g. initializing turn state), the benchmark must pass a flag or snapshot/restore so no net change results (note the finding in the PR). `resetCaches`: wire **only if** the implementer finds module-owned lookup caches (grep `Map()` caches populated by `fromUuid`/pack-index helpers in `dungeon-combat.mjs` and helpers it imports); if none exist, accept and ignore the option and say so in the doc note.
- **Docs:** add a short "Measuring AI turn setup" section to the README or developer notes (find where `module.api` helpers are documented: `grep -rn "module.api" README.md docs | head`): reload the world, start combat, advance to the first NPC turn, run `game.modules.get("pf2e-dungeon-crawl").api.measureAgentSetup()`.
- **Out of scope:** caching/lazy-loading/any optimization (filed from the measured result), clearing Foundry's compendium caches, timing outside `getPendingAgentTurn`, a setup cap (#1205).
- **Interactions:** #1204, #1205 and #1148 edit `runAgentDecisionLoop`; this plan's loop edits are small (create a timer for the first call, carry `setup` next to `candidateStage`); the later PR rebases. Setup is the phase #1205 notes as `setup`.
- **Architecture impact:** new import `dungeon-combat.mjs` -> `setup-timing.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 3).
- **Deployment impact:** none beyond Foundry's normal module reload (module code only; no `tools/agent-service/` change; no `ops` ticket).
- **Acceptance:** measure-only ticket -- after merge move #1207 to `verification` (merge with an explicit `--subject/--body`, no closing keyword); the owner or a worker runs the benchmark on a cold combat and a warm one, posts both tables on the ticket, names the dominant builder, then closes it and files the optimization follow-up.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.61 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- `getPendingAgentTurn` returns a deep-equal result with and without a timer, and a builder that throws still propagates the same error with a timer (Task 2 test).
- A timer whose clock throws never changes the function's result (Task 1 test).
- The report lands only on the turn's first record; the second and later `getPending` calls in the loop add none and a reload mid-turn simply loses it (Task 2 test).
- `measureAgentSetup` as a player, with no combat, or on a player-character turn returns a message and does nothing; it never mutates combat or turn state (Task 3 test).
- Repeated builder names (several `computeAreaPlacements` passes) aggregate into one entry with a count (Task 1 test).

---

### Task 1: Timer helper

**Files:**
- Create: `scripts/setup-timing.mjs`
- Test: `tests/setup-timing.test.mjs` (new)

**Interfaces:**
- Produces `createSetupTimer(now?)`, `NOOP_TIMER`, `summarizeSetup(report, { top = 5 }) -> { totalMs, top }`, `formatSetupLine(report) -> string | null` (null when `totalMs <= 2000`).

- [ ] **Step 1: Write failing tests**: sync and async timing with a fake clock; sort order; rounding; accumulation of repeated names with `count`; `fn` errors propagate unchanged; a throwing clock is swallowed and the result returned; `NOOP_TIMER` records nothing; `summarizeSetup` top 5; `formatSetupLine` exact text for the spec example and null under threshold.
- [ ] **Step 2: Run** `npx vitest run tests/setup-timing.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints (no imports; pure).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1207: setup timer helper"
```

---

### Task 2: Instrument `getPendingAgentTurn` and record on turns

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`getPendingAgentTurn` signature and wrapping, `runAgentDecisionLoop` first-call timer and `setup` handoff, the `candidateStage`-whitelisting spots), `scripts/ai-decision-details.mjs` (optional line)
- Test: `tests/dungeon-combat-setup-timing.test.mjs` (new; model on existing `getPendingAgentTurn` tests -- `grep -ln getPendingAgentTurn tests/*.mjs`)

**Interfaces:**
- Consumes: Task 1. Produces `getPendingAgentTurn(combat, { timer } = {})` and `decisionInfo.meta.setup`.

- [ ] **Step 1: Write failing tests**: identical return value with and without a timer (use an existing fixture combat); builder names present in the report; a throwing builder rethrows identically; the loop passes a timer on the first `getPending` call only; `meta.setup` appears on the first applied action only and not on later ones; the console line appears above 2 s and not below; the sanitizer keeps `setup` through to the stored record.
- [ ] **Step 2: Run** the test files. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/setup-timing.test.mjs tests/dungeon-combat*.test.mjs tests/ai-decision*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1207: time getPendingAgentTurn builders and record setup on the first record"
```

---

### Task 3: Benchmark, docs and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`measureAgentSetup`, export), `scripts/module.mjs` (`module.api.measureAgentSetup`), README or developer notes, `docs/architecture.md`, `module.json`
- Test: `tests/dungeon-combat-setup-timing.test.mjs` (extend)

**Interfaces:**
- Produces `measureAgentSetup(combat, { runs, resetCaches })` per Global Constraints.

- [ ] **Step 1: Write failing tests**: run 1 labelled "first", rest "warm"; `runs` default 3 and clamped to 1..10; non-GM, no combat and non-NPC combatant return `{ ok: false, message }`; no turn-state or flag writes occur; one `console.table` per run; returned data equals what was printed.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-setup-timing.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints; add the README/dev-notes section.
- [ ] **Step 4:** Run the `update-architecture-docs` skill (new edge); bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts docs README.md module.json tests
git commit -m "#1207: measureAgentSetup benchmark, docs and version"
```

## Live verification (acceptance; after merge, #1207 goes to `verification`)

Reload the world, start a combat, advance to the first NPC turn and run `game.modules.get("pf2e-dungeon-crawl").api.measureAgentSetup()`. Post the cold ("first") and warm tables on #1207, name the dominant builder, then close the ticket and file the optimization follow-up from the numbers. Also confirm a real AI turn's first record carries `meta.setup` and a slow setup prints the console line.

## Self-review

- Spec coverage: pure timer with no-op default (Task 1); instrumentation with identical behavior (Task 2); first-call-only recording on the first record, threshold console line (Task 2); GM-only benchmark that never mutates state, labels first/warm (Task 3); cache reset only if caches exist (Global Constraints, Task 3); docs for the cold procedure (Task 3); architecture docs (Task 3); acceptance and ticket handling (Global Constraints).
- Deviations (planning-time): repeated names aggregate with a count; `setup` is threaded through every spot that carries `candidateStage`; `getPendingAgentTurn` is verified read-only by test (with a snapshot/restore fallback noted).
- Names consistent: `createSetupTimer`, `NOOP_TIMER`, `summarizeSetup`, `formatSetupLine`, `measureAgentSetup`, `decisionInfo.meta.setup`, builder names listed above.
