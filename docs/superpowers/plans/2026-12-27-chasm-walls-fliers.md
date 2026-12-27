# Chasm Walls and Fliers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settle how generated chasm outline walls treat fliers. Chasm walls stay blocking for everyone for 1.0 (owner-approved limit). A live experiment decides whether a level-bound wall lets fliers cross; only if it does, chasm walls gain a `levels` binding and the pathfinder a flier test.

**Architecture:** Task 1 is a live read/write experiment on a scratch scene (no code). Task 2 is the documented limit (always). Task 3 runs only if Task 1 passes: `buildChasmWallData` (`scripts/encounter-maps.mjs:213`) adds the level binding, and the AI pathfinder's wall test reads a flier flag. Patches #3955's plan (`2026-12-26-generated-terrain-corridor-chasm-walls.md`; code on `main`: `createCorridorTerrain`, `buildChasmWallData`, `scripts/room-terrain-regions.mjs`).

**Tech Stack:** Foundry VTT 14.371, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-chasm-walls-fliers-design.md` (Refs #4008, #3955, #1043).

## Global Constraints

- **Decision (owner approved 2026-12-26):** chasm walls keep blocking for everyone (`move: NORMAL`, sight/light/sound `NONE`, flag `generatedTerrainWall { roomId, zoneIndex }`). The Region option is dropped (no move-cancelling Region behavior is documented in v14; it would lose the wall collision AI pathing relies on).
- **Facts checked live (read-only, v14.371):** every movement action except `displace` has `walls: "move"` (fly, climb, swim, burrow, jump, blink are all stopped); wall fields are `c, move, sight, light, sound, dir, door, ds, doorSound, threshold, animation, levels, flags` (no elevation or movement-action field); the live scene has 1 level; whether a level-bound wall ignores a token whose elevation is outside the level's range is **unverified**. `movementAction` is never persisted on a token (`scripts/mountain-stance.mjs`, `scripts/scripted-move.mjs`); what persists is `elevation`; the fly Speed is `system.movement.speeds.fly`; PF2e has no "flying" condition.
- **Deviation from RAW, recorded for the owner:** no PF2e text found says a chasm blocks fliers (a chasm is a fall hazard to non-fliers). Blocking fliers stays only as a named, owner-approved limit.
- **GM override stays and is documented:** a GM moves a flier across with the scripted move (`displace`), which skips walls. No AI "fly over" move is added (it would bypass every other wall). The AI paths around chasm walls like any wall.
- **Left out:** AI-chosen flights over a chasm; fall damage for walkers.
- Live writes (the test wall) belong to the ops-verifier in the zz scratch scope, on a scratch scene it creates and deletes; never the worker. `dungeon-combat.mjs` frozen (#2388): not touched. Agents never bump `module.json`.
- Architecture impact: none. Deployment impact: none if no `levels` binding is added; world reload (code under `scripts/`) if Task 3 runs.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| wall `levels` | a Scene Levels binding (set of level ids) on a WallDocument | Task 1 |
| token elevation | `token.elevation` (number), persisted | spec read; Task 1 |
| movement action | not persisted; only during a move | spec read |
| chasm wall data | `{ c, move, sight, light, sound, door, ds, flags }` | `encounter-maps.mjs:213-252` |

## Review Focus

- If Task 3 runs: a walker is still stopped by the chasm wall; a token above the level range crosses only if Task 1 showed it does; a token at ground level with a fly Speed not in use is stopped.
- Wall data is otherwise byte-identical (`move: NORMAL`, the flag, merged outline edges) and the re-run replacement by `generatedTerrainWall.roomId` still finds every wall.
- If Task 1 fails: no code changes, the limit is documented, the ticket records the result.

## File Structure

- Always: `docs/` note of the limit and the GM override (the file Task 2 names after reading `docs/` for the existing generated-terrain page).
- Only if Task 1 passes: modify `scripts/encounter-maps.mjs` (`buildChasmWallData`), the AI pathfinder's wall test (Task 3 Step 1 names it), `tests/generated-terrain-corridor-chasm.test.mjs`, and add `tests/chasm-wall-fliers.test.mjs`.

---

### Task 1: The level-bound wall experiment (live, ops-verifier, zz scratch scope)

**Files:** none; the result goes in a comment on #4008 and in the PR body.

- [ ] **Step 1:** On a scratch scene (created and deleted by the ops-verifier) add a second Scene Level with an elevation range, bind one test wall (`move: NORMAL`) to it, and note how the `levels` field is written.
- [ ] **Step 2:** Move a scratch token at elevation 0 and one above the level's range at the wall with the `walk` and `fly` movement actions (`token.move` or `testInsideRegion`-free path check via `token.checkCollision`/`CONFIG.Canvas.polygonBackends.move.testCollision`), and record: blocked or not, for each elevation and action.
- [ ] **Step 3:** Record the verdict: PASS only if the token above the range crosses and the one inside the range is stopped. Delete the scratch scene. Comment the table of results on #4008. A FAIL ends the plan at Task 2.

### Task 2: Document the limit

**Files:** the generated-terrain docs page (find with `grep -ril "generated terrain\|chasm" docs/`) and the #3955 plan's "Named limits" line.

- [ ] **Step 1:** Add the limit and the GM override: chasm walls stop everyone including fliers (a deviation from RAW the owner approved for 1.0); a GM moves a flier across with the scripted move (`displace`); Task 1's verdict.
- [ ] **Step 2: Commit** `git commit -m "docs(#4008): chasm walls block fliers, GM displace override"`. Docs-only PR when Task 1 fails.

### Task 3: Level binding and flier test (only if Task 1 is PASS)

**Files:** modify `scripts/encounter-maps.mjs`, the pathfinder wall test, `tests/generated-terrain-corridor-chasm.test.mjs`; create `tests/chasm-wall-fliers.test.mjs`.

**Interfaces:**
- Produces: `buildChasmWallData(zone, opts)` gains `opts.levelId` (default null: no binding, today's data) and sets `levels` to `[levelId]` when given; `isFlierMove(token, { speedsFly, elevation }): boolean` in a leaf the pathfinder imports (true when `elevation > 0` or the fly Speed is in use for the move).

- [ ] **Step 1: Write the failing tests** (live-shaped wall and token docs): the wall data with and without `levelId`; the pathfinder treats a chasm wall as passable only for `isFlierMove`; a walker and a ground-level non-flier are stopped; the re-run replacement still finds the walls.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/chasm-wall-fliers.test.mjs tests/generated-terrain-corridor-chasm.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above; name the pathfinder's wall test site by grep (`grep -n "sceneWallBlockedEdges\|wallBlocked" scripts/combat-primitives.mjs scripts/combat-leaves*.mjs`) and add the one flier branch there. A new `module.mjs` line, if any, obeys the module-load test.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope):** a generated chasm with the binding: a scratch flier above the range crosses, a walker is stopped.
- [ ] **Step 6: Commit** `git commit -m "feat(#4008): chasm walls level-bound for fliers"`.

## Gate

- Task 1 verdict recorded on #4008. If FAIL: docs-only, nothing deploys. If PASS: targeted tests, module-load, cycle and whole-`scripts/` scan guards pass; CI `test` green.
- **Deployment impact:** none (FAIL) or world reload (PASS). Architecture: none.
- Live check (Task 3 Step 5, PASS only); the ticket goes to `verification`.

## Self-review

- Spec coverage: the decision and RAW deviation (Global Constraints, Task 2); the experiment (Task 1); the conditional binding and flier test (Task 3); GM override documented (Task 2); AI unchanged (Constraints).
- Found beyond the spec: Task 1 must also record how `levels` is written on a wall; the pathfinder site is named only by grep because the spec names none.
- Left to the live experiment: the whole of Task 3.
- Types: `levelId`, `isFlierMove`, `generatedTerrainWall` named the same in every task.
