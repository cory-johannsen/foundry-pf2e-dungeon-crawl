# Check Family: Recall Knowledge, Step, and Crit-Ended Marks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the reviewed NPC check table (`data/npc-check-abilities.json`, `scripts/npc-check-abilities.mjs`) so four abilities leave `LEFT_OUT`: Sage's Analysis (#3266, a Recall Knowledge check), Accelerating Inquest (#3267, a Step outcome), and Conduct the Experiment and Medical Malpractice (#3268, marks that end on a critical hit with a once-per-creature-per-day limit).

**Architecture:** #3266 adds a check kind `recallKnowledge: { skills }` over the existing `runRecallKnowledge` (`combat-leaves.mjs`; the system fills the DC from the target's `identificationDCs`). #3267 adds an outcome kind `step: { feet: 5 }` executed by a new `scripts/npc-step.mjs`. #3268 adds a mark-entry field `endsOnCritHit` and a per-use `usedOn` record on the caster. Every entry stays hash-pinned (`descriptionHash`) and whole-or-nothing.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON tables, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-npc-check-recall-step-and-marks-design.md` (Refs #3266, #3267, #3268; all stay open as trackers).

## Global Constraints

- Refs #3266, #3267, #3268, stay open: no closing keyword anywhere.
- Rules from pf2e 8.7.2: Sage's Analysis is an arcana, nature, occultism, religion or society check against the creature's Recall Knowledge DC; on a success the Sage gains +2 circumstance to attack rolls and AC against it and 2d6 extra damage on weapon attacks for 1 minute or until it uses the ability again (a `TokenMark`, slug `sages-analysis`, linked effect). Accelerating Inquest is occultism against Will DC; on a success the raw nerve can Step and gains +2 circumstance AC against the creature until the start of its next turn. Step (`actions/basic/step`): land Speed at least 10 feet, move 5 feet, no difficult terrain, no reactions triggered. Conduct the Experiment (Fleshwarper): Medicine against Fortitude; extra 2d8 precision on melee Strikes for 1 minute or until it critically hits the creature; once per creature per day. Medical Malpractice (Surgeon): the same shape, extra 1d6 precision (2d6 on a critical success), links no effect.
- Not in this plan, stay `LEFT_OUT` with their current reasons: the 44 Hunt Prey rows and Stalk Prey (Strix Hunter), whose gap is the first-hit roll-option driver (#3352); Stalk Prey (Hungersome Wolf), an outlier. Do not touch them.
- The `LEFT_OUT` rows for the four abilities are deleted and the audit fixture and test (`tests/npc-check-abilities-audit.test.mjs`, its `row(...).missing` assertions at ~40-43) are updated in the same task.
- "The module picks the listed skill with the highest modifier": ties break by the order listed in the entry. A target with no readable `identificationDCs` makes the ability not offered (fail closed).
- If no legal Step square exists the Step is skipped and the mark still applies ("can Step").
- A different scene token of the same monster is a different individual for the daily limit; the limit is 24 hours of world time (the module has no NPC rest).
- `scripts/dungeon-combat.mjs` is frozen (#2388): no edit there beyond a one-line call site if unavoidable, followed by the source-pin tests.
- Agents never bump `module.json`.
- Architecture impact: new `scripts/npc-step.mjs` and new edges from the check family; refresh `docs/architecture.md` prose and GROUPS in the same PR with the `update-architecture-docs` skill (never the generated Mermaid block); run the cycle and export-pin guards.
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Recall DC | `target.actor.identificationDCs` (derived, on the live NPC) | not stored | Task 1 Step 1 read-only live query; `runRecallKnowledge` reads it |
| Skills | `system.skills.<slug>.base` / `.mod` (statistics; the live modifier is `actor.skills.<slug>.mod`) | `system.skills.<slug>.base` | Task 1 Step 1 |
| Target identity | the scene token's uuid (`token.document.uuid`), not the base actor's | n/a | Task 3 Step 1 |
| Daily-use record | an actor flag `usedOn` on the caster: `{ [tokenUuid]: worldTime }` | n/a | new (Task 3) |
| Marks | `TokenMark` effect items linked by slug, flags `markedBy` / `markCasterId` | effect compendium items | `createNpcMarkEffect` (`combat-leaves.mjs` ~3927) |

Fixtures give a live Sage with the five skills' real modifiers and a target whose `identificationDCs` is read live, a token with a mark that a critical hit ends, a repeated use on the same token and on a different token of the same monster, and the pack shape.

## Review Focus

- Sage's Analysis on a failure or critical failure applies nothing and a re-use replaces the old mark (never two marks); a Sage with none of the five skills trained still rolls the highest listed modifier.
- Accelerating Inquest's Step never enters difficult terrain, a wall, an occupied square or a square off the scene, and triggers no reaction; when the Speed is under 10 feet or no square is legal the mark still applies without a move.
- A critical hit by the caster on the marked creature removes the Conduct the Experiment / Medical Malpractice effect; a critical hit by anyone else, or an ordinary hit, does not.
- A second use on the same token within 24 hours of world time is not offered; the same use on another token of the same monster, or on the same token after 24 hours, is offered.
- Medical Malpractice's critical success applies 2d6 and its success 1d6, through a module-created effect (the item links none); the creature must be living (the target condition is added to the check table only if missing).

---

### Task 1 (#3266): Recall Knowledge check and Sage's Analysis

**Files:**
- Modify: `scripts/npc-check-abilities.mjs` (`check` kind `recallKnowledge` in `entryProblems` ~95-120, `LEFT_OUT` row removed, the resolver where a check kind rolls), `data/npc-check-abilities.json` (the Sage's Analysis entry), `tests/fixtures/npc-check-abilities-audit.json` if it lists the row, `docs/architecture.md` (prose and GROUPS)
- Test: `tests/npc-check-recall.test.mjs` (create), `tests/npc-check-abilities.test.mjs`, `tests/npc-check-abilities-audit.test.mjs`, `tests/npc-check-abilities-vocabulary.test.mjs`

**Interfaces:**
- Consumes: `runRecallKnowledge(actor, target, { statistic, rollOptions }) -> { rolled, outcome }` (`combat-leaves.mjs` ~4243), `createNpcMarkEffect`, the existing `mark` outcome.
- Produces: a check kind `{ kind: "recallKnowledge", skills: ["arcana","nature","occultism","religion","society"] }` (validated: a non-empty list of distinct skill slugs); `bestRecallSkill(actor, skills) -> string | null` (the listed skill with the highest live modifier, ties to list order; null when none is readable); the Sage's Analysis entry (hash-pinned, `mark` outcome on success and critical success, slug `sages-analysis`, replace-on-reuse).

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** For a zz Sage and a zz target report `target.actor.identificationDCs`, the Sage's five skill modifiers (`actor.skills`), and that `runRecallKnowledge` returns a degree against the system DC. Record in the test header. If `identificationDCs` is empty on a live NPC, stop and message the planner.
- [ ] **Step 2: Write the failing tests:** the kind validates (empty list, duplicate or unknown slug rejected); `bestRecallSkill` picks the highest modifier, breaks ties by list order, returns null for an unreadable actor; the Sage's Analysis entry loads, matches the live-shaped item by name and hash (a changed text matches nothing); success and critical success apply the mark effect, failure and critical failure apply nothing; a second use replaces the first mark; no `identificationDCs` means not offered; the audit test no longer lists the row as `LEFT_OUT`.
- [ ] **Step 3: Run** `npx vitest run tests/npc-check-recall.test.mjs tests/npc-check-abilities.test.mjs tests/npc-check-abilities-audit.test.mjs tests/npc-check-abilities-vocabulary.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** the kind, helper and entry (read how the existing `skill` and `demoralize` kinds roll and apply, and follow them); delete the stale `LEFT_OUT` row; refresh the architecture docs with the `update-architecture-docs` skill.
- [ ] **Step 5: Run** the four files, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3266): a Recall Knowledge check kind and Sage's Analysis` (Refs #3266, stays open).

### Task 2 (#3267): the Step outcome and Accelerating Inquest

**Files:**
- Create: `scripts/npc-step.mjs`
- Modify: `scripts/npc-check-abilities.mjs` (`OUTCOME_KINDS` gains `"step"`, its validation `{ feet: 5 }` and the outcome executor call; `LEFT_OUT` row removed), `data/npc-check-abilities.json` (the Accelerating Inquest entry), the audit fixture
- Test: `tests/npc-step.test.mjs` (create), `tests/npc-check-abilities.test.mjs`, `tests/npc-check-abilities-audit.test.mjs`, `tests/ally-reaction-grants.test.mjs` (unchanged unless a helper is shared)

**Interfaces:**
- Consumes: the grid pathing the move code uses; `ally-reaction-grants.mjs`'s `step` kind (STEP_FEET 5, STEP_MIN_SPEED_FEET 10, ~34-36) as the model: Step 1 decides whether to import its helper or extract it.
- Produces: `legalStepSquares(combat, combatant, scene) -> cell[]` (the adjacent squares that are free of tokens and walls, not difficult terrain, within the scene; empty when land Speed is under 10 feet); `runStep(combat, combatant, { feet }, deps) -> Promise<{ moved: boolean, to? }>` (moves one legal square toward the foe the check named, else the first legal square; no reaction triggers; never throws); the outcome kind `{ kind: "step", feet: 5 }`; the Accelerating Inquest entry (occultism vs Will, hash-pinned, success applies the +2 AC `TokenMark` until the start of its next turn and runs the Step).

- [ ] **Step 1: Read** `ally-reaction-grants.mjs`'s step implementation and decide, in the PR, whether `npc-step.mjs` imports it or both import a shared helper; do not copy the logic.
- [ ] **Step 2: Write the failing tests:** `legalStepSquares` excludes occupied, wall, difficult-terrain and off-scene squares and returns none under 10 feet of land Speed; `runStep` moves exactly one square (5 feet) and fires no reaction deps; no legal square gives `{ moved: false }` and the mark still applies; the kind validates (`feet` must be 5); the entry loads, matches by name and hash, success applies mark plus Step, failure nothing.
- [ ] **Step 3: Run** the four files. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** `npc-step.mjs`, the outcome kind and the entry; delete the stale `LEFT_OUT` row; refresh architecture docs for the new module's edges.
- [ ] **Step 5: Run** the four files, the cycle and export-pin guards and the scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3267): a Step outcome kind and Accelerating Inquest` (Refs #3267, stays open).

### Task 3 (#3268): marks that end on a critical hit, with a daily limit

**Files:**
- Modify: `scripts/npc-check-abilities.mjs` (the `mark` outcome accepts `endsOnCritHit: true` and the entry accepts `oncePerCreaturePerDay: true`; the executor writes and reads the `usedOn` record; target condition `living` added to the check table only if missing), the strike-hit path that can see a critical hit by the caster (find the existing mark-removal seam, `markEffectsToRemove` in `npc-marked-target.mjs` ~248 and the lifecycle test `dungeon-combat-marked-target-lifecycle.test.mjs`; add the one-line call to remove an `endsOnCritHit` mark when the caster critically hits the marked creature), `data/npc-check-abilities.json` (two entries), the audit fixture, `LEFT_OUT` rows removed
- Test: `tests/npc-check-marks-crit-end.test.mjs` (create), `tests/npc-check-abilities.test.mjs`, `tests/npc-check-abilities-audit.test.mjs`, `tests/dungeon-combat-marked-target-lifecycle.test.mjs`

**Interfaces:**
- Consumes: `createNpcMarkEffect(combatant, item, recipient, target, { effectUuid, markSlug, flags, ticket })`, `markEffectsToRemove(effects, abilitySlug, casterId)`, world time from `game.time.worldTime`.
- Produces: `USED_ON_FLAG = "usedOn"`; `usedRecently(actor, targetTokenUuid, now, windowSeconds = 86400) -> boolean` (true when a record for that token uuid is within the window; a record for another token, or an older one, is false); `recordUse(actor, targetTokenUuid, now) -> Promise<void>` (prunes records older than the window; never throws); `endMarkOnCritHit(combat, attacker, target, outcome) -> Promise<number>` (when `outcome` is a critical success of the caster's Strike, removes that caster's `endsOnCritHit` mark effects on the target; returns the number removed); two entries, Conduct the Experiment (Medicine vs Fortitude, 2d8 precision on melee Strikes, once per creature per day, `endsOnCritHit`) and Medical Malpractice (the same shape, module-created effect, 1d6 on success and 2d6 on critical success, `endsOnCritHit`).

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** Confirm the unlinked-token uuid (`token.document.uuid`) differs for two tokens of the same monster, and where the strike-hit path sees a critical hit by a given attacker (name the function). Record in the test header.
- [ ] **Step 2: Write the failing tests:** the two entries load with no validation problems, match by name and hash; Conduct the Experiment applies the linked effect on success and Medical Malpractice creates its own effect with 1d6 (success) and 2d6 (critical success); a repeat on the same token within 24 hours is not offered, on another token of the same monster it is, on the same token after 24 hours it is; `endMarkOnCritHit` removes the mark only for the caster's critical hit on that target (not for another attacker, an ordinary hit, a different target); the record is pruned after the window; a non-living target is not offered.
- [ ] **Step 3: Run** the four files. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** the fields, helpers, entries and the one-line removal call at the seam Step 1 names; delete the two stale `LEFT_OUT` rows.
- [ ] **Step 5: Run** the four files, every test that `readFileSync`s `dungeon-combat.mjs` if it was touched, the cycle and export-pin guards and the scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3268): marks that end on a critical hit with a daily limit` (Refs #3268, stays open).

### Gate

World reload needed (Deployment impact). The architecture-doc check from Task 1 passes. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, confirms: a zz Sage's Analysis against a zz target applies the mark on a success and replaces it on re-use; a zz raw nerve Steps one legal square on an Accelerating Inquest success and still gets the mark with no legal square; a zz Fleshwarper's mark ends on its critical hit and cannot be used again on that token for 24 world hours. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3266, #3267, #3268, stay open". The Hunt Prey and Stalk Prey rows wait on #3352 and are not filed again.

## Self-review

- Spec coverage: `recallKnowledge` kind and Sage's Analysis (Task 1), Step outcome and Accelerating Inquest (Task 2), `endsOnCritHit`, `usedOn` and the two rows (Task 3), the Hunt Prey / Stalk Prey exclusions (Global Constraints), architecture refresh (Tasks 1-2).
- The Step helper's sharing with `ally-reaction-grants.mjs` is a stated Task 2 Step 1 decision, not left implicit.
- Types: `bestRecallSkill`, `legalStepSquares`, `runStep`, `usedRecently`, `recordUse`, `endMarkOnCritHit` are each defined in the task that produces them.
