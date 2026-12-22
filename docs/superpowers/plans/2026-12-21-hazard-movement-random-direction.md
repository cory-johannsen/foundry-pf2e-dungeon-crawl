# Hazard Capability D: Hazard Movement and a Random Direction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reviewed hazard routine can move the hazard (a random cardinal direction or toward the nearest creature), and a move can save-and-damage the creatures on its path; this runs Spinning Blade Pillar and Flensing Blades.

**Architecture:** A new `move` step kind in `hazard-turn.mjs`'s routine table; a new leaf `scripts/hazard-move.mjs` holds the pure path planner and the 1d4 mapping; the existing save machinery (`runSaveStep`, capability B) applies the path save. Two reviewed rows and two audit flips.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-hazard-movement-random-direction-design.md` (Refs #3447, #3251, #3028, #3451).

**Depends on:** nothing unmerged (capabilities A and B built, PR #3390).

## Global Constraints

- Step shape: `{ action: "move", feet, direction: "randomCardinal" | "towardNearest", saveOnPath? }`, validated in the style of `validateSaveStep` (`hazard-routine-save.mjs:75`); a bad row is dropped with a problem and the rest load.
- The 1d4 maps 1 to 4 onto **north, east, south, west in that order** (the text gives no mapping; a specifier call). The card shows the roll and the direction. `towardNearest` (Flensing Blades, whose text names no direction) heads for the nearest living creature (a specifier call); the GM redirects through the existing GM-card path.
- A move stops **before a wall** (the module's existing wall-edge checker, `blockedEdgesFromWalls` in `pathfinding.mjs:241`) and **before a square held by a creature or another hazard**. The token moves with `{ teleport: true }` (never a wall-constrained update, #141/#87).
- The path save (Flensing Blades): Reflex DC 33, `(2d10+10)[slashing]`; critical success unaffected; success half; failure full plus 1d10 bleed; critical failure double plus 1d10 bleed and Wounded 1. Applied once per move action to each creature the path crosses; a creature crossed by two actions saves twice.
- Spinning Blade Pillar: Strike each adjacent creature, move 10 ft in a random direction, Strike each adjacent creature; no multiple attack penalty. Rising Pillar, Whirling Blades (reactions) and the disable-success movement reduction stay with the GM (reviewer notes). Telekinetic Swarm Trap stays a GM card until #3451 (H); its audit reason is rewritten to name H.
- Hazard code stays out of `dungeon-combat.mjs` (#2388). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard actor | `type: "hazard"`, `system.details.routine` HTML; items `melee` (Spinning Blade) and `action` | pack `hazards/spinning-blade-pillar.json`, `flensing-blades.json` (read at planning; the random roll is `[[/gmr 1d4 #Direction]]`) | the pack |
| hazard token | a TokenDocument with numeric `x`, `y`, `width`, `height` in pixels; speed 10 ft is on the actor, the step carries its own `feet` | n/a | hazard-area.mjs:31 |
| routine step | `{ action: "trigger" \| "save", targets }` today; `routineTargets` re-reads `combatant.token` per step, so a move is seen by later steps | same | hazard-turn.mjs:146-190 |
| walls | `scene.walls` documents, converted by `blockedEdgesFromWalls(walls, gridSize)` | n/a | pathfinding.mjs:241 |

## Review Focus

- A 10-foot straight move stops at a wall and stops before a creature (no overlap, no pass through).
- The 1d4 mapping covers all four directions (rolls 1, 2, 3, 4).
- Spinning Blade Pillar's second Strike round uses adjacency **after** the move (the step order and a fresh token position).
- Flensing Blades' path save hits only crossed creatures, once per move action, and a creature crossed twice saves twice.
- A hazard with no scene/no room or no walls data stays a GM card; a changed text disables the row.
- A move of 0 squares (blocked at once) still posts the card and runs the later steps.

## File Structure

- Create `scripts/hazard-move.mjs`, `tests/hazard-move.test.mjs`.
- Modify `scripts/hazard-turn.mjs` (the step kind and its validation), `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`, `docs/architecture.md`, GROUPS.

---

### Task 1: The pure planner

**Files:** Create `scripts/hazard-move.mjs`, `tests/hazard-move.test.mjs`.

**Interfaces:**
- Produces: `DIRECTIONS = ["north","east","south","west"]`; `directionForRoll(n: 1|2|3|4): string`; `planHazardMove(scene, token, { direction, feet, creatures = [], hazards = [], walls = scene?.walls }): { squares: Array<{x,y}>, final: {x,y}, crossed: string[] }` (pixel top-left of each square crossed; `crossed` the ids of creatures whose squares the path crosses, in order); `nearestDirection(token, creatures): string | null` (the cardinal axis with the larger gap to the nearest creature). Pure; imports only `pathfinding.mjs`.

- [x] **Step 1: Write the failing tests** (a scene with a wall segment, tokens with `x, y, width, height`, grid size 100): a 10-foot (2-square) move stops before a wall edge after 1 square and reports 1 square; stops before a creature's square and reports it is **not** crossed (it blocks) — `crossed` is for creatures a larger-than-one hazard footprint sweeps past, so cover the case of a 2x2 hazard moving beside a 1x1; `directionForRoll` maps 1..4 to north/east/south/west and throws on 0 and 5; a 30-foot move on open ground crosses 6 squares; `nearestDirection` picks the dominant axis and returns null with no creatures.
- [x] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-move.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** the four exports; walk one square at a time, test the edge with the wall checker (read `blockedEdgesFromWalls`'s return shape and use its predicate; do not re-implement wall geometry) and the footprint overlap with `footprint`/`overlaps` from `placement.mjs`.
- [x] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [x] **Step 5: Commit** `git commit -m "feat(#3447): the hazard move planner and the 1d4 direction mapping"`.

### Task 2: The `move` step, the rows and the audit

**Files:** Modify `scripts/hazard-turn.mjs`, `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json`; Test the existing hazard-turn tests plus `tests/hazard-turn-move.test.mjs`.

**Interfaces:**
- Consumes: Task 1's exports, `runSaveStep` (capability B).
- Produces: step `{ action: "move", feet, direction, saveOnPath? }` accepted by `validateRoutineTable`; `runRoutine` handles it (returns the move as one counted step); `deps.rollDirection?: () => 1|2|3|4` (defaults to a `1d4` roll posted to chat) and `deps.moveToken?: (token, {x,y}) => Promise<void>` (defaults to `token.update({x,y},{teleport:true})`).

- [x] **Step 1: Write the failing tests** (live-shaped: a hazard actor `type: "hazard"`, `isComplex`, routine HTML, a combat with creature and hazard combatants, scene walls): the validator accepts a good move step and rejects a missing `feet`, an unknown `direction` and a `saveOnPath` that fails `validateSaveStep`; `runRoutine` on the Spinning Blade Pillar row triggers the Strike at the creatures adjacent **before** the move, moves the token, then Strikes the creatures adjacent **after** it (a creature adjacent only after the move is hit only in the third step); Flensing Blades' three moves each save only the creatures crossed in that move, once per move; a blocked move (wall at once) runs the later steps; a hazard whose scene has no walls array still runs a `towardNearest` move; a changed routine text matches no row.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-turn-move.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the validation (`validateMoveStep(step, allowedDirections)` in the style of `validateSaveStep`) and the `runRoutine` branch: choose the direction (`randomCardinal` via `deps.rollDirection` and `directionForRoll`; `towardNearest` via `nearestDirection`), post one card line with the roll and direction, plan, move with `deps.moveToken`, then run `saveOnPath` through `runSaveStep` with `targets` = the crossed creatures' combatants. The two rows go in `data/hazard-routines.json` with hashes computed from the pack text (never typed from memory): Spinning Blade Pillar = trigger(adjacent), move(10, randomCardinal), trigger(adjacent); Flensing Blades = three `move` steps of 30 ft `towardNearest`, each with the Reflex DC 33 `saveOnPath`, `damage` `2d10+10` slashing and the four degrees from Global Constraints. The reviewer notes name what stays with the GM. Flip the two audit rows to `entered` with reasons and rewrite the Telekinetic Swarm Trap reason to name #3451.
- [x] **Step 4: Run to verify pass:** the new test, the existing hazard-turn, hazard-routine-save and hazard-routine-audit tests, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [x] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-move.mjs` is a leaf imported by `hazard-turn.mjs`; GROUPS and prose; no Mermaid edit.
- [x] **Step 6 (skipped by this worker; the ops-verifier runs it): Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Spinning Blade Pillar in a module room next to a wall: its turn shows the roll and direction, the token moves and stops at the wall, and the third step Strikes the creatures adjacent after the move.
- [x] **Step 7: Commit** `git commit -m "feat(#3447): the hazard move step, Spinning Blade Pillar and Flensing Blades"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `move` step and validation (Task 2); `hazard-move.mjs` planner, wall and creature stopping, `teleport: true` (Tasks 1-2); `randomCardinal` mapping and card (Tasks 1-2); `towardNearest` (Task 1 `nearestDirection`, Task 2); the per-move path save through capability B (Task 2); the two rows and the audit incl. Telekinetic (Task 2); the five tests the spec lists (Tasks 1-2).
- Left to code reads at implementation: `blockedEdgesFromWalls`'s exact return shape (Task 1 Step 3) and how the hazard turn's `deps` reach `runRoutine` for `rollDirection` and `moveToken` (Task 2).
- Types: `directionForRoll`, `planHazardMove`, `nearestDirection`, `DIRECTIONS`, the `move` step and its two deps are named the same in every task.
