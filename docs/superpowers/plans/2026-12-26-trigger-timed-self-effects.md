# Trigger-Timed Self Effects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guided by the Stars (saves only) and Living Fortification (a new #2051 initiative row) are built for AI characters; Recall Under Pressure is recorded never offered.

**Architecture:** Guided by the Stars: a pre-roll step in the module's save funnel for AI-controlled characters creates the `effect-guided-by-the-stars` effect (choice `saving-throw`) immediately before a module-rolled save; the system's `RollTwice` (keep higher, `removeAfterRoll`) consumes it. Living Fortification: a third ability, `livingFortification`, in `scripts/npc-initiative-actions.mjs` (ABILITIES today `readTheCards`, `warningHoot`) and a hash-pinned row in `data/npc-initiative-actions.json`, run from `applyInitiativeReactions` (`dungeon-combat.mjs:2003`). Recall Under Pressure: a never-offered record.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON data, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-trigger-timed-self-effects-design.md` (Refs #3319, #3210, #3211, #3212, #2051).

**Depends on:** nothing unmerged.

## Global Constraints

- **Guided by the Stars (lizardfolk 5, fortune, once per day):** "Trigger: You are about to attempt a skill check or saving throw. You roll twice and take the better result. If it's night and you can see the stars, you gain a +1 circumstance bonus." Saves only (the specifier's call, flagged for the owner): apply the effect with the `saving-throw` choice immediately before a module-rolled save; removal is the system's. The +1 night bonus is never granted (the predicate needs `night-time` and `can-see-stars`, never present underground): correct RAW, not a gap. Use policy: spent on the first module-rolled save against a hostile effect in the encounter, then the daily frequency is marked used through the module's existing frequency record; a second save the same day does not re-apply it.
- **Living Fortification (gunslinger, free):** "Trigger: You roll initiative. Interact to draw a firearm or crossbow. You then position that weapon defensively... +1 circumstance bonus to AC until the end of your first turn, or +2 if the chosen weapon has the parry trait." A new reviewed, hash-pinned row `initiative-action|living-fortification` (hash from a throwaway script over the pack text, never typed; 14 hex): draws a firearm or crossbow through the existing draw helper, then applies the effect with bonus 2 for a parry weapon, else 1; the effect already ends at end of turn. A changed description disables the row.
- **Recall Under Pressure (background, fortune, once per day):** recorded never offered: the benefit turns on a GM judgement the module cannot read, and the character AI has no combat Recall Knowledge action to attach the trigger to, so offering it would burn the daily use for nothing.
- **Ratchet:** the three rows (`tests/fixtures/stance-choice-review.json` ~156 and the Living Fortification and Recall Under Pressure rows; `OFF_ACTION_FEATS`, `OFF_REASONS` and the `TRIGGER` constant in `tests/stance-choice-review.test.mjs`; `choice-effects-audit.json` ~5530/6791/8622 and `self-effect-audit-snapshot.json` ~1021/1253/1493) move from `off` to their routes.
- **Left out:** other trigger-timed feats (the reporter is asked only when the dispatcher says). `dungeon-combat.mjs` is frozen (#2388): the initiative step is a one-line addition at the existing `initiativeReactionDeps`/`applyInitiativeReactions` call (`combat-leaves-2.mjs` ~168) and the save-funnel step is placed in `rollNpcAbilitySave` (`dungeon-combat.mjs:15653`) only as a one-line call to a leaf; run the source-pin tests after any edit. Agents never bump `module.json`.
- Architecture impact: small steps in existing files; check `docs/architecture.md` (the plan's docs task runs `update-architecture-docs` only if imports changed). Deployment impact: world reload (code and `data/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| initiative table row | `{ key: "initiative-action|<slug>", ability, name, descriptionHash, reviewer, fixture }` (`ENTRY_KEYS`) | npc-initiative-actions.mjs:19-35 |
| save funnel | `rollNpcAbilitySave(combatant, target, item, descriptor)` (and `...Detailed`) | dungeon-combat.mjs:15653 |
| frequency record | the module's existing per-day frequency marker (Task 1 names it) | Task 1 |
| firearm / crossbow | weapon items with `system.traits.value` (`parry` trait) | Task 1 |
| character combatant | a `character` actor in `applyInitiativeReactions`, not only NPCs | Task 1 |

## Review Focus

- The save rolls with the effect present, the effect is consumed after one roll, the frequency is marked; a second save the same day does not re-apply it.
- Living Fortification draws the weapon and gives +2 with a parry weapon and +1 without; with no firearm or crossbow it does nothing and spends nothing.
- Recall Under Pressure is never offered; a changed description disables the new initiative row; Read the Cards and Warning Hoot unchanged.
- A character without the feat, or with the daily use spent, is untouched.

## File Structure

- Modify `scripts/npc-initiative-actions.mjs` (the ability, validator, use function), `data/npc-initiative-actions.json`, the save funnel's pre-roll point, the never-offered record, the ratchet fixtures and constants, `docs/architecture.md` if imports change.
- Create `tests/trigger-timed-self-effects.test.mjs`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm the save funnel for characters has a pre-roll point that can create an effect first (the system reads `RollTwice` from the actor at roll time); confirm the #2051 table and `applyInitiativeReactions` handle a character combatant and not just an NPC; find the existing frequency record and draw helper; compute the Living Fortification `descriptionHash` by throwaway script.

### Task 2: Guided by the Stars and the never-offered record

**Files:** modify the files above.

**Interfaces:**
- Produces: `applyGuidedByTheStars(combatant, deps): Promise<boolean>` (creates the effect and marks the frequency; no-op when spent or the feat is absent).

- [ ] **Step 1: Write the failing tests** (a live lizardfolk character with the real feat item and effect, through the funnel): the save is rolled with the effect present and the effect is consumed after one roll; the frequency is marked; a second save the same day does not re-apply it; Recall Under Pressure never offered; ratchet rows move.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trigger-timed-self-effects.test.mjs tests/stance-choice-review.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the step, the one-line funnel call, the never-offered record and fixture updates.
- [ ] **Step 4: Run to verify pass:** the same files plus the source-pin tests that read `dungeon-combat.mjs`. Expected: PASS.

### Task 3: Living Fortification

**Files:** modify `npc-initiative-actions.mjs`, `data/npc-initiative-actions.json`, the table tests.

- [ ] **Step 1: Write the failing tests** (a live gunslinger with a real firearm item, through the initiative path): draws the weapon and gives +2 with a parry weapon and +1 without; a changed description disables the row; no firearm: nothing spent.
- [ ] **Step 2: Run to verify failure** (the same pattern plus the existing initiative-action tests, `grep -ln "npc-initiative-actions" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the ability, the row and the use function wired from `applyInitiativeReactions`.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch lizardfolk with Guided by the Stars rolls a save twice-take-better once and not again the same day; a scratch gunslinger rolls initiative and gains the AC bonus.
- [ ] **Step 6: Commit** `git commit -m "feat(#3319): Guided by the Stars and Living Fortification"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload (code and `data/`). Architecture: docs checked in the same PR.
- Live check (Task 3 Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: Guided by the Stars with use policy and frequency (Task 2); Living Fortification row (Task 3); Recall Under Pressure never offered (Task 2); the three ratchet rows (Task 2); Task 1's confirmations; the spec's six tests (Tasks 2-3).
- Found beyond the spec: the #2051 table validator (`ABILITIES`, `ENTRY_KEYS`) must learn the new ability; the save funnel lives in frozen `dungeon-combat.mjs`, so only a one-line call goes there; `applyInitiativeReactions` may be NPC-only (Task 1 checks).
- Left to code reads at implementation: Task 1's pre-roll point, frequency record and draw helper.
- Types: `applyGuidedByTheStars` and the `livingFortification` ability are named the same in every task.
