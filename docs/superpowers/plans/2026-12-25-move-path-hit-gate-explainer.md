# Move Path-Hit Gate Explainer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `explainNpcAbilityGates`'s `moveRow` explains why a `moveSave` move ability is not offered: the unroutable pair, the route that catches no enemy (with the nearest enemy and how far off it is), and the whole-ability skip, so such an ability no longer ends "unexplained".

**Architecture:** `moveRow` in `scripts/npc-ability-gates.mjs` (read-only) re-runs, per posture and target, the same functions `computeNpcMoveEntries` (`combat-leaves-4.mjs` 4012-4036) calls: `planNpcMove`, `moveSaveSetFor` (`setFor` of `npc-move-save.mjs`), `moveSaveSetOpts`, `scorePathHits`. Nothing in `computeNpcMoveEntries` changes. A parity test guards drift.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-move-path-hit-gate-explainer-design.md` (Refs #3676, #2809, #2380).

**Depends on:** nothing unmerged.

## Global Constraints

- **Reasons (exact shapes):** unroutable pair: `plan: <posture> vs <target>: <planNpcMove's own reason>`; route catches no enemy: `path-hit: <posture> vs <target>: the planned path (<n> squares) catches no enemy within <reach> ft of its squares; nearest enemy: <name>, <k> squares beyond the path's reach`; no pair survives: one summary `path-hit: no posture and target pair has a route that catches an enemy`. At most 6 pair lines, then `(+N more)`.
- **Scope:** `plan.moveSave` plans only, and only when the ability is not offered, the cost fits (`descriptor.cost <= actions`) and the earlier gates (cost, speed, frequency, recharge) do not already explain it is a separate concern: the path-hit reasons are added whenever the entry is missing and the cost fits, as the existing `plan:` block does. A `pathDamage` plan has no gate and prints nothing here; the existing teleport and required-end-Strike `plan:` block is unchanged.
- **Same reads:** a `moveSave` pair is evaluated exactly as the offer does: `planNpcMove(combat, combatant, descriptor, posture, target)`, then `path = [planned.walk.start, ...planned.walk.waypoint.steps]`, then `scorePathHits(moveSaveSetFor(plan.moveSave.entry, combat, combatant, path, moveSaveSetOpts(gridSize, gridDistanceFt)), (c) => enemyIds.has(c.id))`; a pair with `hits.enemies` of 0 gets the path-hit line. `gridSize` and `gridDistanceFt` are the same reads the offer makes; `enemyIds` is `new Set(combatantOpponents(combat, combatant).map((c) => c.id))`.
- **Nearest-enemy hint:** the smallest footprint-aware gap in squares between any path square and an enemy token (`footprintGapSquares`, `combat-primitives.mjs`), minus the move's reach (`moveSaveSetOpts`' reach in squares), floored at 0; read only. No enemy on the scene: "no enemy on the scene".
- **Parity:** the explainer prints no path-hit reason exactly when `computeNpcMoveEntries` offers the ability (for a `moveSave` plan that passes the other gates).
- Imports into `npc-ability-gates.mjs`: `moveSaveSetFor` from `npc-move-save.mjs`, `affectedCreaturesAlongPath`/`scorePathHits` from `npc-move-parse.mjs` (already imports `npcMoveBudget`), `moveSaveSetOpts` from `combat-leaves-4.mjs` (already imported from there); confirm no cycle. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| plan | `descriptor.plan.moveSave = { entry, ... }` from the reviewed move-save row | the pack item text, parsed | combat-leaves-4.mjs:4032 |
| planned route | `planNpcMove(...)` returns `{ ok, walk: { start, waypoint: { steps } } }` or `{ ok: false, reason }` | n/a | combat-leaves-4.mjs:4019 |
| enemies | `combatantOpponents(combat, combatant)` Combatant documents; `token` on scene | n/a | npc-ability-gates.mjs imports |
| grid | `combat.scene.grid.size` px, `.distance` ft; `ctx.gridDistanceFt` | n/a | npc-ability-gates.mjs moveRow ctx |
| carrier | a creature with a `moveSave` move item from the real pack (Task 1 names it) | the pack item | Task 1 |

## Review Focus

- An enemy beside the path: no path-hit reason and the ability is offered (parity).
- No enemy near the path: the `path-hit` line names the nearest enemy and the gap; an unroutable pair prints `plan: ...` with the planner's reason.
- The "unexplained" line no longer appears for an ability that fails only this gate; it still appears when nothing explains it.
- More than 6 pairs: 6 lines and `(+N more)`; no enemies at all: the hint says so and nothing throws.
- A `pathDamage` plan, a non-`moveSave` plan and an offered ability print exactly what they print today.
- Read-only: nothing is created, no state is written.

## File Structure

- Modify `scripts/npc-ability-gates.mjs`, `docs/architecture.md`.
- Extend `tests/npc-ability-gates.test.mjs`; create `tests/npc-ability-gates-path-hit.test.mjs`.

---

### Task 1: Name the carrier and read the live shapes

**Files:** none (read-only; results go in the PR body and the test header comment).

- [ ] **Step 1: Find a real carrier:** `grep -rln "moveSave" data/npc-move-save*.json` for the reviewed rows, then the pack creature carrying the first one with a Wailing Dive-style move (the Kongamato, `pathfinder-bestiary-3/kongamato.json`, carries Wailing Dive per a pack grep; confirm its row exists and record the row key). Record the live shape of `descriptor.plan.moveSave`, `planNpcMove`'s return and `moveSaveSetOpts`' reach from a read of the sources named in the table.

### Task 2: The explainer

**Files:** Modify `scripts/npc-ability-gates.mjs`; Test `tests/npc-ability-gates-path-hit.test.mjs`, `tests/npc-ability-gates.test.mjs`.

**Interfaces:**
- Produces: `pathHitReasons({ combat, combatant, descriptor, plan, ctx }): string[]` (exported for the test; the lines above, the cap and the summary); `nearestEnemyGap(path, enemies, gridSize, reachSquares): { name, squares } | null`.

- [ ] **Step 1: Write the failing tests** (an unlinked Task 1 carrier from the real pack item in the live shape, with enemies in range and out of range): an enemy beside the path gives no `path-hit` line and `computeNpcMoveEntries` offers the ability (the parity assertion, run over the same fixtures); no enemy near the path prints the `path-hit` line with the nearest enemy's name and gap and the summary line; an unroutable pair prints `plan: ...` with the planner's reason; the "unexplained" line is absent for an ability failing only this gate and present when nothing is wrong with the fixtures but the printout is stubbed empty; 8 failing pairs print 6 lines and `(+2 more)`; no enemies prints "no enemy on the scene" and does not throw; `nearestEnemyGap` is footprint-aware (a 2x2 enemy) and floors at 0; a `pathDamage` plan prints nothing new; the existing `npc-ability-gates.test.mjs` cases are unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-ability-gates-path-hit.test.mjs tests/npc-ability-gates.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the two functions in `npc-ability-gates.mjs` and call `pathHitReasons` from `moveRow` when `plan.moveSave` and the entry is missing and the cost fits, before the "unexplained" fallback; the loop mirrors the offer's (`approach`, `retreat`) over `rawOpponents`/targets the offer uses (the same `targets` list the offer builds; read it from `computeNpcMoveEntries`'s own target source rather than a new filter).
- [ ] **Step 4: Run to verify pass:** the two files, `tests/npc-move-save*.test.mjs`, `tests/agent-candidates-npc-move.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the #2970 paragraph (the explainer now prints the move-save path-hit gate), and `GROUPS` only if an import changed; no Mermaid edit.
- [ ] **Step 6: Commit** `git commit -m "feat(#3676): explain the move path-hit gate in the ability printout"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check by the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): run `explainNpcAbilityGates` on a scratch Task 1 carrier with no enemy near the path and read the `path-hit` line; move an enemy beside it and read no reason.

## Self-review

- Spec coverage: the three reasons and the cap (Task 2); the same reads and no offer change (Global Constraints, Task 2 Step 3); the nearest-enemy hint (Task 2); the parity test (Task 2 Step 1); `pathDamage` left out (tests); the four spec tests (Task 2).
- Found beyond the spec: `moveSaveSetOpts` already lives in `combat-leaves-4.mjs`, which `npc-ability-gates.mjs` imports, so only `moveSaveSetFor`, `affectedCreaturesAlongPath` and `scorePathHits` are new imports; the pair loop must use the offer's own target list so parity cannot drift.
- Left to code reads at implementation: Task 1's carrier row and the live shapes.
- Types: `pathHitReasons`, `nearestEnemyGap`, `moveSaveSetFor`, `scorePathHits` are named the same in every task.
