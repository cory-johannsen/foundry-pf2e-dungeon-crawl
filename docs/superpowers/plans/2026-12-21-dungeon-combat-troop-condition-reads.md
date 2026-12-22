# Troop Condition Reads in dungeon-combat.mjs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The condition reads left in the frozen `scripts/dungeon-combat.mjs` that only *decide* something read the whole troop; reads that feed an edit, delete or per-segment create of that same item stay per-actor and say so with a `// per-actor: <why>` marker.

**Architecture:** A new leaf `scripts/combat-condition-reads.mjs` of four thin readers delegating to #3480's `troopHasCondition`/`troopConditionValue`/`troopConditions`; one-line call-throughs in `dungeon-combat.mjs`; a scan guard that requires the marker on every remaining direct read there.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-dungeon-combat-troop-condition-reads-design.md` (Refs #3602, #3480, #2388, #3601).

**Depends on:** #3480 (PR #3601, open; the code adding `troopHasCondition`, `troopConditionValue`, `troopConditions` to `scripts/troop-segments.mjs` and delegating `actorHasCondition`/`actorConditionValue`). Not on `origin/main` when this plan was written: the ticket gets `blocked` alongside `planned`, and the implementer re-reads the helper names on merge and follows them if they changed.

## Global Constraints

- **The rule:** a read that only decides something reads the whole troop (RAW: a troop is one creature); a read that feeds an edit, delete or per-segment create of that same item stays per-actor.
- `dungeon-combat.mjs` is frozen (#2388): only one-line call-throughs and marker comments; no logic, no new functions there. Source-pin tests `readFileSync` it: run them after the edit and keep pinned lines verbatim.
- **Name clash:** `dungeon-combat.mjs` already imports `conditionValueOf` from `npc-choose-one.mjs` (line 105) and aliases `riderConditionValueOf` from `npc-carry-rider.mjs` (line 180). The spec's `conditionValueOf(actor, slug)` is therefore exported as **`troopConditionValueOf`** so no import is renamed or shadowed.
- **Readers** (each delegates to #3480's helpers): `troopPresent(actor, slug): boolean`; `selfConditionSlugs(actor): string[]` (the union of condition slugs across segments, once each); `carriedCondition(actor, slug): Item|null` (the condition item itself, found on any segment, because `sourceFamilyOf`/`sourceActorOf` read its flags); `troopConditionValueOf(actor, slug): number` (the maximum across segments). A non-troop actor behaves exactly as before. An unreadable actor returns false, [], null or 0 and never throws.
- **First group (go troop-wide; line numbers from `origin/main` at planning, the implementer re-greps; the ticket counts 13 and the spec found 12):**
  - ~3886: `attacker.actor.hasCondition?.("prone")` before `increaseCondition("prone")` (`troopPresent`).
  - ~8177: the AI's own `conditions` list, `Array.from(combatant.actor?.conditions ?? [])...` (`selfConditionSlugs`).
  - ~8409: the escalation read `foe.actor?.getCondition?.(entry.escalation.whenCarrying)` (`carriedCondition`).
  - ~10211: the Quickened check `combatant.actor?.getCondition?.("quickened")` (`troopPresent`).
  - ~13371, ~13549, ~13581: the `conditionValue` lambdas `actor.getCondition?.(condition)?.value ?? 0` passed to leaf modules (`troopConditionValueOf`).
- **Second group (stay per-actor; add `// per-actor: <why>`):** ~13319, ~13373, ~13421 (the `getCondition` read before `increaseCondition`, which edits that item); ~13382 (the `lowerCondition` loop that decreases); ~15745 (the Sustain refresh check, which decides whether *this segment* receives the condition: a segment lacking it must still get it). The ~13373 line sits inside the same lambda block as ~13371: only the value lambda goes troop-wide, the raise stays per-actor.
- Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| troop actor | `system.traits.value` Array with `troop`; `actor.otherSegments` an **Array** of the other segments' actors; `troopSegments(actor)` | pack troop NPC (`troop` trait, no `otherSegments`) | `troop-segments.mjs` |
| condition read | `actor.getCondition(slug)` returns the condition item or null (`.value`, `.slug`, `.flags`); `actor.conditions` a Collection of condition items; `actor.hasCondition(slug)` boolean | same | #3480 plan |
| escalation source | the condition item's `flags[MODULE_ID]` read by `sourceFamilyOf`/`sourceActorOf` | n/a | dungeon-combat.mjs ~8409 |

## Review Focus

- Quickened (or Prone) on the second segment only makes the first segment's "already quickened" / "already prone" check true.
- `selfConditionSlugs` lists the union once each, and a non-troop actor returns exactly its own slugs.
- `carriedCondition` returns the sibling segment's item with its source flags intact (the escalation reads the right source family).
- `troopConditionValueOf` returns 2 when segments hold frightened 1 and 2; a missing condition is 0.
- The raise, lower and refresh reads stay per-actor: a segment without the condition still receives it.
- The scan guard fails on an unmarked direct read in `dungeon-combat.mjs` and passes on a marked one.

## File Structure

- Create `scripts/combat-condition-reads.mjs`, `tests/combat-condition-reads.test.mjs`, `tests/dungeon-combat-condition-reads-guard.test.mjs`.
- Modify `scripts/dungeon-combat.mjs` (call-throughs and markers only), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: The readers

**Files:** Create `scripts/combat-condition-reads.mjs`; Test `tests/combat-condition-reads.test.mjs`.

**Interfaces:**
- Consumes: #3480's `troopHasCondition(actor, slug)`, `troopConditionValue(actor, slug)`, `troopConditions(actor)` from `scripts/troop-segments.mjs` (re-read their exact signatures on merge).
- Produces: `troopPresent`, `selfConditionSlugs`, `carriedCondition`, `troopConditionValueOf`, signatures as in Global Constraints.

- [ ] **Step 1: Write the failing tests** (a live-shaped two-segment troop: each segment an actor with `getCondition`/`conditions`, the first with `otherSegments: [second]`): Quickened on the second segment makes `troopPresent(first, "quickened")` true and a non-troop with no condition false; `selfConditionSlugs` returns the union once each; `carriedCondition` returns the sibling's item with its `flags`; `troopConditionValueOf` is 2 for frightened 1 and 2 across segments and 0 for none; unreadable inputs (null actor, a segment with a throwing getter) return false, [], null, 0 without throwing; a non-troop is unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/combat-condition-reads.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the four readers as thin delegations (the signatures and tests determine the bodies).
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3602): troop-wide readers for combat condition reads"`.

### Task 2: The call-throughs, markers and guard

**Files:** Modify `scripts/dungeon-combat.mjs`; Create `tests/dungeon-combat-condition-reads-guard.test.mjs`; Modify `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

- [ ] **Step 1: Write the failing guard test** (reads `dungeon-combat.mjs` as text like the existing source-pin tests): every remaining direct `getCondition(`, `hasCondition(` and `.conditions` read in the file either sits on a line (or the line above) carrying `// per-actor:` followed by a reason, or is the argument of a first-group call-through; a synthetic unmarked line makes the guard's matcher report it (test the matcher on a string, not by editing the file). Re-grep the file first (`grep -n "getCondition\|hasCondition\|\.conditions\b" scripts/dungeon-combat.mjs`) and list in the PR body every site with its group; reconcile the ticket's 13 against the spec's 12.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-condition-reads-guard.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the first-group call-throughs as one-line replacements importing from `combat-condition-reads.mjs` (one import line), and add the `// per-actor:` markers to the second group, each with its reason. Find the source-pin tests that pin these lines first (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`, then grep each for the changed text) and keep their pinned lines verbatim or update the pin in the same commit with a one-line reason.
- [ ] **Step 4: Run to verify pass:** the guard, `tests/combat-condition-reads.test.mjs`, `tests/combat-module-cycles.test.mjs` (the cycle check: the new module imports `troop-segments.mjs` and, if needed, `combat-primitives.mjs`), every source-pin test that reads `dungeon-combat.mjs`, #3480's condition-read guard and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `combat-condition-reads.mjs` imported by `dungeon-combat.mjs`, importing `troop-segments.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Live check** by the ops-verifier in the zz scratch scope (`noRewards`, `holdAi`): a two-segment troop with Quickened on one segment only: the AI does not re-offer a Quickened-granting ability on the other segment; a raise on a segment lacking the condition still lands.
- [ ] **Step 7: Commit** `git commit -m "feat(#3602): dungeon-combat reads decide-only conditions troop-wide"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the rule (constraints); the four readers (Task 1); first-group call-throughs and second-group markers (Task 2); the scan guard that requires the marker (Task 2); dependency on #3601 and following changed helper names (Depends on); source-pin tests (Task 2 Step 3-4); the seven spec tests (Tasks 1-2).
- Departures: `conditionValueOf` renamed `troopConditionValueOf` (two existing imports use that name); the plan re-greps because the ticket counts 13 and the spec found 12.
- Left to code reads at implementation: the final helper names after #3601 merges, the exact line numbers, and the thirteenth read.
- Types: `troopPresent`, `selfConditionSlugs`, `carriedCondition`, `troopConditionValueOf` are named the same in every task.
