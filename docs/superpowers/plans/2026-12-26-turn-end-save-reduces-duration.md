# Turn-End Save That Reduces a Duration (Paralyze) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Paralyze's critical failure ("Paralyzed for 4 rounds; at the end of each of its turns it can attempt a new Will save to reduce the remaining duration by 1 round, or end it entirely on a critical success") is automated for creatures the module plays: a new record field `turnEndReduceSeconds` makes the end-of-turn save shorten the effect, and #3685's Paralyze row writes the record.

**Architecture:** `ongoing-schedule.mjs` `resolveTurnEndSave` (#2764) gains a branch for records carrying `turnEndReduceSeconds`; `spell-degree-cast.mjs` (#3685, merged) gains a small record writer called after `core.applyDegree` for a degree whose row carries `turnEndSave`; `data/spell-degree-rows.json` Paralyze's critical failure gains `turnEndSave: { stat: "will", reduceRounds: 1 }`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-turn-end-save-reduces-duration-design.md` (Refs #3799, #3685, #2764, #2765).

**Depends on:** #3685 (merged: `castSpellDegreeRow`, the Paralyze row with `durationSeconds: 24` and a `gmNote`).

## Global Constraints

- **Rules text (pack, Paralyze, rank 3):** Critical Failure: Paralyzed 4 rounds, a new Will save at the end of each of its turns "to reduce the remaining duration by 1 round, or end it entirely on a critical success". Failure: Paralyzed 1 round. Success: Stunned 1.
- **`turnEndReduceSeconds`** (positive number) on a `turnEndSave: true` record: critical success ends the effect (`endOngoing`, with `dropExpiry`); success subtracts the field from `record.expiresAt` and from the matching `npcAbilityExpiry` entries (`expiresAtWorldTime`), and ends it through `endOngoing` when 0 or less remains; failure and critical failure change nothing. Records without the field behave exactly as before (Spray Pollen "success ends"; False Foe's `endTurnSave` "critical success only").
- **Record writer in `spell-degree-cast.mjs`:** `turnEndSave: true`, `save { stat, dc }` with the caster's spell DC at cast time (the `dc` already read in `castSpellDegreeRow`), `expiresAt` four rounds out in world seconds, `turnEndReduceSeconds: 6` (`reduceRounds` x 6), `sourceAbility` the row name, and the granted condition ids; the shape is whatever `recordsOf` and `endOngoing` read (Task 1 states it).
- **Player-character targets** get the existing GM whisper in `resolveTurnEndSave`, reworded to say a success shortens by 1 round and a critical success ends it; the record stays. The row's #3685 `gmNote` stays only for a degree without the new field (Paralyze's note is dropped, since the record now carries it).
- **One post line per save**, e.g. "Goblin succeeds the Will DC 22 save: Paralyze shortens to 2 rounds."
- **Left out:** other spells with the same shape (add the field to their row when one needs it); Paralyze's Stunned 1 success stays with #3685's row. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| ongoing record | an `ongoing` flag on the carrier's effect item, read by `recordsOf(actor)` (`{ effect, record }`) | n/a | ongoing-schedule.mjs:38 |
| `expiresAt` | world seconds | n/a | ongoing-schedule.mjs:128 |
| expiry entry | `combat.flags.<module>.npcAbilityExpiry[]`: `{ targetId, source, conditionSlug, expiresAtWorldTime, ... }` | n/a | ongoing-schedule.mjs:249, combat-leaves.mjs:3488 |
| spell DC | `entry.statistic.dc.value` | n/a | spell-degree-cast.mjs:~186 |
| outcome | `"criticalSuccess" | "success" | "failure" | "criticalFailure"` | n/a | resolveTurnEndSave |

## Review Focus

- A success on a 4-round Paralyze leaves 3 rounds on the record and the expiry entry; one round left and a success ends it.
- A critical success ends it; a failure and critical failure change nothing.
- Spray Pollen and False Foe behave as before (records without the field).
- A player-character target gets the reworded whisper and the record stays.
- The DC on the record is the caster's spell DC at cast time, not the target's.

## File Structure

- Modify `scripts/ongoing-schedule.mjs`, `scripts/spell-degree-cast.mjs`, `data/spell-degree-rows.json` (and its schema), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS if needed; tests in `tests/ongoing-schedule*.test.mjs` and `tests/spell-degree-cast.test.mjs`.

---

### Task 1: Read the store, the record shape and the #3685 whisper

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read `recordsOf`, `endOngoing` and `endOngoingRecord` (`ongoing-schedule.mjs:38-80`) and a creator of a `turnEndSave` record (`npc-ongoing-execute.mjs`) and state the record's required fields and where it is stored; read `recordNpcAbilityExpiry` / `dropExpiry` and confirm the `npcAbilityExpiry` entries can be rewritten in place (the flag is a plain array: an entry's `expiresAtWorldTime` is edited with one `setFlag`).
- [ ] **Step 2:** Confirm what #3685 did with the Paralyze whisper line: the row's critical failure carries a `gmNote` (`data/spell-degree-rows.json`, `castSpellDegreeRow` whispers it); nothing writes a recurring record today, so the writer is new work. Also read what `core.applyDegree` returns (the granted item and expiry entry ids) so the writer can name them.
- [ ] **Step 3 (ops-verifier, read-only):** a live Paralyzed (4 rounds) effect from the module on a scratch creature: the effect item, the expiry entry and the record's stored form.

### Task 2: The reduce branch

**Files:** Modify `scripts/ongoing-schedule.mjs`; Test `tests/ongoing-schedule*.test.mjs`.

**Interfaces:**
- Produces: record field `turnEndReduceSeconds?: number`; `resolveTurnEndSave` handles it.

- [ ] **Step 1: Write the failing tests** (live-shaped unlinked carrier with the real Paralyzed effect): success shortens `expiresAt` and the expiry entry by 6 s and posts the shortened line; critical success ends it; failure and critical failure change nothing; a success with one round left ends it; a record without the field (Spray Pollen, False Foe) is unchanged; a player-character target gets the reworded whisper and the record stays.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/ongoing-schedule*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the branch in `resolveTurnEndSave` (the field's presence selects it; the existing success-ends path is the default) and the reworded whisper.
- [ ] **Step 4: Run to verify pass:** the same files plus `grep -ln ongoing-schedule tests/*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3799): a turn-end save can shorten an effect"`.

### Task 3: The Paralyze row writes the record

**Files:** Modify `scripts/spell-degree-cast.mjs`, `data/spell-degree-rows.json`, its schema/validator (`spellDegreeEntryProblems`); Test `tests/spell-degree-cast.test.mjs`, `tests/spell-degree-rows-table.test.mjs`.

**Interfaces:**
- Consumes: Task 2's `turnEndReduceSeconds`.
- Produces: degree field `turnEndSave: { stat, reduceRounds }` (validated); the writer called from `castSpellDegreeRow` after `core.applyDegree`.

- [ ] **Step 1: Write the failing tests:** the validator accepts `turnEndSave` and rejects a bad stat or `reduceRounds`; a critical failure writes the record with the caster's spell DC at cast time, `expiresAt` four rounds out, `turnEndReduceSeconds: 6` and the granted condition ids; other degrees write none; the Paralyze `gmNote` is gone from the critical failure; the row's hash is unchanged (the pinned pack text is not edited).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/spell-degree-cast.test.mjs tests/spell-degree-rows-table.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validator field, the Paralyze row edit and the writer (signature: `writeTurnEndRecord(target, item, degree, { dc, now, applied }): Promise<void>`).
- [ ] **Step 4: Run to verify pass:** the same files, `tests/ongoing-schedule*.test.mjs`, `tests/hazard-routine-cast*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the `ongoing-schedule.mjs` branch and `spell-degree-cast.mjs` writer in the #3449/#3685 paragraphs; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Wheel Of Misery casts Paralyze at a scratch creature (critical failure forced by the ops-verifier's own means): at the end of its turn a success shortens it by one round, a critical success ends it.
- [ ] **Step 7: Commit** `git commit -m "feat(#3799): Paralyze's turn-end save shortens the effect"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the field and its branch (Task 2); the row field and the record writer (Task 3); the reworded whisper for player characters (Task 2); one post line (Task 2); Task 1's store and whisper reads; the seven spec tests (Tasks 2-3).
- Found beyond the spec: #3685 merged with a `gmNote` only and writes no record, so the writer is new work, not an edit of an existing one; the `turnEndSave` row field needs the validator to accept it.
- Left to code reads at implementation: the record's stored form and the granted ids from `applyDegree` (Task 1).
- Types: `turnEndReduceSeconds`, `turnEndSave`, `writeTurnEndRecord` are named the same in every task.
