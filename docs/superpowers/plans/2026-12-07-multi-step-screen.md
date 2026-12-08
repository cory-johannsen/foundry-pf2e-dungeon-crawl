# multiStep Gap Screen: Per-Ability Annotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the #1588 screen in the #1024 golden audit: each of the 12 `multiStep` abilities names its owning capability ticket (#1687, #1590, #1701, #1743, #1744) or, for Self-Repair on Aethusa's Prison, a never-offered reason, with a coverage test. No offered count or `MIN_OFFERED_COUNT` change.

**Architecture:** Data-only extension of the existing mechanism in `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`, `SCREENED_SHAPES`, `isOwned`, multi-owner arrays from #1587): add `"multiStep"` to `SCREENED_SHAPES`, the entries below to `SCREEN_ABILITY_TICKETS`, and regenerate the golden.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-multi-step-screen-design.md`

## Global Constraints

- #1584, #1585, #1586 and #1587's plans must be merged AND implemented on `origin/main` (`SCREENED_SHAPES` already lists `conditionalRider`, `isOwned` and array owners exist). If not, stop and report on #1588; do not reimplement them. Never run in parallel with any ticket that regenerates `tests/fixtures/npc-self-ability-audit.json`; rebase and regenerate, never hand-merge the golden.
- Map is keyed by ability NAME across shapes. Entries (ability strings exactly as in the golden; 12 abilities, 17 rows):
  - `"Feed on Sorrow"`: 1687. `"Word of Advice"`: 1590. `"Words of Encouragement"`: 1590. `"Consume Soul"`: 1701.
  - `"Ectoplasmic Form"`: 1743. `"Ride the Moonbeams"`: 1743.
  - `"Swig"`: 1744. `"Unbelievable Connection"`: 1744. `"Drain Light"`: 1744. `"Wallow"`: 1744. `"Jury-Rig"`: 1744.
  - `"Self-Repair"`: `{ neverOffered: "a hazard routine, not an NPC action: Aethusa's Prison heals, then the hazard deactivates and resets" }`.
- "Self-Repair" is also an ability name on the golem and sentinel creatures, whose rows are already offered (they carry a `family`). `buildAudit` only maps remainder (non-family) rows, so the entry applies only to the Aethusa's Prison gap row; the test must assert the offered Self-Repair rows are unchanged (still have their `family` and `summary`) and that the ratchet still passes.
- No ability here has two owners, so no array entries are needed; the existing array support is untouched.
- `shapeTickets.multiStep` stays 1588 (tracker).
- Test/tool-fixture only: no `scripts/` change, no offered-count change, `MIN_OFFERED_COUNT` stays 97. The regenerated golden changes ONLY by the new `abilityTickets` entries and the per-entry `ticket`/`neverOffered` fields of these 12 abilities; every `rows` entry and count is unchanged (verify by diff).
- Regenerate with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: none. Deployment impact: none. The worker leaves #1588 OPEN as a tracker: merge with explicit `--subject/--body` using only "Refs #1588" (no close/fix/resolve words before an issue number, even negated); remove `in progress`/`claimed`; comment pointing at #1743 and #1744. #1743 and #1744 need their own specs and are not part of this plan.

## Review Focus

- A `multiStep` ability with neither an owner nor a reason fails the coverage test (Task 1).
- The offered golem and sentinel Self-Repair rows are unchanged (Task 1 test).
- The golden diff is only the 12 annotations (Task 1 verification).
- #1584 to #1587 annotations are untouched (Task 1 test).

---

### Task 1: Annotate the 12 abilities

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREENED_SHAPES` gains `"multiStep"`; `SCREEN_ABILITY_TICKETS` gains the 11 owner entries and the Self-Repair reason), `tests/npc-self-parse-coverage.test.mjs`, `tests/npc-self-audit.test.mjs` (only if its screened-shape assertions enumerate shapes), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `module.json`

**Interfaces:** Consumes the existing `buildAudit(rows, tickets, abilityTickets)`, `SCREENED_SHAPES`, `isOwned`.

- [ ] **Step 1: Write failing tests**: every `multiStep` ability in the golden is owned (fails today); spot checks Feed on Sorrow 1687, Word of Advice 1590, Consume Soul 1701, Ectoplasmic Form 1743, Swig 1744, Jury-Rig 1744; the Self-Repair gap row has `neverOffered` and no ticket; the golem/sentinel Self-Repair rows still carry `family`; `characterLinkedEffect`, `statefulResource`, `requirementPredicate` and `conditionalRider` annotations unchanged; `buildAudit(liveRows, golden.shapeTickets, golden.abilityTickets)` equals `golden`.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the data and regenerate the golden; diff it (only the allowed changes).
- [ ] **Step 4: Run** `npx vitest run tests/npc-self*.test.mjs` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Commit** `git add tools tests module.json && git commit -m "#1588: per-ability owners and Self-Repair reason in the self-parse audit"`

### Planner decisions (spec was silent)

- The Self-Repair never-offered reason text is the one above (the spec gives only its substance).
- Spec says Swig has 2 rows; the golden has 1 `multiStep` row for it (the other is under another shape or family); the map is by name, so this changes nothing, and the test asserts presence of an owner, not row counts.
- No live playtest; #1588 stays open as a tracker with no lifecycle label after merge.
