# Candidate-Stage Fallback Count Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a GM-only AI Action Log header line "Candidate stage fell back on N of M turns", only when N >= 1.

**Architecture:** A pure counter `countCandidateStageFallbacks(records)` lives in `scripts/ui/ai-action-log-view.mjs`. `buildAiLogView` adds a `candidateStageSummary` field computed over the whole unfiltered log (GM only, null unless N >= 1). `templates/ai-action-log.hbs` renders it as one notice line. The window, the sidebar tab and the History view all go through `buildAiLogView` (`ai-action-log-core.mjs:83`, `ai-action-log-app.mjs:266`), so no per-surface wiring is needed.

**Tech Stack:** Foundry VTT 14 ApplicationV2, Handlebars, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-candidate-stage-fallback-count-design.md` (#1233)

## Global Constraints

- GM-only: the player context never carries the summary (`candidateStage` is GM-only data).
- Shown only when `fallbacks >= 1`; a healthy combat shows nothing.
- Whole-combat count: round and combatant filters must not change it.
- Localized string uses `{n}` and `{m}` placeholders: key `PF2EDC.AiActionLog.CandidateStageFallbacks`.
- No new hooks, no new files in `scripts/`.
- Deployment impact: none for ops, but this is a runtime change (`scripts/`, `templates/`, `lang/`, `styles/`, `tests/`): the worker bumps `module.json` per CLAUDE.md.
- Architecture impact: none (no import rewiring), so no `update-architecture-docs` task.

## Review Focus

- A `candidateStage` with no `status` (pre-#1148 record): ignored, not counted as a turn.
- `ok-empty` turn: counts toward M, not N.
- Hand-edited or junk records (null, strings, `candidateStage: "x"`): skipped, never throw.
- A player viewing a combat with fallbacks: `candidateStageSummary` is null.
- A selected round or combatant filter: the summary is identical to the unfiltered one.
- History view of a stored run with no records: no line, no crash.

---

### Task 1: Pure counter and view-context field

**Files:**
- Modify: `scripts/ui/ai-action-log-view.mjs` (add export near `roundCounts`; extend the `buildAiLogView` return)
- Test: `tests/ai-action-log-view.test.mjs`

**Interfaces:**
- Produces: `countCandidateStageFallbacks(records: unknown): { fallbacks: number, turns: number }`; `buildAiLogView(...)` result gains `candidateStageSummary: { fallbacks, turns } | null`.

- [ ] **Step 1: Write the failing tests** in `tests/ai-action-log-view.test.mjs`, using the file's `rec()` helper, importing `countCandidateStageFallbacks`:
  - `countCandidateStageFallbacks` returns `{fallbacks:0, turns:0}` for `[]`, `null`, and `undefined`.
  - Mixed: three records with `candidateStage: {status:"ok", fallback:false}`, `{status:"timeout", fallback:true}`, `{status:"ok-empty", fallback:false}` give `{fallbacks:1, turns:3}`.
  - Records without `candidateStage`, with `candidateStage: "x"`, `candidateStage: {}` (no status) and `null` entries are ignored: `{fallbacks:0, turns:0}`.
  - Non-first records of a turn (no `candidateStage`) do not add to `turns`.
  - `buildAiLogView(records, info, {isGM:true}).candidateStageSummary` equals `{fallbacks:1, turns:3}` for the mixed set, and `null` when `fallbacks` is 0.
  - With `{isGM:false}` the field is `null` even when fallbacks exist.
  - With `{isGM:true, round:2}` and `{isGM:true, combatantId:"c2"}` the summary equals the unfiltered one.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/ai-action-log-view.test.mjs`
Expected: FAIL (`countCandidateStageFallbacks` is not exported).

- [ ] **Step 3: Implement `countCandidateStageFallbacks(records)`** in `scripts/ui/ai-action-log-view.mjs`: iterate array entries that are plain objects; a turn counts when `r.candidateStage` is a plain non-array object with a string `status`; it is a fallback when `candidateStage.fallback === true`. Then in `buildAiLogView` compute `const stage = isGM === true ? countCandidateStageFallbacks(records) : null` over the raw `records` (not `visible`, not the filtered rows) and return `candidateStageSummary: stage && stage.fallbacks >= 1 ? stage : null`. Add a one-line comment citing #1233.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/ai-action-log-view.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/ui/ai-action-log-view.mjs tests/ai-action-log-view.test.mjs
git commit -m "feat: count candidate-stage fallbacks in the AI log view (Refs #1233)"
```

### Task 2: Header line, localization, style and render check

**Files:**
- Modify: `templates/ai-action-log.hbs` (one notice line)
- Modify: `lang/en.json` (new key, kept alphabetically among `PF2EDC.AiActionLog.*`)
- Test: `tests/ai-action-log-core.test.mjs` (context path) and the existing template/lang test style in `tests/ai-action-log-app.test.mjs`

**Interfaces:**
- Consumes: `candidateStageSummary` from Task 1 (`{fallbacks, turns}` or null).

- [ ] **Step 1: Write the failing tests:**
  - In `tests/ai-action-log-core.test.mjs`: `buildAiLogContext` with a fake combat whose `getFlag(MODULE_ID, "agentLog")` holds one fallback record and one ok record, `isGM:true`, returns `context.candidateStageSummary` `{fallbacks:1, turns:2}`; with `isGM:false` it is null; with no `agentLog` flag it is null.
  - Template/lang check (follow how `ai-action-log-app.test.mjs` or `ai-log-tab-css.test.mjs` reads the template and `lang/en.json` as text): the template contains `{{#if candidateStageSummary}}` and the localize key; `lang/en.json` has `PF2EDC.AiActionLog.CandidateStageFallbacks` containing both `{n}` and `{m}`.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/ai-action-log-core.test.mjs tests/ai-action-log-app.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement.** In `templates/ai-action-log.hbs`, directly above `<header class="pf2edc-ai-action-log-filters">` and after the `truncated` notice, add `{{#if candidateStageSummary}}<p class="pf2edc-ai-action-log-notice">{{localize "PF2EDC.AiActionLog.CandidateStageFallbacks" n=candidateStageSummary.fallbacks m=candidateStageSummary.turns}}</p>{{/if}}` (reuses the existing notice class, so no CSS change). In `lang/en.json` add `"PF2EDC.AiActionLog.CandidateStageFallbacks": "Candidate stage fell back on {n} of {m} turns"`. Singular wording is not special-cased ("1 of 1 turns" is accepted).

- [ ] **Step 4: Run to verify pass, then the surrounding suites**

Run: `npx vitest run tests/ai-action-log-view.test.mjs tests/ai-action-log-core.test.mjs tests/ai-action-log-app.test.mjs tests/ai-action-log-tab.test.mjs tests/ai-log-tab-css.test.mjs`
Expected: PASS.

- [ ] **Step 5: Version bump and commit.** Runtime change, so bump the `module.json` patch version: `git fetch origin` first, read `origin/main`'s version, add one, never reuse. Open the PR with "Refs #1233" in the body and merge with an explicit `--subject/--body`. The line is player-invisible and the header is visible without a live playtest of anything new, so the ticket closes by hand after merge (no `verification`); optionally confirm live that a fallback turn shows the line in the sidebar tab.

```bash
git add module.json templates/ai-action-log.hbs lang/en.json tests
git commit -m "feat: GM header line for candidate-stage fallback count (Refs #1233)"
```
