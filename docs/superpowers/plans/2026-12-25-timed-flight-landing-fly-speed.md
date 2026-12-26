# Landing After Timed Flight: Read the Prepared Fly Speed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When Ride the Moonbeams' flight ends, a creature that has its own fly Speed from any source (innate, or a second effect's `BaseSpeed fly` rule) stays at its elevation; today only innate fly (read from `_source`) counts, so a creature whose fly is granted elsewhere is wrongly dropped.

**Architecture:** A new tiny leaf `scripts/fly-speed.mjs` exports `hasFlySpeed(actor)` (the prepared `system.movement.speeds.fly.value > 0`, falling back to the source `otherSpeeds` for a non-prepared shape); `landAfterTimedFlight` (`scripts/combat-leaves.mjs` ~3641) uses it. `settleTimedSelfState` (`scripts/combat-leaves-2.mjs`) deletes the effect before the landing check, so no subtraction is needed; a test pins that order, and a defensive ignore-by-id applies only if Task 1 shows prepared data lags.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-timed-flight-landing-fly-speed-design.md` (Refs #3696, #3694, #1743).

**Depends on:** nothing unmerged. Shared seam: the #3668/#3669 plan removes `lava-surface.mjs`' private `hasFlySpeed`; it does not touch the new leaf, and the sharing of the three prepared-fly reads (`lava-surface.mjs`, `terrain-modes.mjs`, `npc-carry.mjs`) is left out here.

## Global Constraints

- **Rules/pack:** Ride the Moonbeams' effect carries one rule, `BaseSpeed fly 25`, and ends at turn end (read from the pack). The creature keeps its elevation only if it has its own fly Speed after the effect is gone.
- **The reader:** `hasFlySpeed(actor): boolean` is `Number(actor?.system?.movement?.speeds?.fly?.value) > 0`; when `system.movement.speeds` is absent (a compendium-shaped actor in a test) it falls back to `actor?._source?.system?.attributes?.speed?.otherSpeeds` containing a `fly` entry, so the old behaviour holds there. Never throws; unreadable is false.
- **Order:** the only caller, `settleTimedSelfState`, deletes the effect (and its troop segment copies) before the check, and after a natural expiry the effect is already gone; at the check the prepared fly Speed no longer includes the effect's own 25. A test pins that order end to end. If Task 1 shows the prepared Speed still includes the deleted effect's 25 right after `effect.delete()` (re-preparation lag), `landAfterTimedFlight(actor, startElevation, { ignoreEffectId })` subtracts it by id: it re-derives the fly Speed from the actor's other effects' `BaseSpeed fly` rules and the source, ignoring that effect; otherwise no such parameter exists.
- **Unchanged:** the elevation-equality skip (a token already at `startElevation` is left alone), the plain elevation write (no falling damage), no recorded elevation changes nothing. `actorSpeedsOf` (`form-strikes.mjs`) is a different question and stays.
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| fly Speed | `actor.system.movement.speeds.fly.value` a number (prepared; includes granted Speeds) | `system.attributes.speed.otherSpeeds` an array of `{ type, value }` (source) | lava-surface.mjs:41 (#3694) |
| effect | the Ride the Moonbeams effect item with rule `{ key: "BaseSpeed", selector: "fly", value: 25 }` | the pack effect | Task 1 |
| tokens | `actor.getActiveTokens()` TokenObjects (or `actor.token`), `token.elevation` a number | n/a | combat-leaves.mjs:3646 |
| caller | `settleTimedSelfState(effect, { reason, combat })` deletes the effect first | n/a | combat-leaves-2.mjs:3041 |

## Review Focus

- A creature with innate fly stays at its elevation.
- A creature whose fly comes from another effect (a second `BaseSpeed fly` rule) is no longer dropped (the bug).
- A creature with no other fly is landed once the Moonbeams effect is gone; the effect still present during the check does not count as "own".
- A compendium-shaped actor with `otherSpeeds` still counts as flying.
- A token already at `startElevation` is left alone; a failing `token.update` is logged and never throws.

## File Structure

- Create `scripts/fly-speed.mjs`, `tests/fly-speed.test.mjs`.
- Modify `scripts/combat-leaves.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend the `landAfterTimedFlight` tests (find with `grep -ln landAfterTimedFlight tests/*.test.mjs`) and `tests/dungeon-combat-timed-self-state.test.mjs`.

---

### Task 1: Live check of the prepared fly Speed after the effect is deleted

**Files:** none (read-only apart from one scratch write under the ops-verifier's approval; results go in the PR body).

- [ ] **Step 1: Check live** (ops-verifier, zz scratch scope): on a scratch creature with no innate fly, grant the Ride the Moonbeams effect, read `system.movement.speeds.fly.value` (25), `await effect.delete()`, read it again in the same tick; record whether it is already 0 or still 25 (re-preparation lag); repeat with a second effect carrying its own `BaseSpeed fly 30` and read 30 after deleting the first.

### Task 2: The reader and the landing

**Files:** Create `scripts/fly-speed.mjs`, `tests/fly-speed.test.mjs`; Modify `scripts/combat-leaves.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test the `landAfterTimedFlight` tests, `tests/dungeon-combat-timed-self-state.test.mjs`.

**Interfaces:**
- Produces: `hasFlySpeed(actor): boolean`; `landAfterTimedFlight(actor, startElevation, opts?)` (`opts.ignoreEffectId` only if Task 1 requires it).

- [ ] **Step 1: Write the failing tests** (actors with the prepared `system.movement.speeds` shape and no `otherSpeeds`, plus one compendium-shaped actor): innate fly stays at its elevation; fly from a second effect is not dropped; no other fly is landed; the effect still present during the check does not count as own (only if Task 1 shows lag, via `ignoreEffectId`); the compendium-shaped actor with `otherSpeeds` still counts; `settleTimedSelfState` end to end on an actor carrying the real effect asserts the effect is gone before the landing check reads and the creature without other fly lands; a token at `startElevation` is untouched; a throwing `token.update` is logged; `hasFlySpeed` handles a missing actor, a missing `movement` and a non-numeric `value` as false.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/fly-speed.test.mjs tests/dungeon-combat-timed-self-state.test.mjs` plus the `landAfterTimedFlight` test file. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no imports) and the one-line change in `landAfterTimedFlight` (`if (hasFlySpeed(actor)) return;`), plus the `ignoreEffectId` branch only if Task 1 requires it.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/npc-timed-self-state*.test.mjs`, `tests/combat-module-cycles.test.mjs`, the `combat-leaves.mjs` source-pin tests (`grep -ln "combat-leaves.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `fly-speed.mjs` imported by `combat-leaves.mjs`; the #1743 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch hag takes Ride the Moonbeams, flies up, the effect ends at turn end: with no other fly the token returns to its start elevation; with a second effect's fly Speed it stays up.
- [ ] **Step 7: Commit** `git commit -m "fix(#3696): landing after timed flight reads the prepared fly Speed"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the shared reader leaf (Task 2); the prepared read with the source fallback (Task 2); the order pinned by an end-to-end test and the live check with a defensive ignore-by-id only if needed (Tasks 1-2); the five spec tests (Task 2); the other reads left alone.
- Found beyond the spec: `lava-surface.mjs` is being edited by the #3668/#3669 plan, so the shared-reader consolidation stays out; `npc-carry.mjs` has a third private copy.
- Left to code reads at implementation: Task 1's lag result and the `landAfterTimedFlight` test file's name.
- Types: `hasFlySpeed`, `landAfterTimedFlight`, `ignoreEffectId` are named the same in every task.
