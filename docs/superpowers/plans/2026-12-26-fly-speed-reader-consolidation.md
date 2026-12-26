# Fly-Speed Reader Consolidation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `scripts/fly-speed.mjs` becomes the one reader of a creature's fly Speed: the two remaining private copies (`npc-carry.mjs`, `called-shot.mjs`) move onto it, and a whole-`scripts/` scan guard fails when a new private copy appears.

**Architecture:** `fly-speed.mjs` (#3696, a leaf) gains `flySpeedOf(actor): number` with the same prepared-first rule; `hasFlySpeed` becomes `flySpeedOf(actor) > 0`. `npc-carry.mjs` drops its private `hasFlySpeed` (line 245) and imports the shared one; `called-shot.mjs` (line 86) uses `hasFlySpeed(actor)` for the fly-Speed half of its `flying` fact. A new scan test enforces it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-fly-speed-reader-consolidation-design.md` (Refs #3775, #3696, #3694, #3668, #3669).

**Depends on:** #3696 (`fly-speed.mjs`), merged. Nothing unmerged.

## Global Constraints

- **`flySpeedOf(actor): number`:** the prepared `system.movement.speeds.fly.value` when `system.movement.speeds` is an object (0 when absent or non-numeric); otherwise the source `_source.system.attributes.speed.otherSpeeds` entry of type `fly`'s numeric `value` (0 when none or non-numeric). Never throws. **`hasFlySpeed(actor)` is `flySpeedOf(actor) > 0`**; one deliberate edge changes in the source fallback only: a source `fly` entry with no readable value used to count and now reads 0 (the old code answered `true` for any `fly` entry); Task 1 checks no caller depends on it and the `landAfterTimedFlight` tests are re-run.
- **`npc-carry.mjs`:** drops its private `hasFlySpeed` (prepared-only) and imports the shared one; a compendium-shaped actor (no prepared `movement.speeds`) now counts from its source `otherSpeeds`, matching the live read and #3694. The carry tests' fixtures get a live-shape case (prepared `movement.speeds`) beside the compendium shape.
- **`called-shot.mjs`:** `flying` is `hasFlySpeed(actor) && elevation > 0` (the elevation half stays). **Behaviour note:** `actorSpeedsOf` reads each Speed's `base`; `hasFlySpeed` reads the prepared `value` (what a rule-granted or modified fly Speed shows). Task 1 checks the difference on a rule-granted fly Speed and that nothing else relies on `actorSpeedsOf(actor).fly` there before the call site changes; `actorSpeedsOf` itself is untouched.
- **The scan guard** (new test, the style of `tests/strike-damage-guard.test.mjs`): reads every `scripts/*.mjs` and fails when a file other than `fly-speed.mjs` reads a fly Speed directly: `movement?.speeds?.fly`, `speeds.fly`, or `type === "fly"` beside `otherSpeeds`. Allow-list (each with a one-line reason): `mount.mjs` and `npc-summon.mjs` (writers), `form-strikes.mjs` (all Speeds), and the `moverSpeedsOf` loop in `combat-leaves.mjs` (the form's per-mode Speeds, #1972). A new private copy fails with a message pointing at `scripts/fly-speed.mjs`; a test plants a copy in a string and proves the pattern catches it (no vacuous guard).
- **Left out:** `moverSpeedsOf` and its callers (`flyer-fall`, `flyer-takeoff`, `dungeon-combat.mjs`), and the lava and `terrain-modes.mjs` files (no private reader remains). `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| prepared fly Speed | `system.movement.speeds.fly` `{ value, base? }` (value includes granted Speeds) | absent | fly-speed.mjs header, #3694 |
| source | `_source.system.attributes.speed.otherSpeeds`: `[{ type, value }]` | the same | fly-speed.mjs |
| actorSpeedsOf | per-type `base` numbers (`form-strikes.mjs:48`) | falls back to source | form-strikes.mjs:48-65 |
| carry | `targetActor` an actor/token actor | n/a | npc-carry.mjs:245-304 |

## Review Focus

- `flySpeedOf` returns the number for a prepared actor and a compendium-shaped one and 0 for neither; a rule-granted fly Speed counts.
- `npc-carry`'s fly-only-if-carried-can-fly rule answers as before on live data; a compendium-shaped carried creature with a source fly entry now counts as flying.
- Called Shot's `flying` fact: true only with a fly Speed and elevation above 0; unchanged for innate fly; Task 1 states the rule-granted case.
- The scan guard fails on a planted private copy and passes on the repository with the allow-list.

## File Structure

- Modify `scripts/fly-speed.mjs`, `scripts/npc-carry.mjs`, `scripts/called-shot.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend the fly-speed, carry and called-shot tests; create `tests/fly-speed-reader-guard.test.mjs`.

---

### Task 1: Check the two differences

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1: Read** `hasFlySpeed` callers (`grep -n hasFlySpeed scripts/*.mjs`) for any reliance on the value-less source `fly` entry; read `actorSpeedsOf`'s `base` versus the prepared `value` for a rule-granted fly Speed (does `speeds.fly.base` exist, and does Called Shot's old answer differ?) and confirm `actorSpeedsOf(...).fly` has no other use in `called-shot.mjs`.
- [ ] **Step 2: Live read (ops-verifier, read-only):** a scratch creature with a BaseSpeed fly rule: `speeds.fly.value` and `.base`.

### Task 2: The shared reader, the two call sites and the guard

**Files:** Modify `scripts/fly-speed.mjs`, `scripts/npc-carry.mjs`, `scripts/called-shot.mjs`, docs; Create `tests/fly-speed-reader-guard.test.mjs`; Test the fly-speed, carry and called-shot tests.

**Interfaces:**
- Produces: `flySpeedOf(actor): number`; `hasFlySpeed(actor): boolean` (unchanged signature).

- [ ] **Step 1: Write the failing tests:** `flySpeedOf` for a prepared flying actor, a compendium-shaped one (`otherSpeeds`), neither, a rule-granted prepared value, and a broken actor (0, no throw); `hasFlySpeed` agrees; `npc-carry` with a live-shaped and a compendium-shaped carried creature; Called Shot's `flying` true only with a fly Speed and elevation above 0 for both shapes; the scan guard fails on a planted private copy (string fixture) and passes on the repository.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/fly-speed*.test.mjs tests/npc-carry*.test.mjs tests/called-shot*.test.mjs tests/fly-speed-reader-guard.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** `flySpeedOf`, re-express `hasFlySpeed`, move the two call sites and add the guard with its allow-list.
- [ ] **Step 4: Run to verify pass:** the same files, the `landAfterTimedFlight` tests (`grep -ln landAfterTimedFlight tests/*.test.mjs`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `npc-carry.mjs` and `called-shot.mjs` import the `fly-speed.mjs` leaf; the #3696 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Commit** `git commit -m "refactor(#3775): one reader for a creature's fly Speed"`.

## Gate

- Targeted tests, the new scan guard, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- No live check needed beyond Task 1's read (a refactor with unchanged answers on live data); the ticket may close on CI.

## Self-review

- Spec coverage: `flySpeedOf` and `hasFlySpeed` (Task 2); the two call sites (Task 2); the scan guard with the allow-list (Task 2); `moverSpeedsOf` and the lava/terrain files left out; the four spec tests (Task 2).
- Found beyond the spec: `actorSpeedsOf` reads `base` while the shared reader reads `value`, a possible behaviour difference for Called Shot's rule-granted case (checked in Task 1); the old source fallback counted a value-less `fly` entry as true.
- Left to code reads at implementation: Task 1's two findings and the guard's exact regexes.
- Types: `flySpeedOf`, `hasFlySpeed` are named the same in every task.
