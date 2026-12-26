# Blood Tide: Pass-By Set, Damage Lines and a Cloak-Conditional Move Count Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Tide Giant's Blood Tide runs: it Swims (twice while the Cloak of High Tide is active) and each enemy it moves within 10 feet of takes 2d8 piercing and 2d6 bleed (DC 24 basic Reflex), once per use.

**Architecture:** The move-save family (`scripts/npc-move-save.mjs`, `scripts/npc-move-save-execute.mjs`, `data/npc-move-save-abilities.json`, 18 reviewed rows) gains a set `passby`, entry fields `foesOnly` and `damage`, and a state-conditional count `move.repeatWhen`. One new row, "Blood Tide".

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-blood-tide-passby-conditional-moves-design.md` (Refs #3849, #3729, #3815, #2380).

**Depends on:** #3729 (`cloakActive`, `scripts/cloak-of-high-tide.mjs`), merged. Shares the move-save validator and table with any open move-save PR: rebase.

## Global Constraints

- **Rules text (pack, tide-giant, Blood Tide, 2 actions, primal, water):** "The tide giant Swims, or Swims twice if their cloak of high tide is active. ... 2d8 piercing and 2d6 bleed damage (DC 24 basic Reflex save) to each enemy the giant moves within 10 feet of during their movement. Each creature can be affected only once during a single use."
- **Set `passby`** (add to `SETS`, `npc-move-save.mjs:15`) with `setParams.feet` (validated like `near`'s): every creature within N feet of the mover at any cell of the walk, start included, from `affectedCreaturesAlongPath(combat, mover, cells, { feet: N, gridSize, gridDistanceFt })` over ALL walked cells (as `adjacentSet` does with `"adjacent"`); deduped by id, which gives once per use across both Swims.
- **`foesOnly: true`** (optional, any set): drops the mover's own side, read the way the troop and ally-aware rows read disposition; a row without it is unchanged.
- **`damage: [{ formula, type }]`** (optional): rolled together once; each victim applies its degree's share through `applyBasicSaveDamage` with `areaDamageOptionsFor({ area: "burst" })`-style roll options as the basic-burst family does (#3647/#3649); degrees are the basic save (critical success none, success half, failure full, critical failure double). Blood Tide: `2d8 piercing`, `2d6 bleed` (the bleed damage type applied at once; the text does not say persistent, so none is invented). The validator rejects `damage` on a `strikeDamage` row.
- **`move.repeatWhen: { cloakActive: 2 }`:** `repeat` normally, 2 while `cloakActive(mover.actor)` is true, read when the plan is built (`moveSaveDescriptor`, line ~185); the cloak flips only at turn start so it cannot change mid-move. Add `repeatWhen` to the `noExtra` list at `npc-move-save.mjs:49`. A row without it plans exactly as today.
- **Row** "Blood Tide": `descriptionHash` computed by a throwaway script from the real item (never typed), cost 2, `modes ["swim"]`, `repeat 1`, `repeatWhen { cloakActive: 2 }`, `set "passby"`, `setParams.feet 10`, `foesOnly true`, Reflex DC 24, `aiOffered true`; changed pack text keeps it off. `overWaterOnly` is not set (the text says Swim, not a straight line over water; Task 1 confirms).
- **Left out:** other state-conditional counts (add a key to `repeatWhen` when one needs it). `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| cloak state | `actor.rollOptions.all["cloak-of-high-tide"]` boolean (`cloakActive`) | cloak-of-high-tide.mjs:21 |
| the walked path | the executor's `path` of cells after `walkedPath(start, steps, disrupted, here)` | npc-move-save-execute.mjs:20 |
| victims | combatants with `disposition`/side, `token.actor` | npc-move-save.mjs:231-290 |
| damage roll | one `Roll` per entry line, applied per victim by degree | basic-burst executor |

## Review Focus

- Cloak inactive: one Swim; active: two (the real roll option).
- An enemy passed within 10 ft is hit once even when passed on both Swims; an ally is not hit; one just outside 10 ft is not.
- Damage is 2d8 piercing plus 2d6 bleed with the basic-save share per degree.
- Changed text keeps the row off; the existing 18 rows plan and run unchanged.

## File Structure

- Modify `scripts/npc-move-save.mjs`, `scripts/npc-move-save-execute.mjs`, `data/npc-move-save-abilities.json`, its schema in `data/schema/` if present, `docs/architecture.md` only if imports change; tests `tests/npc-move-save*.test.mjs`.

---

### Task 1: Two reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read `applyMoveSave` and `finishMoveSave` (`npc-move-save-execute.mjs:34-160`) and how `repeat` becomes a multi-leg walk: confirm the affected set is built from the whole walked path across BOTH Swims (not per leg) so each creature is hit once; if it is per leg, state the one change needed (build once in `finishMoveSave`).
- [ ] **Step 2:** Read how the planner uses `overWaterOnly` (`combat-leaves-4.mjs:3710`, `npc-move-save.mjs:208`) and confirm Blood Tide needs none; read the real item text and compute the hash; confirm a Swim-only mode plans on a tide giant's Swim Speed.

### Task 2: The set, the fields and the row

**Files:** Modify the move-save validator, planner, executor and table; Test `tests/npc-move-save*.test.mjs`.

**Interfaces:**
- Produces: set `"passby"`, `passbySet(combat, mover, path, opts)`, entry fields `foesOnly`, `damage`, `move.repeatWhen`.

- [ ] **Step 1: Write the failing tests** (an unlinked tide giant with its real item, live-shaped): the cloak inactive gives one Swim and active two; an enemy passed within 10 ft is hit once even when passed twice; an ally is not hit; a creature just outside 10 ft is not; the damage is 2d8 piercing plus 2d6 bleed with the basic-save share per degree (all four degrees); the validator accepts the new fields and rejects `damage` on a `strikeDamage` row, a bad `repeatWhen` and `passby` without `feet`; a changed text keeps the row off; the existing 18 rows plan unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-move-save*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the set, `foesOnly`, the damage step, `repeatWhen` in the planner, the validator changes, and the data row with the Task 1 hash.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/cloak-of-high-tide*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` only if imports changed (the move-save paragraph otherwise gains a sentence); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Tide Giant uses Blood Tide with the cloak off (one Swim) and on (two); a scratch foe within 10 ft of the path takes the damage once, a scratch ally nothing.
- [ ] **Step 7: Commit** `git commit -m "feat(#3849): Blood Tide"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR if imports change.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `passby` set, `foesOnly`, `damage` and `repeatWhen` (Task 2); the row (Task 2); Task 1's two reads; the seven spec tests (Task 2).
- Found beyond the spec: the validator's `noExtra` list for `move` and `SETS` both need the new names; `repeatWhen` is the #3729 Task 3 count field, so the Blood Tide File request to the reporter is no longer needed.
- Left to code reads at implementation: Task 1's two answers.
- Types: `passby`, `foesOnly`, `damage`, `repeatWhen` are named the same in every task.
