# Healing Pulse With No Hurt Ally Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Healing Pulse is not offered, and its 1-minute lockout not burned, when the turtle and every ally in range are at full HP; Medic! stays as it is (regression test); Damned Restoration stays offered at full HP.

**Architecture:** One new early-out in `resolveAllyBuffTargets` (`scripts/combat-leaves-3.mjs` ~1164). Both the vocabulary builder and `applyNpcAllyEffect` (`scripts/combat-leaves-4.mjs` ~4452) call it, so offer and execution agree.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-heal-offer-no-hurt-ally-design.md` (#3168)

## Global Constraints

- Rule: heal-only area entry (`params.heal` present, no `params.effectUuid`, `family === "allyEffectArea"`): after the existing pool filter returns its candidates, return `[]` when none of them has `system.attributes.hp.value < system.attributes.hp.max` (with `max > 0`, as the single-ally check at ~1196 reads it). When at least one is hurt, return every candidate unchanged: every living creature in range still gets the heal (Healing Pulse text: "the turtle and each living ally").
- Healing Pulse's entry is in `data/npc-ally-area-effects.json` (`ally-area|healing-pulse`: `heal` `5d8`, `includeSelf`, `immunityWindow` 60 s `appliesTo: "self"`, no `effectUuid`). Task 1 Step 1 confirms the descriptor's `params` carry `heal` and `effectUuid` for area entries exactly as the single-ally branch reads them; if the area descriptor names the field differently, use that name.
- Medic! (single entry with `heal`, no effect) is unchanged. Damned Restoration (links the +2 damage effect) is unchanged: offered at full HP (owner-review point recommended yes).
- Edit only `resolveAllyBuffTargets`; if #3122's/#3130's plan (`immuneToEffectTraits`, PR #3121) has merged and edited the same function, re-read it and add the new early-out after their filter. New logic stays out of `scripts/dungeon-combat.mjs` (#2388).
- Deployment impact: `scripts/` change, world reload. No `module.json` edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Plain shape | How checked |
|---|---|---|---|
| actor HP | `actor.system.attributes.hp` `{ value, max, temp }` numbers (derived on a live actor) | the same in fixtures | existing single-ally check at ~1196 |
| immunity window | flag written by #1056/#1758 when the ability lands, read by `hasAbilityImmunity` | n/a | existing |

Fixtures: Foundry-like actors with `system.attributes.hp` `{ value, max }` beside the existing ones in `tests/dungeon-combat-ally-area-extras.test.mjs`.

## Review Focus

- Turtle and all allies at full HP: no targets, nothing offered, no lockout written. Task 1.
- One ally hurt: the pulse reaches the hurt ally and every other living creature in range, including full-HP ones and the turtle. Task 1.
- Only the turtle hurt (no allies): still offered (self is a candidate). Task 1.
- An area entry with an effect (Lantern of Hope etc.) at full HP is unchanged. Task 1.
- Offer then a stale execution (the hurt ally healed in between): execution recomputes and does nothing, no lockout. Task 1.
- Medic! with no hurt adjacent creature is not offered; Damned Restoration offered with an undead at full HP. Task 2.

---

### Task 1: Healing Pulse

**Files:** Modify `scripts/combat-leaves-3.mjs` (`resolveAllyBuffTargets`: wrap the final `pool.filter(...)` result in a variable and apply the rule above); Test `tests/dungeon-combat-ally-area-heal.test.mjs` (create) or extend `tests/dungeon-combat-ally-area-extras.test.mjs` where the Healing Pulse cases already live (`grep -n "Healing Pulse" tests/*.mjs`).

- [x] **Step 1: Write the failing tests** (names and assertions as in Review Focus): all at full HP → `resolveAllyBuffTargets` returns `[]`, the vocabulary builder lists no Healing Pulse entry, and executing it writes no immunity-window flag and applies no healing; one ally hurt → targets include the hurt ally, the full-HP ally and the turtle; only the turtle hurt → offered; Lantern of Hope-style area entry (with `effectUuid`) at full HP → unchanged; stale offer → execution recompute returns `[]`.
- [x] **Step 2:** `npx vitest run tests/dungeon-combat-ally-area-extras.test.mjs` (or the new file), FAIL. **Step 3: Implement.** **Step 4:** run, PASS. **Commit** `fix(#3168): Healing Pulse is not offered when nobody in range is hurt`.

### Task 2: Regression tests for Medic! and Damned Restoration, and gate

**Files:** Test `tests/dungeon-combat-ally-single-gates.test.mjs` (add cases).

- [x] **Step 1:** Add tests (done in tests/ally-heal-no-hurt-target.test.mjs, not the planned file) (they pass at once, as pins): Medic! with only full-HP adjacent creatures yields no targets and is not offered; Damned Restoration with an undead at full HP is offered (targets include it).
- [x] **Step 2:** Run every touched test file plus the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs` through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green. **Commit** `test(#3168): pin Medic! and Damned Restoration offers`.
- [x] **Step 3:** (skipped: PR left to the dispatcher/worker; live gate left to the ops-verifier) PR "Refs #3168, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3168 to `in review`, then `verification`. The ops-verifier checks live in the zz scratch scope (`noRewards`, `holdAi` set): a scratch turtle with full-HP allies is not offered Healing Pulse; with one ally hurt it is, and the lockout appears only after it is used. Deployment impact: world reload.

## Self-review

Spec design 1 Task 1; 2 and 3 Task 2; testing paragraph Tasks 1-2; architecture none.
