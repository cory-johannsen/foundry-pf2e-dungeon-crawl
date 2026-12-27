# Furious Finish and Rage Rounds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Furious Finish is offered as a one-action strike sequence whose damage bonus is read from the live Rage effect (no tracking), and which ends Rage and applies Fatigued until rest after the Strike.

**Architecture:** A new pure leaf `scripts/rage-rounds.mjs` (`rageRoundsRemaining(actor)`) reads `effect-rage`'s `remainingDuration.remaining` (seconds). The feat runs on the existing sequence machinery (`scripts/feat-action-sequences.mjs`; `STEP_KINDS` at :23 today are `stride, skillCheck, strike, save, applyEffect`): apply the Furious Finish effect with the computed value, Strike, then two new closed after-steps (end Rage; apply Fatigued until rest), and remove the Furious Finish effect.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-furious-finish-rage-rounds-design.md` (Refs #3318, #3210, #3211, #3212, #3163).

**Depends on:** shares the `strike` step fields and `validateSequence` seam with #3163 (plan merged; code not necessarily). Not a hard dependency; rebase.

## Global Constraints

- **Text (pf2e 8.7.2):** Furious Finish (barbarian 2, 1 action, rage): "Make a Strike. If it hits, you gain a circumstance bonus to damage equal to the number of rounds remaining in your Rage (maximum 10). After this Strike, your Rage immediately ends, and you are fatigued until you rest for at least 10 minutes." `effect-furious-finish` is a ChoiceSet 1 to 10 plus a circumstance `FlatModifier` on `strike-damage` predicated on `self:effect:rage`, unlimited duration, no rule that ends Rage or applies Fatigued.
- **Value:** `rageRoundsRemaining(actor)` = `clamp(ceil(remaining / 6), 1, 10)` from the live Rage effect's `remainingDuration.remaining` (seconds; a round is 6 s, counting the current round: the specifier's call, flagged for the owner). No Rage effect, or an unlimited or unreadable duration, gives `null` and the feat is not offered. No new store.
- **Offer:** the choice narrows to that one value at offer time (as #3317's Null Field narrows); gates: the Rage effect present (`requiresRaging`, `character-reaction-feats.mjs:115`/`actorIsRaging`), a usable Strike, a readable remaining time.
- **After the Strike:** Rage ends and Fatigued applies whether or not the Strike hits ("after this Strike"); the bonus applies only on a hit (the damage roll happens only on a hit). The Furious Finish effect is removed after the Strike (its unlimited duration would otherwise be live at the next Rage). Fatigued "until rest" uses the module's existing until-rest handling (Task 1 finds which; `until-healed.mjs` is until-healed, not rest).
- **Ratchet:** the `furious-finish` row (`tests/fixtures/stance-choice-review.json` ~147; `OFF_ACTION_FEATS`, `OFF_REASONS` in `tests/stance-choice-review.test.mjs`; `choice-effects-audit.json` ~4995, `self-effect-audit-snapshot.json` ~180) moves from `off` to the new route.
- **Left out:** Rage ending early (unconsciousness, encounter end): the module ends the Rage effect itself and this only reads it. `dungeon-combat.mjs` is frozen (#2388): not edited unless the sequence executor's step dispatch lives there (then one line; run the source-pin tests). Agents never bump `module.json`.
- Architecture impact: new leaf, refresh `docs/architecture.md`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Rage effect | an item in `actor.itemTypes.effect`, slug `effect-rage`; `remainingDuration.remaining` seconds (derived, Infinity or null if unlimited) | npc-dispel.mjs:35; Task 1 |
| sequence descriptor | `params` validated by `validateSequence` with `STEP_KINDS` | feat-action-sequences.mjs:221 |
| Fatigued | a condition item; "until rest" mechanism per Task 1 | Task 1 |

## Review Focus

- 60 s left gives 10, 25 s gives 5, 6 s gives 1; 0, no Rage or an unlimited duration gives `null` (not offered).
- After the Strike, Rage, the Furious Finish effect are gone and Fatigued is present on a hit AND a miss; a Strike that cannot be made leaves Rage intact.
- The bonus is applied only on a hit; a second Furious Finish in the same Rage is not offered (Rage is gone).
- Existing sequences (#3163 fields) validate and run unchanged.

## File Structure

- Create `scripts/rage-rounds.mjs`, `tests/rage-rounds.test.mjs`.
- Modify `scripts/feat-action-sequences.mjs` (two after-step kinds in `STEP_KINDS`/`validateSequence`/`runSequence`), the feat row/allow-list entry and offer-time narrowing (`scripts/feat-effect-choices.mjs` and the sequence route; Task 1 names them), the ratchet fixtures and constants above, `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Check `remainingDuration` is live for a turn-start-expiring effect inside a real combat (value in seconds, read-only live query); find the module's existing "until rest" mechanism for Fatigued (grep `rest` in `scripts/` and effect sources); read `runSequence` (:424) and `validateSequence` to decide how the two after-steps (`endEffect`, `applyConditionUntilRest`) and the effect removal are expressed, and how a sequence feat is registered.

### Task 2: The leaf and the sequence

**Files:** create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `rageRoundsRemaining(actor): number | null`; after-step kinds `endEffect { slug }` and `applyConditionUntilRest { slug }` in `STEP_KINDS`.

- [ ] **Step 1: Write the failing tests** (a live barbarian with a real Rage effect item and `remainingDuration` in a live combat): 60/25/6/0/no-Rage values; offered only while raging, choice narrowed to the live value; after the Strike Rage and the Furious Finish effect are gone and Fatigued is present, on a hit and on a miss; the ratchet row moves off the `off` route; `validateSequence` accepts and rejects the new steps.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/rage-rounds.test.mjs tests/stance-choice-review.test.mjs` (plus `grep -ln "feat-action-sequences\|runSequence" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the two after-steps, the feat's sequence descriptor and the fixture and constant updates.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch raging barbarian mid-Rage uses Furious Finish: damage bonus equals rounds left, Rage ends, Fatigued present; repeat with a forced miss.
- [ ] **Step 7: Commit** `git commit -m "feat(#3318): Furious Finish from the live Rage effect"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the value leaf (Task 2); narrowed choice (Task 2); the sequence with after-steps, effect removal and miss behaviour (Task 2); gates (Task 2); until-rest Fatigued (Task 1 finds, Task 2 applies); the four spec tests (Task 2); Task 1's duration check.
- Found beyond the spec: `STEP_KINDS` has no after-step kinds today, so "two closed after-steps" are two new step kinds in the validator and runner, not config; the module has no known until-rest mechanism (`until-healed.mjs` is a different one), so Task 1 must find or the worker adds the smallest one and notes it.
- Left to code reads at implementation: Task 1's live duration and rest mechanism.
- Types: `rageRoundsRemaining`, `endEffect`, `applyConditionUntilRest` named the same in every task.
