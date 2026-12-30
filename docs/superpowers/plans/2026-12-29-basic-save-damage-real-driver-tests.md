# Real-Driver Tests for the Wired Basic-Save Damage Families Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** PR #4327 (#4318) merged: it adds `docs/basic-save-damage-reaction-inventory.md` (the 38 classified callers: 28 wired, 10 `reactions: false`), `scripts/basic-save-reactions.mjs` (`offersBasicSaveReactions`) and `tests/basic-save-damage-reactions.test.mjs`, none of which is on `main` yet. The ticket carries `blocked` until #4327 is on `main`. Tests only: no behaviour change, so no `scripts/` edit at all.

**Goal:** Every wired `applyBasicSaveDamage` caller in the inventory is driven through its REAL executor with a shared harness, asserting that the damaged creature's damage reaction is offered exactly once with that attacker and target, the damage applies once with its args unchanged, and a same-side target stays plain; a mutation check per group proves the tests bite.

**Architecture:** A shared test harness `tests/helpers/basic-save-reaction-world.mjs` (an enemy attacker, a defender with an Iron Command-type NPC reactor row, spies on `resolveAllyProtection` and `applyDamage`, built on the live shapes) and three table-test files, one per group, each parametrized over its callers and each reaching its caller through the executor's own existing seam (reusing the neighbouring tests' fixtures where one exists).

**Tech Stack:** ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-basic-save-damage-real-driver-tests-design.md` (#4328, PR #4329).

## Global Constraints

- Tests and a test helper only: no change under `scripts/`, `data/` or `module.json`; a caller that cannot be driven without a code change is recorded as a gap on #4328 and left to the dispatcher (a File request), not fixed here.
- The inventory is the source of the caller list: each row marked `wire` or `wire (pass attacker)` appears in exactly one group below; the `reactions: false` rows are left out (the guard test covers them). A table-test entry names its inventory row (`file n function`); a test fails when the inventory's wired row set differs from the union of the three tables (so a new wired caller needs a driver test).
- For every wired caller the harness asserts: (1) `resolveAllyProtection` and the reaction's `applyDamageWithProtection` are asked ONCE, with the enemy attacker and the damaged target; (2) the target actor's `applyDamage` runs once with the args the plain call would carry (`damage`, `token`, `outcome`, `rollOptions` Set, `pf2edcIwr` when the caller has a bypass); (3) with a same-side target the helper is not asked and `applyDamage` runs plainly once. Emanation-style callers (group B) must show a same-side case; a caller whose only target is always an enemy (Constrict, impale) shows the opposite-side case only.
- Live shapes in every fixture (Set vs Array, id vs name uuid, unlinked tokens with a synthetic actor, `combat.combatants`, `actor.saves`, traits as the code reads them): per the project rule, at least one fixture per group carries the live shape alongside any compendium shape.
- Mutation check per group: a `describe` per group whose test, with the funnel's offer removed (the harness stubs `offersBasicSaveReactions` to false through a documented test seam, or the group test runs the executor with `reactions: false` forced via a vitest module mock of `applyBasicSaveDamage`'s options), shows the group's assertions FAIL: the test asserts that the "offer expected" check throws when the offer is suppressed, so a vacuous table test is caught. The mutation uses only test-side seams; the source is never edited.
- Local runs: targeted files only, through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) run once before pushing. Agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Combatants | `combat.combatants` array/Collection of combatants with `.id`, `.actor`, `.token` (`.x .y .width .height .disposition`), `.combat`, `isDefeated`, `getFlag` | `tests/basic-save-damage-reactions.test.mjs` (#4318) |
| Reactor row | an NPC reactor with an Iron Command-type reaction as `resolveAllyProtection` reads it (the #4236/#4263 tests' row) | `tests/damage-reactions.test.mjs`, `tests/bypass-damage-reactions.test.mjs` |
| Damage roll | `{ total, instances, formula, alter(mult) }` returning a roll (`tests/helpers/fake-damage-roll.mjs`) | helper |
| Spy seams | `setDamageReactionsCore({ resolveAllyProtection, applyDamageWithProtection })` (`damage-reactions.mjs`) | #4236 |
| Per-caller fixtures | existing helpers to reuse: `pleroma-world.mjs`, `wall-of-fire-fixture.mjs`, `diabolic-impalement-world.mjs`, `blast-reaction-fixture.mjs`, `swarm-pack.mjs`, `feat-execution-fixture.mjs` | `tests/helpers/` |

## Review Focus

- A table row whose executor never reaches `applyBasicSaveDamage` in the fixture (the test would pass vacuously on `applyDamage` never being called): each row asserts `applyDamage` ran once (Tasks 2-4).
- A same-side target in an emanation damaged through the helper: the same-side case fails the test (Task 3).
- A row dropped from the inventory but still in a table, or a new wired row with no driver test: the cross-check fails (Task 1).
- A group whose mutation check does not fail when the offer is suppressed (Tasks 2-4).

## File Structure

- Create `tests/helpers/basic-save-reaction-world.mjs` (the harness).
- Create `tests/basic-save-reactions-spell-executors.test.mjs` (group A), `tests/basic-save-reactions-emanations.test.mjs` (group B), `tests/basic-save-reactions-abilities.test.mjs` (group C).
- Create `tests/basic-save-reactions-coverage.test.mjs` (the inventory cross-check).

### Task 1: The shared harness and the coverage cross-check

**Files:**
- Create: `tests/helpers/basic-save-reaction-world.mjs`, `tests/basic-save-reactions-coverage.test.mjs`

**Interfaces:**
- Produces: `makeReactionWorld({ sameSide = false, attackerType = "npc" } = {}): { combat, attacker, defender, ally, reactor, spies: { resolveAllyProtection, applyDamageWithProtection, applyDamage }, install(), uninstall(), expectOfferedOnce(), expectPlainOnce() }`; `expectOfferedOnce()` asserts the three points of the Constraints for the defender (attacker and target identity, one `applyDamage`, args keys); `expectPlainOnce()` asserts the helper was not asked and `applyDamage` ran once; `WIRED_ROWS`, parsed from the inventory table (`wire` and `wire (pass attacker)` rows as `"file n"` keys).

- [ ] **Step 1: Write the failing tests:** the harness's own sanity test (offer asserted for a direct `applyBasicSaveDamage(roll, "failure", defender, attacker)` call, plain for a same-side target, and `expectOfferedOnce` throws when the offer is suppressed); the coverage test: the set of `WIRED_ROWS` equals the union of the keys the three group tables declare (each table file exports `COVERS`, an array of `"file n"` keys); a row in the inventory with no table entry fails with its name, and a table entry for a non-wired row fails too.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/basic-save-reactions-coverage.test.mjs`. Expected: FAIL (the tables do not exist yet).
- [ ] **Step 3: Implement** the harness on the #4318 test's live-shape builders (`cbt`, `combatOf`, `actorOf`) lifted into the helper, the reactor row from the #4263 tests, and the table-key parser.
- [ ] **Step 4: Commit** `test(#4328): a shared harness for the basic-save damage reaction drivers` (the coverage test stays red until Task 4 lands the last table, or is marked `todo` per group file until its group lands; the worker picks one and states it in the PR).

### Task 2: Group A, the spell executors

**Files:**
- Create: `tests/basic-save-reactions-spell-executors.test.mjs`

- [ ] **Step 1: Write the failing tests:** one `describe.each` over the wired callers of `combat-spell-executors.mjs` rows 5-12 and 14 (`applyErosionAuraTurnStart`, `rollSharedDamageAndSaves`, `executePointAreaSave`, `executeConstrictLike`, `executeLastActionFollowUp`, `castChainSpellAndApplySaves`, `castDualAreaAndApplyMarked`, `castTargetCountSpellAndApplyMarked`, `applyNpcNearbyCreature`), `combat-strike-executors.mjs` row 2 (`applySpellshapeEffects`) and `combat-npc-abilities.mjs` rows 1-2 (`applySaveSpellOutcomeMarked`, `castAreaSpellAndApplySavesMarked`); each entry names its inventory row, builds its executor's inputs through the existing seam (the test files of those executors already show the fixture; reuse their builders, copying nothing larger than a helper call), runs the REAL executor with the harness world and calls `expectOfferedOnce()`; an area executor entry also runs a same-side target through `expectPlainOnce()`; the group exports `COVERS`. Mutation: a final test runs one entry with the offer suppressed and expects the group assertion to throw.
- [ ] **Step 2: Run to verify failure,** then **fix the TEST until the real executor is reached** (a missing fixture piece is a test fix, never a source change): `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/basic-save-reactions-spell-executors.test.mjs`. Expected: PASS once each row reaches `applyBasicSaveDamage`; a row that cannot is recorded on #4328.
- [ ] **Step 3: Commit** `test(#4328): real-driver tests for the spell-executor damage callers`.

### Task 3: Group B, emanations and auras

**Files:**
- Create: `tests/basic-save-reactions-emanations.test.mjs`

- [ ] **Step 1: Write the failing tests:** a table over `blood-engorged.mjs` 1 (`executeBloodSpray`), `conflagration-walk-feat.mjs` 1 (`runWhorl`), `mandible-frenzy.mjs` 1 (`executeCostScaledAreaSave`), `npc-aura-save.mjs` 1 (`runOne`), `pleroma-spheres.mjs` 1 (`resolveEntered`), `wall-of-fire-execute.mjs` 1 (`hurt`) and `combat-spell-executors.mjs` 1 (the psyche emanation through `setOwnEventDeps`' `applyFullDamage`): each runs the real function (Pleroma and Wall of Fire through their existing `*-world`/`*-fixture` helpers), the enemy-side target uses `expectOfferedOnce()` and EVERY emanation entry also has a same-side target that uses `expectPlainOnce()`; the Pleroma entry keeps its `skipIWR`/`iwrBypass` arg in the unchanged-args assertion. `COVERS` and a mutation test as in Task 2.
- [ ] **Step 2: Run** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/basic-save-reactions-emanations.test.mjs`. Expected: PASS (test fixes only, as above).
- [ ] **Step 3: Commit** `test(#4328): real-driver tests for the emanation and aura damage callers`.

### Task 4: Group C, creature abilities

**Files:**
- Create: `tests/basic-save-reactions-abilities.test.mjs`

- [ ] **Step 1: Write the failing tests:** a table over `diabolic-impalement.mjs` 1 (`executeDiabolicImpalement`, via `diabolic-impalement-world.mjs`), `swarming-bites.mjs` 1 and 2 (`applyDegreeResults`, `executeSwarmingBites`, via `swarm-pack.mjs`), `npc-basic-burst-execute.mjs` 1 and 2 (`executeBasicBurst` already has `npc-basic-burst-reactions.test.mjs`: reuse it by reference for row 1 with the harness assertion, and drive `applySplash` as row 2), `combat-spell-executors.mjs` 4 and 15 (`detonateBlast`, `applyAuraBasicDamage`, both already driven by the #4318 tests: assert the attacker passed is the real combatant) and `module.mjs` 1 (the lava forwarder `onCombatAutoResolved`'s `applyFire`: a CASE SHOWING IT STAYS PLAIN: its one caller passes `reactions: false` and a null attacker, so `expectPlainOnce()` with the helper never asked). `COVERS` and a mutation test as in Task 2.
- [ ] **Step 2: Run** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/basic-save-reactions-abilities.test.mjs tests/basic-save-reactions-coverage.test.mjs`. Expected: PASS, with the coverage test now green (all three tables present).
- [ ] **Step 3: Run** the three group files, the coverage test, `tests/basic-save-damage-reactions.test.mjs`, `tests/damage-reaction-sites-guard.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 4: Commit** `test(#4328): real-driver tests for the creature-ability damage callers`.

## Gate

- All the test files above pass; no file under `scripts/`, `data/` or `module.json` changed (`git diff --stat origin/main` shows only `tests/`).
- **Architecture impact:** none.
- **Deployment impact:** tests only; no world reload.
- No closing keyword ("Refs #4328, stays open"). Tests and docs only, so no version is assigned.
- No live check: this ticket is test coverage; the live behaviour is #4318's own check.

## Self-review

- **Spec coverage:** the shared harness with the three assertions and live shapes (Constraints, Task 1); group A including `applySpellshapeEffects` and the two npc-abilities callers (Task 2); group B with the same-side case for emanations (Task 3); group C with the lava forwarder staying plain (Task 4); a mutation check per group (Constraints, Tasks 2-4); the `reactions: false` callers left out (Constraints); the inventory as the single source with a cross-check (Task 1).
- **Decisions beyond the spec:** the inventory-versus-tables cross-check test; the mutation check uses only test-side seams; rows already driven by #4318's own tests are reused by reference rather than duplicated; a caller that cannot be driven is a recorded gap, not a source change.
- **Type consistency:** `makeReactionWorld`, `expectOfferedOnce`, `expectPlainOnce`, `WIRED_ROWS`, `COVERS` named the same throughout.
- **Proportion:** four tasks (harness, then one per group).
