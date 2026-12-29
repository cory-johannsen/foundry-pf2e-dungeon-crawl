# Water Landing: No Intentional-Dive Path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record that the module needs no intentional-dive path (Player Core, "Falling": 20 ft shorter into water, 30 if the creature intentionally dove) and pin it, so a future voluntary-descent action cannot slip in a 30 ft figure unspecced.

**Architecture:** One new test, one comment tweak and one doc sentence. No runtime change.

**Tech Stack:** vitest, a source scan like `tests/strike-damage-guard.test.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-29-water-landing-no-dive-design.md` (#4238, PR #4241).

## Global Constraints

- No `scripts/` behaviour change. `WATER_SOFT_LANDING_FEET` stays 20; `softLandingReduction(kinds)` keeps its one parameter and returns 0 or 20 only.
- The named future extension (a `dove: true` argument giving 30, up to the water depth, every water Region counting as at least 30 ft deep for a dive) is documented, not coded.
- Finding 5 of the spec (the forced-move drop-off path applies Cat Fall's reduction but not the water reduction) is for the reporter, not this plan; do not fix it here and do not create a ticket (the dispatcher asks the reporter if wanted).
- Agents never bump `module.json`. `scripts/dungeon-combat.mjs` is not edited.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `softLandingReduction(kinds)` | a Set (live `terrainAt(...).kinds`) or Array; returns `WATER_SOFT_LANDING_FEET` (20) when it holds `"water"`, else 0 | `scripts/carry-landing.mjs` |
| Callers | `dungeon-strike-riders.mjs` ~695 and `flyer-fall.mjs` ~95, each `softLandingReduction(landingKinds(scene, token, elevation))` | grep on `origin/main` |

The fixtures reuse the live Set shape (`new Set(["water"])`) beside the Array shape, as `tests/carry-landing.test.mjs` does.

## Review Focus

- A new caller passing a second argument (a dive flag) fails the pin (Task 1).
- A new file calling `softLandingReduction` is noticed (Task 1: the caller list is exact).
- A `dove`/`intentionallyDove` identifier appearing in `scripts/` is noticed (Task 1).

## File Structure

- Create `tests/water-landing-no-dive.test.mjs`.
- Modify `scripts/carry-landing.mjs` (header comment only, if it needs the pointer to the test) and `docs/architecture.md` (one sentence in the carry/fall prose, next to the `carry-landing.mjs` mention).

### Task 1: The pinned test, the comment and the doc note

**Files:**
- Create: `tests/water-landing-no-dive.test.mjs`
- Modify: `scripts/carry-landing.mjs` (header comment), `docs/architecture.md`

**Interfaces:**
- Consumes: `softLandingReduction`, `WATER_SOFT_LANDING_FEET` from `scripts/carry-landing.mjs`.

- [ ] **Step 1: Write the test** `tests/water-landing-no-dive.test.mjs`:
  - `WATER_SOFT_LANDING_FEET is 20` and `softLandingReduction.length === 1` (it takes no dive argument).
  - `softLandingReduction` returns exactly 20 for a Set and an Array holding "water", and 0 for an empty Set, `["rubble"]`, `null` and a string; nothing else (a loop over those inputs asserts the result is in `[0, 20]`).
  - Source scan of `scripts/*.mjs` (readdirSync, skip comment lines): every real `softLandingReduction(` call is exactly `softLandingReduction(landingKinds(` with a single argument, and the files that contain such a call are exactly `dungeon-strike-riders.mjs` and `flyer-fall.mjs` (the carried-creature release and the flyer that loses flight; the forced-move drop-off, Called Shot's wings and Flying Strikes use no water reduction by design). The failure message says "a new fall path needs a spec: is it a voluntary descent (30 ft if the creature dove) or a forced fall (20 ft)? (#4238)".
  - No code identifier `dove`, `dived`, `intentionalDive` or `intentionallyDove` in `scripts/*.mjs` outside comments (regex over comment-stripped lines).
- [ ] **Step 2: Run:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/water-landing-no-dive.test.mjs tests/carry-landing.test.mjs`. Expected: PASS (the pin passes on today's code; to see it bite, temporarily add a second argument to one call and confirm the scan fails, then revert).
- [ ] **Step 3: Comment and doc.** In `scripts/carry-landing.mjs` extend the header bullet to say "a released creature does not dive; no module fall path lets a creature choose to jump, so 20 ft applies everywhere (pinned by `tests/water-landing-no-dive.test.mjs`, #4238); an intentional dive would carry an explicit `dove: true` for 30 ft and needs a spec". In `docs/architecture.md`, in the existing `carry-landing.mjs` prose, add one sentence with the same decision and the named extension. Do not touch the generated graph block.
- [ ] **Step 4: Run** the test again plus `tests/dungeon-strike-riders-carry-landing.test.mjs`, `tests/flyer-fall.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `test(#4238): pin the water landing at 20 ft with no dive argument`.

## Gate

- The new test and the carry/flyer landing tests pass; the scan guards pass.
- **Architecture impact:** none (a comment, one doc sentence in prose, a test); no import change, so no `GROUPS` edit.
- **Deployment impact:** none. The comment edit in `scripts/carry-landing.mjs` is not behaviour, so no world reload is needed.
- No `module.json` change and no closing keyword ("Refs #4238, stays open").

## Self-review

- **Spec coverage:** decision recorded (Step 3); pinned test naming the fall paths (Step 1); future extension named, no code (Constraints, Step 3); left out items stay out; finding 5 left to the reporter (Constraints).
- **Type consistency:** `softLandingReduction`, `WATER_SOFT_LANDING_FEET`, `landingKinds` are used as exported.
- **Proportion:** one task for a tests-and-docs spec.
