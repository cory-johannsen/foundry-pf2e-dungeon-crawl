# Hazard Capability G: Forced Actions and Dance of Death Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Dance of Death's Prelude (a creature approaching within 30 feet) and its routine (a Will DC 37 each round) set and change a per-creature dancing count, an AI creature spends its dancing actions as half-speed Strides, and a count above the actions it can use deals 10d6.

**Architecture:** A per-creature `forcedActions` flag owned by a new leaf `scripts/forced-actions.mjs`; a new `approachesWithin` hazard trigger kind resolved by a new `forcedActions` resolve kind (the Prelude, the existing `degreeSave` machinery for the save and degrees); one `save` step in the routine whose degrees adjust the count (capability B plus a count field); the AI turn code spends the count; a PC gets a card.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-hazard-forced-actions-design.md` (Refs #3450, #3251, #3028, #3480, #2311).

**Depends on:** #3480 (the troop-aware Deafened read) is a refinement only: use `actorIsDeafened` from `troop-segments.mjs`, which already exists (#3445); no block. #3447, #3448 and #3449 also add step kinds to `hazard-turn.mjs`; whichever merges second rebases.

## Global Constraints

- **Prelude (reaction):** a creature approaches within 30 feet of the orchestra; each creature that can hear it makes a Will DC 41 save (read the numbers from the item text, never from memory). Critical success unaffected; success Off-Guard, cannot use reactions, and spends **1** action a round dancing; failure as success but **2**; critical failure **3**. Then the haunt rolls initiative.
- **Routine (1 action):** each round every creature that can hear it makes Will DC 37; critical success **-1**, success no change, failure **+1**, critical failure **+2** to its dancing count (floor 0). If the count exceeds the actions it can use on its turn (3, fewer when slowed or stunned), it takes **10d6** damage (double on a critical failure of that save).
- Dancing is a move action: a Stride of up to **half its Speed**. AI: at turn start `count` actions are spent first as Strides toward the nearest foe (a specifier call: the text lets the creature choose). PC: the card shows "Dancing: N actions this round" and the GM applies it; the damage check still applies automatically.
- Hearing is the Deafened read (troop-aware via `actorIsDeafened`). The record clears when the hazard is disabled or destroyed, or at combat end. Off-Guard and cannot-use-reactions ride the same record (`markReactionUsed`, `combat-leaves.mjs:1028`).
- Frighten the Orchestra (Intimidation DC 42, three successes) and Disrupt Compulsion (Performance DC 40, twice) stay with the GM (reviewer note).
- `dungeon-combat.mjs` is frozen (#2388): only one-line call sites there if unavoidable. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard actor | `type: "hazard"`, `system.details.routine` HTML (the DC 37 round text), items `action` (Prelude, `reaction`) | pack `hazards/dance-of-death.json` | the pack, read at planning |
| forced-actions flag | `{ source: hazardTokenId, count: number, kind: "stride", fraction: 0.5 }`, module flag read with `getFlag` (v14 `unsetFlag` is a ForcedDeletion object in update diffs: never read a diff) | n/a | reference_v14_unsetflag |
| degree save | `parseDegreeSaveAction(html)` returns `{ save, dc, damage, degrees }` and requires one `@Damage`; the Prelude text has none, so the Prelude's degrees are a reviewed table, not parsed | n/a | hazard-reactions.mjs:165 |
| hearing | `actorIsDeafened(actor)` (troop-segments.mjs:342) | n/a | #3402/#3445 |

## Review Focus

- The Prelude by degree gives 0, 1, 2 or 3 dancing actions, Off-Guard and no reactions on success or worse, and nothing on a critical success.
- A Deafened creature (including a troop with a Deafened segment) is not affected and makes no save.
- The routine adjusts the count by degree (-1, 0, +1, +2) with a floor of 0.
- A count above the available actions deals 10d6 (double on that save's critical failure); a slowed or stunned creature has fewer available.
- An AI creature spends exactly `count` actions as Strides of at most half its Speed, then plays the rest of its turn; a PC gets only the card.
- The record clears on disable, destroy and combat end; a changed text disables the row.

## File Structure

- Create `scripts/forced-actions.mjs`, `tests/forced-actions.test.mjs`, `tests/hazard-forced-actions.test.mjs`.
- Modify `scripts/hazard-reactions.mjs` (kind and resolve kind), `scripts/hazard-reaction-runtime.mjs` (the Prelude), `scripts/hazard-turn.mjs` / `scripts/hazard-routine-save.mjs` (a `count` degree field), the AI turn builder in `scripts/combat-leaves*.mjs`, `data/hazard-reactions.json`, `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`, `docs/architecture.md`, GROUPS.

---

### Task 1: The forced-actions leaf

**Files:** Create `scripts/forced-actions.mjs`, `tests/forced-actions.test.mjs`.

**Interfaces:**
- Produces: `readForcedActions(actor): { source, count, kind, fraction } | null`; `setForcedActions(actor, { source, count }): Promise<void>` (floor 0; a count of 0 clears the flag); `adjustForcedActions(actor, delta, source): Promise<number>` (returns the new count, floor 0); `clearForcedActions(actor): Promise<void>`; `clearAllForcedActions(combat, source = null): Promise<void>`; `actionsAvailable(actor): number` (3 minus slowed minus stunned, floor 0; reads values through `actorConditionValue` when #3480 has merged, else the actor's own conditions); `overloadDamage(count, available, degree): { formula: "10d6", multiplier: 1|2 } | null`; `strideFeet(speedFeet, fraction = 0.5): number`.

- [ ] **Step 1: Write the failing tests** (live-shaped actor with `getFlag`/`setFlag`/`unsetFlag`, a Set-free numeric record; a conditions list as the live iterable): set/read/adjust with a floor of 0; `adjustForcedActions(-1)` from 0 stays 0 and clears the flag; `actionsAvailable` is 3, 2 when slowed 1, 0 when stunned 3; `overloadDamage(4, 3, "failure")` is `10d6` x1, with a critical failure x2, and null when the count fits; `strideFeet(30)` is 15.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/forced-actions.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the exports (a leaf: imports nothing from the combat core).
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3450): the per-creature forced-actions record"`.

### Task 2: The Prelude and the routine row

**Files:** Modify `scripts/hazard-reactions.mjs:15-16`, `scripts/hazard-reaction-runtime.mjs`, `scripts/hazard-routine-save.mjs`, `scripts/hazard-turn.mjs`, `data/hazard-reactions.json`, `data/hazard-routines.json`; Test `tests/hazard-forced-actions.test.mjs`.

**Interfaces:**
- Produces: trigger kind `"approachesWithin"` with `trigger.feet` (30) in the table; resolve kind `"forcedActions"` with a reviewed `degrees` table `{ criticalSuccess: 0, success: 1, failure: 2, criticalFailure: 3 }` (the count set) plus `offGuard` and `noReactions` flags; a degree field `count` (a number adjusting the dancing count, validated beside `damageMultiplier` in `degreeProblems`) and a post-step `overload` block `{ formula: "10d6" }` on the routine's `save` step.

- [ ] **Step 1: Write the failing tests** (live-shaped hazard `type: "hazard"`, `isComplex`, tokens in a module room, characters and NPCs): the Prelude fires once per creature that settles within 30 ft (use the existing settle/room-entry debounce and latch pattern of `handleHazardRoomEntry`, `hazard-reaction-runtime.mjs:365`), gives counts 0/1/2/3 by degree plus Off-Guard and `markReactionUsed` on success or worse, skips a Deafened creature (and a troop with a Deafened segment) and joins the hazard to the combat; the routine's save step changes the count by -1/0/+1/+2 with a floor of 0 and then deals 10d6 to a creature whose count exceeds `actionsAvailable` (double on that save's critical failure); a validator rejects a `count` that is not an integer and an unknown trigger distance; a changed text matches no row.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-forced-actions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the two kinds, the `count` degree field applied through `adjustForcedActions` in `runSaveStep`'s degree path (read `hazard-routine-save.mjs` `runSaveStep` and apply the count before the damage step), and the overload pass. Put both rows in the data files with hashes computed from the pack text (never typed from memory): Prelude entry key `dance-of-death-prelude` and the routine row = one `save` step at `hazardArea`, Will DC 37, the four `count` degrees. Clear the records on the hazard's disable/destroy hooks (`trapDisabled` flag set, 0 HP) and at combat end through `clearAllForcedActions`. The reviewer note records the GM-held disable checks.
- [ ] **Step 4: Run to verify pass:** the new test, the existing hazard-reaction, hazard-turn and hazard-routine-save tests, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3450): the Dance of Death Prelude and routine"`.

### Task 3: Spending the actions, audit and docs

**Files:** Modify the AI turn builder (`scripts/combat-leaves*.mjs`: find where `playHeuristicTurn`/the turn candidates start a turn, `grep -n "playHeuristicTurn" scripts/*.mjs`), `scripts/forced-actions.mjs`, `tests/fixtures/hazard-routine-audit.json`, `docs/architecture.md`, GROUPS.

**Interfaces:**
- Produces: `spendDancingActions(combat, combatant, deps): Promise<{ spent: number, damaged: boolean }>` in `forced-actions.mjs` (an AI creature Strides toward the nearest foe up to `strideFeet(speed)` per dancing action using the existing move helper from `deps`; a PC combatant returns `{ spent: 0 }` after whispering the card "Dancing: N actions this round").

- [ ] **Step 1: Write the failing tests:** an AI creature with count 2 and Speed 30 spends 2 Strides of at most 15 ft toward the nearest foe and has 1 action left for the rest of its turn; a count above the actions available leaves 0 and (damage already applied at the routine) does not double-damage; a PC gets only the whispered card and loses no actions; a creature with no record is untouched.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/forced-actions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `spendDancingActions` and add **one call line** at the start of the AI turn (in `combat-leaves*.mjs`, not `dungeon-combat.mjs`), reducing the actions the rest of the turn plans with. Read the existing actions-per-turn variable before choosing the line.
- [ ] **Step 4: Audit and docs.** Flip the Dance of Death audit row to `entered` with its reason (add the row in the fixture's shape if the fixture holds none by that name); `update-architecture-docs`: `forced-actions.mjs` imported by the AI turn code and `hazard-turn.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 5: Run to verify pass:** the new tests, the source-pin tests that read `dungeon-combat.mjs`, and the scan guards. Expected: PASS.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Dance of Death with an AI creature and a character: the Prelude fires when each comes within 30 ft; the AI creature Strides at half speed on its turn; the character sees the card; a Deafened creature is untouched.
- [ ] **Step 7: Commit** `git commit -m "feat(#3450): an AI creature spends its dancing actions"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the per-creature record (Task 1); the Prelude by an `approachesWithin` kind gated on hearing (Task 2); the routine row with count degrees and the 10d6 overload (Task 2); AI Strides and the PC card (Task 3); clearing on disable, destroy and combat end (Task 2); disable checks stay with the GM and the audit flip (Tasks 2-3); the seven spec tests (Tasks 1-3).
- Left to code reads at implementation: where the AI turn begins (Task 3 Step 3), the nearest-foe move helper, and whether the Prelude item's DC is 41 (read from the item text; the routine text is DC 37).
- Types: `readForcedActions`, `setForcedActions`, `adjustForcedActions`, `clearAllForcedActions`, `actionsAvailable`, `overloadDamage`, `strideFeet`, `spendDancingActions`, the `approachesWithin` kind and the `forcedActions` resolve kind are named the same in every task.
