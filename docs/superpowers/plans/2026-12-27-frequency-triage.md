# Frequency Triage Ratchet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the triage of twelve feats whose pack text has a prose frequency but no `system.frequency` (6 real once-per-day feats that need a marker only when an offering route exists, 6 false positives), and pin it with a ratchet fixture and a guard test. No allow-list entries: none of the twelve can be offered today. Tests and docs only; no version bump.

**Architecture:** One fixture `tests/fixtures/frequency-triage-review.json` (twelve rows) and one test `tests/frequency-triage-review.test.mjs`. The test reads the real pack text under `~/pf2e-data` (tag `pf2e-8.7.2`), `CHOICE_EFFECT_ALLOWLIST` (`scripts/feat-effect-choices.mjs:64`, `oncePerDay` at :275 from #4034), `FEAT_ACTION_OVERRIDES` (`scripts/feat-action-overrides.mjs:192`) and `CHARACTER_REACTION_OVERRIDES` (`scripts/character-reaction-overrides.mjs:18`). Nothing under `scripts/` changes.

**Tech Stack:** vitest, ESM.

**Spec:** `docs/superpowers/specs/2026-12-27-frequency-triage-design.md` (Refs #4039, #4034).

## Global Constraints

- **Finding (pf2e 8.7.2):** the classifier `explainTargetedFeat` (`scripts/feat-action-shapes.mjs`) refuses all twelve ("outside the first-slice classes"); none is in `CHOICE_EFFECT_ALLOWLIST`, a sequence override or any other offering table. An `oncePerDay` entry for any would be dead with nothing to test it against.
- **The twelve (slug: category, quoted phrase):**
  - (b) real, needs `oncePerDay` the day it gets an offering route: `call-sprite-swarm` ("Frequency once per day"; the shape parser refuses any feat with a frequency block, `feat-action-shapes.mjs:385`); `draxie-dust` (same); `profane-bargain` ("Once per day, you can take control of the target as an activity that takes three actions"); `terrifying-countenance` ("Once per day, you can cast Mask of Terror as an innate occult spell", needs a spell-grant route too: `rules: []`); `glass-skin` ("Once per day, you can cast Mountain Resilience on yourself as an innate primal spell", same missing grant); `true-shapeshifter` ("Once per day you can cast Nature Incarnate", blocked on #3958 group B, Nature Incarnate is never offered).
  - (c) false positive: `fearsome-familiar` ("more than once per day, it dies": a penalty clause); `seal-of-the-golden-dragon` ("Once per day, if your familiar's resistance is a different damage type": a sub-clause of a reaction that is not itself daily); `high-speed-regeneration` ("Once per day, you can use it when your Hit Points would be reduced to 0 instead of the usual trigger": a variant of one trigger); `improvise-strategy` ("Once per day, if you lead a troop that has a skirmish bond": a troop-leader variant); `seasoned-command` ("Once per hour, you can Take the Lead of a troop as a free action": the same kind); `brightness-seeker` ("Once per day, you can spend 10 minutes studying your surroundings": an exploration activity the AI never uses in combat).
  - Pack paths (under `~/pf2e-data/packs/pf2e/feats/`): `ancestry/sprite/level-17/call-sprite-swarm.json`, `ancestry/sprite/level-5/draxie-dust.json`, `archetype/archfiend/level-18/profane-bargain.json`, `archetype/gray-gardener/terrifying-countenance.json`, `miscellaneous/aftermath/glass-skin.json`, `class/druid/level-20/true-shapeshifter.json`, `class/kineticist/level-6/fearsome-familiar.json`, `archetype/familiar-sage/seal-of-the-golden-dragon.json`, `miscellaneous/deviant/high-speed-regeneration.json`, `skill/level-7/improvise-strategy.json`, `skill/level-7/seasoned-command.json`, `ancestry/elf/level-9/brightness-seeker.json`.
- **No hourly record is built** (the only hourly feat, Seasoned Command, is category (c)); `dailyUseRecordUpdate` (`scripts/frequency-refill.mjs`) stays day-only. A future hourly feat needs its own record.
- **The specifier's call, flagged for the owner:** the two troop-leader feats are (c); if the troop work (`2026-12-26-leader-commands-troop-ability-design.md`) adopts them, their clause needs a record then.
- **Left out:** making any (b) feat offerable (each its own feature, no ticket; the reporter files them if the owner wants).
- The fixture names real feats and quotes pack phrases: it is a review ratchet over pack data, as the existing `tests/fixtures/*-review.json` files are. No other test or spec text uses real pack names beyond that. Agents never bump `module.json`.
- Architecture impact: none. Deployment impact: none (a fixture and a test only).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| `system.frequency` | null on these items in the pack; the day record writes an object | Task 1 |
| pack text | `system.description.value` HTML, stripped before matching | Task 1 |
| offering tables | `CHOICE_EFFECT_ALLOWLIST` (object keyed by slug), `FEAT_ACTION_OVERRIDES` and `CHARACTER_REACTION_OVERRIDES` (Maps) | Task 1 |

## Review Focus

- A pack text change that drops a quoted phrase fails the test with the slug named.
- A (b) feat gaining an offering route (allow-list key, either override Map key) without `oncePerDay` on its allow-list entry fails; a (c) feat gaining a route does not fail this test.
- A row without a category or a reason fails; an unknown category fails; a feat slug missing from the pack fails.
- The test is skipped with a clear message, not failed, when `~/pf2e-data` is absent (as the existing pack-reading review tests behave): Task 1 copies their guard.

## File Structure

- Create `tests/fixtures/frequency-triage-review.json`, `tests/frequency-triage-review.test.mjs`.
- No `scripts/` or `data/` changes. A comment on #4039 posts the triage table.

---

### Task 1: Reads (read-only)

**Files:** none.

- [ ] **Step 1:** Read a character's `system.frequency` on one of these items in the pack (null vs an object), and copy how an existing pack-reading review test (`tests/battle-form-spells-review.test.mjs` or `tests/first-attack-review.test.mjs`) locates the pack and skips without it.

### Task 2: The fixture and the guard test

**Files:** the Create list above.

**Interfaces:**
- Produces: fixture shape `{ version: 1, note, rows: [{ slug, name, category: "b" | "c", phrase, reason, pack }] }` (`pack` the path relative to the feats pack).
- Consumes: `CHOICE_EFFECT_ALLOWLIST`, `FEAT_ACTION_OVERRIDES`, `CHARACTER_REACTION_OVERRIDES`.

- [ ] **Step 1: Write the fixture** from the twelve rows in Global Constraints (name from the pack item, never typed from memory: a throwaway script reads each file's `name` and checks the quoted phrase is a substring of the stripped description).
- [ ] **Step 2: Write the failing tests** in `tests/frequency-triage-review.test.mjs`: every row has a category and a reason and its phrase is still in the pack text; no (b) slug is in any offering table without `oncePerDay`; a negative case adds a (b) slug to a copy of `CHOICE_EFFECT_ALLOWLIST` without `oncePerDay` and asserts the check function fails (the check is a pure function over a table and the rows, so the case needs no module edit).
- [ ] **Step 3: Run:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/frequency-triage-review.test.mjs tests/frequency-refill.test.mjs`. Expected: PASS (the fixture and test land together, the first run is the green run).
- [ ] **Step 4: Run the whole-`scripts/` scan guards** (`grep -ln readdirSync tests/*.test.mjs`): Expected: PASS (no `scripts/` change).
- [ ] **Step 5: Post the triage table** as a comment on #4039 (the spec's table, with the Task 1 `system.frequency` result).
- [ ] **Step 6: Commit** `git commit -m "test(#4039): frequency triage ratchet"`.

## Gate

- The new test and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** none. Architecture: none. The PR is docs/tests only (`tests/` still counts as a non-docs path: the release job versions it, no hand bump).
- No live check (no runtime change); the ticket closes on merge after the comment is posted, or goes to `verification` if the owner wants to review the table.

## Self-review

- Spec coverage: the table (Global Constraints and the #4039 comment); the ratchet and its three checks (Task 2); no hourly record; the troop call recorded; Task 1's read.
- Found beyond the spec: three offering tables, not one, so the test reads all of them; the fixture quotes real pack names by nature of a review ratchet; `tests/` is not on the docs-only list, so the merge still gets a job-assigned version (agents do not bump).
- Types: fixture field names `slug`, `category`, `phrase`, `reason`, `pack` used the same in both tasks.
