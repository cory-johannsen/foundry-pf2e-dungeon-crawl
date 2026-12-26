# One "Ends When Healed" Mechanism Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The #2367 until-healed hook pair (`scripts/until-healed.mjs`) becomes the single ends-when-healed mechanism and also deletes condition items flagged `endsOnHealing` (#1688, Feed on Blood's Drained); the #1688 half in `npc-event-history-apply.mjs` and its `module.mjs` registrations are removed.

**Architecture:** `until-healed.mjs` gains `endsOnHealingTargets(actor)`: the `untilHealed` effect items plus the condition items flagged `flags.pf2e-dungeon-crawl.endsOnHealing`. `stashHp` (the `preUpdateActor` half) and `handleHpRise` (the `updateActor` half) both select through it, and `handleHpRise` deletes every target in one `deleteEmbeddedDocuments("Item", ids)`. Nothing about what is written changes (Feed on Blood still creates a flagged condition; the Blood Drain family still creates an effect).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-ends-on-healing-consolidation-design.md` (Refs #2773, #1688, #2367, #2730, #2766, #2642).

**Depends on:** nothing unmerged.

## Global Constraints

- **Single selector:** `endsOnHealingTargets(actor)` returns the `untilHealedOn(actor)` effects plus condition items with `flags[MODULE_ID].endsOnHealing` (the flag Feed on Blood's riders write, unchanged: existing data is unaffected). **Found in the code:** `stashHp` currently stashes the HP only when `untilHealedOn(actor).length` is non-zero (`until-healed.mjs:108-118`), so a flagged condition alone would never get the stash and would rely on the `options.damageTaken < 0` fallback (which a module write does not carry): `stashHp` must gate on `endsOnHealingTargets(actor).length` too, with a test of a flagged-condition-only actor healed by a direct write.
- **Remove the #1688 half:** `rememberHpBeforeHealingUpdate`, `handleEndsOnHealingActorUpdate`, `endsOnHealingConditions` and the `hpBefore` map leave `scripts/npc-event-history-apply.mjs` (lines ~214-262; keep `endsOnHealing` as the rider flag writer), and their two registrations leave `scripts/module.mjs` (the `preUpdateActor` line ~1504-1505 and the `updateActor` call ~1529-1530). The pair stays registered through `safeRegister("registerUntilHealedHooks")` (the #2642 source guard) and `updateActor` carries ONE pair.
- **One deliberate behaviour difference (flagged for the owner in the PR body):** with the shared handler the Fated Duel and Suspend Soul reverts (`IGNORED_RISE_OPTIONS`) no longer end a flagged Feed on Blood Drained: they are not healing and the #1688 path simply lacked the ignore list. The healing test also gains the `damageTaken < 0` fallback for an update with no stash. That is the only change.
- Both kinds ignore temp HP, falls and unchanged HP and run on the active GM only (already true of the shared handler).
- **Left out:** changing the item type Feed on Blood creates. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| until-healed effect | an effect item flagged `flags[MODULE_ID].untilHealed = { sourceTokenId?, sourceActorId, conditionSlug, ... }` granting the condition | until-healed.mjs:42-90 |
| flagged condition | a condition item with `flags[MODULE_ID].endsOnHealing = true` | npc-event-history-apply.mjs:222 |
| HP before | `options.pf2edcUntilHealedHpBefore` (the #2367 stash) | until-healed.mjs:18,108 |
| healing marker | `options.damageTaken < 0` (pf2e) | until-healed.mjs:134 |

## Review Focus

- A flagged Feed on Blood Drained ends on a heal of 1 and on a larger heal; a Blood Drain effect still ends the same way.
- Damage, unchanged HP, a temp HP change and the Fated Duel / Suspend Soul reverts leave both kinds.
- An actor carrying both kinds loses both in one heal (one `deleteEmbeddedDocuments` call).
- A flagged condition on an actor with no effect still gets the stash.

## File Structure

- Modify `scripts/until-healed.mjs`, `scripts/npc-event-history-apply.mjs`, `scripts/module.mjs`; tests `tests/until-healed*.test.mjs`, `tests/dungeon-combat-npc-event-history-execution.test.mjs` (cases at ~266 and ~293), and the #2642 source guard test; `docs/architecture.md` if imports change.

---

### Task 1: Read the callers

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** List every user of the #1688 functions (`grep -rn "rememberHpBeforeHealingUpdate\|handleEndsOnHealingActorUpdate\|endsOnHealingConditions" scripts tests`; at planning time: `module.mjs`, `npc-event-history-apply.mjs`, `tests/dungeon-combat-npc-event-history-execution.test.mjs`); read the #2642 source guard (`grep -ln "safeRegister" tests/*.test.mjs` filtered to hook registration) so the removal keeps it green; confirm the existing tests' fixtures use the live item shape (flags on the condition item).

### Task 2: The selector, the stash gate and the removal

**Files:** Modify the three scripts and the tests.

**Interfaces:**
- Produces: `endsOnHealingTargets(actor): Item[]` exported from `until-healed.mjs`; `stashHp` and `handleHpRise` select through it.

- [ ] **Step 1: Write the failing tests** (through the real hook path on live-shaped actors): a Feed on Blood Drained (flagged condition) ends on a heal of 1 and on a larger heal, including when no effect item is present (the stash gate); a Blood Drain effect ends the same way (unchanged); damage, unchanged HP, a temp HP change and the Fated Duel revert leave both kinds; an actor carrying both loses both in one heal; the two #1688 cases in `dungeon-combat-npc-event-history-execution.test.mjs` (~266, ~293) rewritten onto the new entry point with the same assertions; a source test pins that the removed functions and the `module.mjs` registrations are gone and that `updateActor` carries one until-healed pair, not two.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/until-healed*.test.mjs tests/dungeon-combat-npc-event-history-execution.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the selector, the `stashHp` gate and `handleHpRise` through it, delete the #1688 code and the two `module.mjs` lines.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test and the #2642 source guard, the Blood Drain / Gnaw tests (`grep -ln "until-healed" tests/*.test.mjs`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` only if imports changed (`npc-event-history-apply.mjs` shrinks; the paragraph names the single mechanism); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch creature with a Feed on Blood Drained and one with a Blood Drain effect, each healed by 1 through the system's own heal: both end; damage leaves them.
- [ ] **Step 7: Commit** `git commit -m "refactor(#2773): one ends-when-healed mechanism"`.

## Gate

- Targeted tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR if imports change.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the selector and single delete (Task 2); the #1688 removal and its two registrations (Task 2); unchanged writes (Task 2 tests); the one flagged behaviour difference; the source test; the rewritten existing cases; Task 1's caller read.
- Found beyond the spec: `stashHp` gates on `untilHealedOn` only, so the stash gate must move to the new selector or a flagged condition alone loses its stash.
- Left to code reads at implementation: Task 1's caller list and the source guard.
- Types: `endsOnHealingTargets`, `stashHp`, `handleHpRise` are named the same in every task.
