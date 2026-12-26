# Use-Frequency Burst Rows: Grem-a-pult, Firecracker Salvo, Storm of Paper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three basic-burst rows that waited on use frequency go live (Grem-a-pult, Firecracker Salvo, Storm of Paper), and the `selfHpLoss` rider (#3649) gets its missing wiring: a new leaf `scripts/hp-loss.mjs` that reduces current HP as HP loss (not damage), wired as `core.applyHpLoss`.

**Architecture:** `scripts/hp-loss.mjs` exports `applyHpLoss(actor, amount, { applyDefeat })` (a direct `system.attributes.hp.value` write, the corpselight wisp precedent) and the `BASIC_BURST_CORE` line in `dungeon-combat.mjs` gains `applyHpLoss` as a one-line call-through with the core's defeat function; the three rows join `data/npc-basic-burst-saves.json` using the merged vocabulary (riders with durations #3649, row `frequency` #3653, `size: [{ feet, whenSegmentsAtMost }]` #3650).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-use-frequency-burst-rows-design.md` (Refs #3797, #3649, #3650, #3653, #2833).

**Depends on:** the basic-burst family on `main` (#3647 to #3653 merged; confirm with `git log origin/main -- scripts/npc-basic-burst.mjs`). Shares the validator, executor, `BASIC_BURST_CORE` and `data/npc-basic-burst-saves.json` with any open basic-burst PR (#3718, #3726, #3729): rebase on `main`.

## Global Constraints

- **HP loss reading (the specifier's call where the book is silent, named in the PR):** "loses N Hit Points" is not "takes damage": it reduces current HP only; temporary HP and resistances play no part; no `applyDamage`, no damage card, no damage-taken record. `applyHpLoss(actor, amount, { applyDefeat })` writes `system.attributes.hp.value` to `Math.max(0, hp - amount)` and calls the injected defeat when the result is 0; it rolls nothing (the executor's `selfLoss` rolls the formula once and passes the total); an unreadable HP or a non-positive amount does nothing; never throws. The corpselight wisp (`corpselight-hooks.mjs` ~140) is the precedent.
- **The direct-writes guard:** `tests/damage-taken-direct-writes.test.mjs` counts `"system.attributes.hp.value":` writes per file; `hp-loss.mjs` adds ONE new row `'hp-loss.mjs': [['hp-loss', 1, 'applyHpLoss (#3797): "loses N Hit Points" is HP loss, not damage']]` (RAW: not damage, as the corpselight row). The `applyDamage` `final: true` route is only the fallback, if Task 1 shows a direct write is impossible on a swarm or troop actor; it would then record as damage, a deviation flagged to the owner.
- **The rows** (each hash-pinned with `descriptionHash` computed by a throwaway script from the real item, never typed; the item's action count read from the item):
  - **Grem-a-pult** (Gremlin Swarm, 2 actions): 5-ft burst within 30 ft, 3d6 bludgeoning, Reflex DC 21 basic; a critical failure gives Clumsy 1 for 1 round; then `selfHpLoss` `1d4`; row `frequency { max 1, per "round" }` (the item's own frequency is null).
  - **Firecracker Salvo** (Bill-Band, 2 actions): 10-ft burst within 60 ft, 1d12 sonic, Reflex DC 19 basic; failure or critical failure gives Dazzled for 1 round; `size` 5 ft at 2 or fewer segments; once per round, structured on the item.
  - **Storm of Paper** (Willowshore Waldgeist, 2 actions): 20-ft burst within 90 ft, 8d6 slashing, Reflex DC 24 basic; a critical failure gives Slowed 1 for 1 round; once per day, structured on the item (the counter is restored by rest).
- **Left out:** other creatures' HP-loss text (each needs its own `selfHpLoss` row) and temporary-HP interaction beyond the plain reading. `dungeon-combat.mjs` gets only the core line. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| HP | `actor.system.attributes.hp.value` / `.max` / `.temp` numbers | same | corpselight-hooks.mjs:138 |
| swarm / troop actors | an unlinked token actor, possibly with segments | n/a | Task 1 |
| the executor call | `core.applyHpLoss(combat, combatant, amount)` (npc-basic-burst-execute.mjs `selfLoss`) | n/a | npc-basic-burst-execute.mjs:368 |
| defeat | the combat core's defeat function (`applyDefeatIfReducedToZero`/`killCombatant`), called with the combatant | n/a | corpselight-hooks.mjs:143 |
| row fields | `riders`, `frequency`, `size` arrays as the merged validator accepts | n/a | npc-basic-burst.mjs:152-165 |

## Review Focus

- Grem-a-pult: current HP drops by the 1d4, temporary HP and resistances are untouched, a loss past 0 stops at 0 and calls the defeat once, and no damage card posts.
- A second use in the same round is not offered; it is offered again next round.
- Firecracker Salvo: a 5-ft burst at 2 segments and 10-ft at 3; Dazzled on failure and critical failure.
- Storm of Paper: not offered a second time the same day; offered again after a rest.
- Changed pack text disables each row; the direct-writes guard passes with the new classified row.

## File Structure

- Create `scripts/hp-loss.mjs`, `tests/hp-loss.test.mjs`.
- Modify `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs` if needed, `tests/damage-taken-direct-writes.test.mjs`, the `BASIC_BURST_CORE` line in `scripts/dungeon-combat.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Live read of an HP write and the defeat call

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Live read (ops-verifier, zz scratch scope, one scratch write):** on an unlinked Gremlin Swarm token actor, write `system.attributes.hp.value` through `actor.update`, then read it back (does it stick, is it clamped, what does the troop-segment case do); name what the defeat call needs (`applyDefeatIfReducedToZero(target)`), and read each of the three items (action count, text, `frequency`) to confirm the pinned values and compute the hashes. If a direct write is impossible, record it and use the `applyDamage` `final: true` fallback with a flagged deviation.

### Task 2: The leaf and the wiring

**Files:** Create `scripts/hp-loss.mjs`, `tests/hp-loss.test.mjs`; Modify `tests/damage-taken-direct-writes.test.mjs`, the core line.

**Interfaces:**
- Produces: `applyHpLoss(actor, amount, { applyDefeat }?): Promise<{ lost, hp }>`; `BASIC_BURST_CORE.applyHpLoss(combat, combatant, amount)`.

- [ ] **Step 1: Write the failing tests** (real-shaped swarm actors): HP drops by the amount with temp HP and resistances untouched; a loss past 0 stops at 0 and calls `applyDefeat` once; no `applyDamage`, no damage card, no damage-taken record; an unreadable HP or amount 0 does nothing; the direct-writes guard expects exactly the new `hp-loss.mjs` row; `core.applyHpLoss` calls the leaf with the combatant's actor and the core's defeat.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hp-loss.test.mjs tests/damage-taken-direct-writes.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the guard row and the one-line core addition.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/damage-taken*.test.mjs`, `tests/combat-module-cycles.test.mjs`, the source-pin tests that `readFileSync` `dungeon-combat.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3797): HP loss as its own write"`.

### Task 3: The three rows

**Files:** Modify `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs` if needed; Test the `npc-basic-burst*` tests.

- [ ] **Step 1: Write the failing tests** (the real Gremlin Swarm, Bill-Band and Willowshore Waldgeist items on unlinked actors): each row validates and its hash matches the real item; Grem-a-pult's clumsy 1 on a critical failure only and the 1d4 loss after the burst through `core.applyHpLoss`; the once-per-round gate blocks a second use and releases next round; Firecracker's 5/10 ft shrink and Dazzled on both failure degrees; Storm of Paper's once-per-day gate and Slowed 1 on a critical failure; changed text disables each; the audit tool counts all three covered.
- [ ] **Step 2: Run to verify failure:** the same files. Expected: FAIL.
- [ ] **Step 3: Implement** the three rows from the real items with the Task 1 hashes.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/npc-basic-burst*.test.mjs`, the source-pin tests and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hp-loss.mjs` imported by the combat core line; the basic-burst paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Gremlin Swarm uses Grem-a-pult: foes in the burst save, the swarm loses its 1d4 HP with no damage card, a second use the same round is not offered; a scratch Bill-Band's Firecracker Salvo at 2 and 3 segments; a scratch Willowshore Waldgeist's Storm of Paper once, not again that day.
- [ ] **Step 7: Commit** `git commit -m "feat(#3797): Grem-a-pult, Firecracker Salvo and Storm of Paper"`.

## Gate

- Targeted tests, the direct-writes guard, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the leaf and its guard row (Task 2); the core wiring (Task 2); the three rows with their durations, frequencies and shrink (Task 3); Task 1's live read and the fallback; HP loss named as the specifier's reading where the book is silent; the six spec tests (Tasks 2-3).
- Found beyond the spec: the guard counts `"system.attributes.hp.value":` strings per file, so a new file needs its own row; the executor's `selfLoss` already rolls the formula and calls `core.applyHpLoss`, so no executor change is needed.
- Left to code reads at implementation: Task 1's actor-write result, the core's defeat function name and each item's real `frequency`.
- Types: `applyHpLoss`, `applyDefeat`, `BASIC_BURST_CORE`, `selfHpLoss` are named the same in every task.
