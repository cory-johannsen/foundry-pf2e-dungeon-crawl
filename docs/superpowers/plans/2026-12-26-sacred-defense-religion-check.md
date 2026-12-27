# Sacred Defense Religion Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sacred Defense becomes a one-action Religion `skillCheck` then `applyEffect` sequence: the degree maps to the effect's picks, a critical failure locks the feat for a day, and the DC (30 or 40) is chosen by expected temporary HP.

**Architecture:** A new pure leaf `scripts/sacred-defense.mjs` (`sacredDefenseDc(religionMod, rank)`). The sequence runs on `scripts/feat-action-sequences.mjs` (`STEP_KINDS` :23; `checkStep` ~138; `runSequence` :424, results handed along in `state`) via an override row in `scripts/feat-action-overrides.mjs` (`{ shape: "sequence", params, verifiedText, reviewer }`, `FEAT_ACTION_OVERRIDES` :134). `effect-sacred-defense` is created with its picks baked in (`applyChoice`, ordered pick list, #3359; #991).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-sacred-defense-religion-check-design.md` (Refs #3338, #3214, #991, #3359).

**Depends on:** nothing unmerged. Touches the same `validateSequence`/`checkStep` seam as #3163 and #3318 (plans merged): rebase on landing order.

## Global Constraints

- **Text (pf2e 8.7.2):** Sacred Defense (skill feat 7, 1 action, once per hour): "Attempt a Religion check [DC 30]. If you have legendary proficiency in Religion, you can instead attempt a DC 40 check to increase the temporary Hit Points you gain on a successful check to 15 (25 on a critical success). Critical Success: 10 temporary Hit Points, lost after 1 minute. Success: 5, lost after 1 minute. Critical Failure: Your deity withholds their blessing. You cannot attempt to call to your deity again for 1 day."
- **Effect:** `effect-sacred-defense`: two ChoiceSets plus `TempHP` `ceil(dc * degree) * 5`; `dc` is `1` (DC 30) or `3` (DC 40, Religion rank 4 only); `degree` is `1` (success) or `1.5` (critical success): 5 and 10 at DC 30, 15 and 25 at DC 40. A failure applies nothing. Both picks derive from the roll (a free pick would grant unearned temporary HP).
- **Sequence:** step 1 `skillCheck` Religion against the chosen DC, returning the degree; step 2 `applyEffect` with a `fromDegree` mapping (success `{dc, degree: 1}`, critical success `{dc, degree: 1.5}`, failure nothing), the `dc` pick being the one chosen for step 1. **Today's step kinds cannot do this** (found in the code): `applyEffect` takes only `conditions`/`durationSeconds`/`approximate` (:~187) and `skillCheck` is built around a target (`against: "perceptionDC" | "dc"`, `rangeFeet`); the plan adds a self-target Religion check form and an `applyEffectItem { effect, fromDegree }` step (or an `effect` field on `applyEffect`; Task 1 chooses the smaller seam), both validated by `checkStep`.
- **Critical failure lock:** a one-day lock on the feat's frequency record (the module's `frequencySpendUpdate` machinery; Task 1 confirms how a one-day lock is recorded), so the feat is not offered again until then.
- **DC choice:** `sacredDefenseDc(religionMod, rank)`: rank under 4 gives 30; at legendary the DC with the higher expected temporary HP over the d20 distribution (5 and 10 at 30; 15 and 25 at 40). Specifier's calls, flagged for the owner: DC 40 chosen only for expected temp HP, not risk (the critical-failure lock is not weighed); the effect also ends with the combat (`endsWithCombat`) besides its 1-minute duration.
- **Ratchet:** the `sacred-defense` row (`tests/fixtures/stance-choice-review.json` ~298, `OFF_ACTION_FEATS`, `OFF_REASONS` in the test; `choice-effects-audit.json` ~8888, `self-effect-audit-snapshot.json` ~825, `tracker-library-vicious-swing-absent.json` ~134 if it lists routes) moves off `off`.
- **Left out:** other feats whose effect takes a check result (the reporter is asked only when the dispatcher says). `dungeon-combat.mjs` is frozen (#2388): not edited unless the sequence step dispatch must be (one line; source-pin tests then). Agents never bump `module.json`. Architecture impact: new leaf; refresh `docs/architecture.md`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Religion | `actor.skills.religion` with `rank` (0-4) and `mod` | Task 1 |
| sequence state | `runSequence`'s per-run `state` object passed to each step executor | feat-action-sequences.mjs:~447 |
| frequency record | the module's per-feat frequency flag (`frequencySpendUpdate`) | Task 1 |
| effect picks | ordered pick list `[dc, degree]` baked via `applyChoice` | feat-effect-choices.mjs:603 |

## Review Focus

- Success at DC 30 gives 5 temp HP, critical success 10, failure none; legendary at DC 40 gives 15 and 25.
- A critical failure leaves the feat locked for a day and it is not offered next turn; a plain failure does not lock it.
- The DC choice flips with the modifier; below legendary it is always 30.
- Existing sequences validate and run unchanged; the temp HP does not stack with a higher existing amount (system rule).

## File Structure

- Create `scripts/sacred-defense.mjs`, `tests/sacred-defense.test.mjs`.
- Modify `scripts/feat-action-sequences.mjs` (the two step forms and `checkStep`/`runSequence` wiring), `scripts/feat-action-overrides.mjs` (the row), the ratchet fixtures and constants, `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm the `skillCheck` step can return the degree to the next step through `state` and can roll a self-targeted Religion check against a fixed DC; how a one-day lock is recorded on a frequency; the Religion rank in the live shape (`actor.skills.religion.rank`); how the effect's ChoiceSet values are stored (`rulesSelections`) for `applyChoice`; decide the smaller seam for the effect step.

### Task 2: The leaf and the sequence

**Files:** create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `sacredDefenseDc(religionMod: number, rank: number): 30 | 40`; step form `applyEffectItem { effect: "effect-sacred-defense", fromDegree: { success: {...}, criticalSuccess: {...} } }`; lock on critical failure.

- [ ] **Step 1: Write the failing tests** (a live character with a real Religion skill, trained and legendary, and a real effect item): the Review Focus lines; `sacredDefenseDc` unit cases around the expected-value crossover; `validateSequence` accepts and rejects the new forms.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/sacred-defense.test.mjs tests/stance-choice-review.test.mjs` (plus `grep -ln "feat-action-sequences\|runSequence" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the step forms, the override row, the frequency lock and the fixture and constant updates.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch trained and a scratch legendary character use Sacred Defense (forced degrees): temp HP 5/10 and 15/25, and a forced critical failure locks the feat.
- [ ] **Step 7: Commit** `git commit -m "feat(#3338): Sacred Defense as a Religion check sequence"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the leaf and DC choice (Task 2); the sequence and degree mapping (Task 2); the critical-failure lock (Task 2); named calls; the five spec tests (Task 2); Task 1's reads.
- Found beyond the spec: the existing `applyEffect` step takes conditions only and `skillCheck` is target-oriented, so the spec's "skillCheck then applyEffect with fromDegree" needs new step forms in the validator and runner, not config; shares `checkStep` with #3163 and #3318.
- Left to code reads at implementation: Task 1's degree handoff, lock and rank shape.
- Types: `sacredDefenseDc`, `applyEffectItem`, `fromDegree` named the same in every task.
