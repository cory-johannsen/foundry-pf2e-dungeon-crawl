# Damage Types Taken and Null Field Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the damage types an actor takes (world time, one-minute window) at the module's `applyDamage` wrapper, add an "overflowing" check through #3315's `hasEffect` predicate, and move Null Field from `off` to `allow`, its choice list narrowed to the energy types actually taken.

**Architecture:** A new pure leaf `scripts/damage-types-taken.mjs` (`recordDamageTypes`, `energyTypesTakenWithin`) keeps `flags.pf2e-dungeon-crawl.damageTypesTaken = [{ type, at }]`. The `applyDamage` wrapper in `scripts/reaction-intercept.mjs` (~635-720; #979/#1052/#3329) calls it when applied damage is positive, using `damageRollTypes(roll)` (`scripts/combat-primitives.mjs:1123`). The #2833 record (`scripts/damage-taken-record.mjs`, flag `tookDamage`) is untouched. Null Field's requirement is `hasEffect: overflowing` plus a new `energyDamageTakenLastMinute` predicate; the offer's choices narrow at offer time.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-damage-types-taken-null-field-design.md` (Refs #3317, #3210, #3211, #3212, #3315, #2833).

**Depends on:** #3315 (the `hasEffect` predicate, `REVIEWED_EFFECT_NAMES` in `marked-target-requirements.mjs`, plan PR #3953; code not merged). The ticket also carries `blocked` until #3315's code merges.

## Global Constraints

- **Text (pf2e 8.7.2):** Null Field (Living Nexus, 1 action, concentrate): "Requirements: You are overflowing and have taken energy damage within the last minute. ... Choose one type of energy damage you have taken within the last minute. You gain resistance to that energy type equal to half your level for 1 minute." `effect-null-field` lists eight energy types (acid, cold, electricity, fire, force, sonic, vitality, void) and a `Resistance` of `floor(@actor.level/2)`.
- **Record:** entries `{ type, at }`; one per damage type of the roll when the applied damage is positive; pruned of entries older than 60 s on every write; the clock is world time (`game.time.worldTime`, read by the wrapper and passed in, so the leaf has no `game` read), 60 seconds, so combat and out-of-combat time agree. Energy only: `energyTypesTakenWithin(actor, now, windowMs)` returns the intersection with the eight types; physical damage never qualifies.
- **Recorded damage:** only applied amounts above 0 count (damage fully absorbed by resistance or immunity is not recorded; a hit that only reduces temporary HP does count, as in #2833). Persistent damage ticks also pass through `applyDamage` and are recorded the same way (Task 1 checks it). Named limits (as #2833): damage taken before the module loaded, a direct HP edit with no roll, and the module's own direct HP writes unless routed through the recorder.
- **Overflowing:** an own-effect check via `hasEffect` with the effect `effect-overflowing`'s slug added to the reviewed names list of #3315; the live slug is confirmed by Task 1.
- **Null Field row:** allow-list the eight types; at offer time keep only the recorded types; requirement predicates `hasEffect` (overflowing) and `energyDamageTakenLastMinute` (a sheet predicate, in `SHEET_REQUIREMENT_TYPES`), both before the feat is offered. The `null-field` row in `tests/fixtures/stance-choice-review.json` (~210) and the constants of `tests/stance-choice-review.test.mjs` (`OFF_ACTION_FEATS`, `OFF_REASONS["null-field"]`) move from `off` to `allow`.
- **Frozen/shared:** `dungeon-combat.mjs` is frozen (#2388): not edited. `reaction-intercept.mjs` takes one call line. A direct HP flag clear on an unlinked token's synthetic actor uses the empty-form write, never `actor.unsetFlag`; the flag write goes through `actor.setFlag`/update only on a real or synthetic actor with the live-shape guard of `damage-taken-record.mjs`. New `module.mjs` lines (none expected) obey the module-load test. Agents never bump `module.json`. The spec's applied-amount-only reading is the specifier's call, flagged for the owner.
- Architecture impact: new leaf imported by `reaction-intercept.mjs`; refresh `docs/architecture.md`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| damage roll types | `damageRollTypes(roll)`: type names from the roll's instances (not names in the `applyDamage` args) | Task 1 |
| flag | `flags.pf2e-dungeon-crawl.damageTypesTaken`: array of `{ type: string, at: number }` (an ForcedDeletion operator may appear in update diffs; v14) | damage-taken-record.mjs; reference_v14_unsetflag_forceddeletion |
| applied amount | the wrapper's applied total from `calculateHealthDelta().totalApplied` (> 0) | damage-taken-record.mjs header |
| overflowing | an effect item in `itemTypes.effect` with the `effect-overflowing` slug | Task 1 |

## Review Focus

- A fire-and-slashing hit records both; only fire counts for the energy check; a 61-second-old entry is pruned; a fully resisted hit records nothing.
- Null Field is offered with overflowing and a recorded energy hit, refused without either; the choice list narrows to the recorded types.
- Persistent damage ticks record once each; healing records nothing; an unlinked token's synthetic actor does not throw or write to the wrong actor.
- #2833's `tookDamage` behaviour is unchanged.

## File Structure

- Create `scripts/damage-types-taken.mjs`, `tests/damage-types-taken.test.mjs`.
- Modify `scripts/reaction-intercept.mjs` (one call), `scripts/marked-target-requirements.mjs`, `scripts/combat-leaves-3.mjs`, `scripts/feat-action-shapes.mjs` (`energyDamageTakenLastMinute`), `scripts/feat-effect-choices.mjs` (the allow-list and the offer-time narrowing), `tests/fixtures/stance-choice-review.json`, `tests/stance-choice-review.test.mjs`, `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm that `applyDamage` hands the wrapper the roll's damage types in the live shape (instances, not names) and where the applied total is available; confirm `effect-overflowing`'s live slug and that #3315's code has merged; confirm a persistent tick reaches the wrapper; find where `legalChoices` narrowing hooks (`feat-effect-choices.mjs:453`, `restrictChoices` :261) so the recorded types can restrict the list.

### Task 2: The record leaf and wrapper call

**Files:** create the leaf and test; modify `reaction-intercept.mjs`.

**Interfaces:**
- Produces: `recordDamageTypes(actor, types: string[], now: number): Promise<void>`; `energyTypesTakenWithin(actor, now: number, windowMs?: number): string[]` (default 60000, the eight energy types only); `NULL_FIELD_TYPES`.

- [ ] **Step 1: Write the failing tests** (a live character, a real `applyDamage` call through the wrapper with a fire-and-slashing roll, a time source): each type recorded with its time; only fire counts for the energy check; a 61-second-old entry pruned; a fully resisted hit records nothing; healing records nothing; a synthetic actor works.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/damage-types-taken.test.mjs` (plus the wrapper tests: `grep -ln "reaction-intercept\|damage-taken-record" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and the single wrapper call (after the applied total is known, positive only).
- [ ] **Step 4: Run to verify pass:** the same files and `tests/damage-taken-direct-writes.test.mjs`. Expected: PASS.

### Task 3: The Null Field offer

**Files:** modify the files above.

- [ ] **Step 1: Write the failing tests:** the Null Field row is offered with overflowing and a recorded energy hit and refused without either; the choice list narrows to the recorded types; the ratchet row moves `off` to `allow` with the eight types; `energyDamageTakenLastMinute` parses/evaluates (closed-world: no actor false).
- [ ] **Step 2: Run to verify failure** (the same pattern plus `tests/stance-choice-review.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the predicate, the reviewed overflowing name, the allow-list entry with offer-time narrowing, and the fixture and test constants.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf, importer, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch character with Null Field, the overflowing effect, takes fire damage: Null Field offered with only fire; after 60 s of world time it is refused.
- [ ] **Step 7: Commit** `git commit -m "feat(#3317): record damage types taken; offer Null Field"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`. Worker starts only after #3315's code merges.

## Self-review

- Spec coverage: the leaf and flag (Task 2); the wrapper write, positive only, pruned (Task 2); world-time clock (Task 2); energy-only (Task 2); the Null Field row, predicates and narrowing (Task 3); named limits; Task 1's reads; the spec's six tests (Tasks 2-3).
- Found beyond the spec: the spec's hasEffect needs #3315's code, so this ticket is `blocked`; the overflowing slug must join #3315's reviewed list; the narrowing needs a hook in the choice-list path found by Task 1.
- Left to code reads at implementation: Task 1's roll-type shape, applied-total location and the narrowing hook.
- Types: `recordDamageTypes`, `energyTypesTakenWithin`, `NULL_FIELD_TYPES`, `energyDamageTakenLastMinute` named the same in every task.
