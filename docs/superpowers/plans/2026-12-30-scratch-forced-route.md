# Scratch Forced Route Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** GM-only, scratch-only `module.api.testing.forceRoute(combatId, combatantId, cells)` and `clearForcedRoute(combatId, combatantId)`: a held `zz` combat's mover walks the GIVEN cells through the real planner seam, executor and riders, so the verifier can cross both segments of one troop (#4432).

**Architecture:** Two new files. `scripts/scratch-forced-route.mjs` is an import-free leaf (the in-memory store plus `forcedWalkFor`, the seam) imported by `combat-leaves-4.mjs`; `scripts/scratch-forced-route-api.mjs` holds the guarded hooks and imports the scratch guards, so it is imported by `module.mjs` only (the guards sit above the combat leaves; one file would make a cycle). The seam is one line in `planNpcMove` at the plain-move `planPostureWalk` call (~3857). Every production helper reaches the leaf through `deps`.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-scratch-forced-route-design.md` (issue #4459; refs #4432, #4393, #4306, #4417, stays open as the tracker)

## Global Constraints

- Hooks: `forceRoute(combatId, combatantId, cells)` with `cells = [{ col, row }, ...]`, 1 to 12 entries, integer pairs >= 0, returns `{ ok: true, combatantId, cells }`; `clearForcedRoute(combatId, combatantId)` returns `{ ok: true, cleared }`. `col`/`row` are canvas-origin grid squares of the footprint's top-left, the same as #4417 (`gx = col`, `gy = row`); on a padded scene the caller adds the sceneRect offset.
- Guards (both hooks, a refusal throws "holdAi: ... refusing ..., nothing run" and stores nothing): active GM; the combat exists; `assertScratchHeldCombat(combat, verb, { requireZz: true })`; the combatant belongs to that combat; it is not a character, Party member or player-owned actor (the predicate `runCandidate` and #4417 use); `cells` valid. One route per combatant (a second call replaces it). The hooks are synchronous, so two calls cannot interleave.
- Seam: with a forced route for the mover, `planNpcMove`'s plain-move walk is the forced steps in the planner's own return shape; with none, `planNpcMove` returns exactly what it returned before (pinned). The plan is NOT consumed (a move is re-planned at execution, `combat-self-and-casts.mjs` ~1054).
- Legality is the planner's, reused not copied: first cell adjacent to the mover's current cell, each next adjacent to the one before; each step passes the `findPath` step test (bounds, `isBlocked` from `movementBlockedEdges` with the ability's own `passThroughHostiles`, diagonal corner rules, footprint of the mover); terrain cost not Infinity; total cost <= `budget.squares`; the LAST cell is not occupied (`otherCombatantFootprints`, as `walkPath` never lands on one). A failing route is `status: "no-route"` and nothing moves. A mover that may not pass a Large segment is still refused (RAW preserved). Speed and stats are never changed; no token position is written.
- Lifetime: until `clearForcedRoute`, the mover's turn ends (the combat's current combatant was the mover and then is not), or the combat is deleted.
- `scripts/dungeon-combat.mjs` is not touched. New `module.mjs` lines obey the module-load test: no `game` or socket read at load, registration through `safeRegister` at `ready`. Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code module only; the release job versions it; a Foundry reload picks it up; no container or host change. Architecture impact: new files and imports, so Task 4 refreshes `docs/architecture.md` prose and `GROUPS` (never the generated graph or `docs/dungeon-combat-clusters.md`).

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| `combat.combatant`, `combatant.token` | the combatant is a document with `id`, `actor`, `token` (a TokenDocument with `x`, `y`, `width`, `height` in pixels); a troop segment is its own token and combatant | `troop-segments.mjs`, `combat-leaves-3.mjs` `otherCombatantFootprints` | a 2-segment troop of Large 2x2 tokens, built with the helper of the existing troop tests |
| cell of a token | `tokenCell(token, gridSize)` returns `{ gx, gy }` in canvas-origin squares (no sceneRect offset) | `combat-primitives.mjs` ~1997 (Task 1 re-reads it) | a token at `x = 4 * 100` gives `gx: 4`; one fixture with a padded scene |
| `budget` | `npcMoveBudget` result: `{ squares, mode, ... }` (Task 1 reads the keys) | `npc-move-parse.mjs` ~1059 | the real budget of a speed-20 mover: 4 squares |
| hostile blocking | `isBlocked(a, b)` from `movementBlockedEdges`: walls OR a hostile footprint (by `passThroughMaxSize`) OR living cover; allies never block | `combat-leaves-3.mjs` ~1806 | a Large hostile segment with `passThroughHostiles: "med"` (refused) and `true` (allowed) |
| rule store | in memory, keyed by combat id then combatant id; never a flag | spec | n/a |

## Review Focus

1. A route whose LAST cell is on a creature refuses (the planner never lands on one) (Task 3).
2. A mover that may not pass a Large segment (`passThroughMaxSize: "med"`) is refused across two Large segments (Heavy Stride's rule), while `passThroughEnemies: true` crosses them (Task 3).
3. A route that was legal when set but is illegal at plan time (the mover moved, a wall or token changed) is `no-route`, never a partial walk (Task 3).
4. The route outlives a re-plan within the turn (planned twice, same steps) and is gone after the turn passes to another combatant, after `clearForcedRoute` and after the combat is deleted (Tasks 3 and 4).
5. A second `forceRoute` replaces the first; a bad second call leaves the first intact (Task 2).

---

## File Structure

- Modify `scripts/pathfinding.mjs`: extract `stepLegal` from `findPath`'s neighbour loop (behaviour-preserving); export it and `stepCostOf` if not already exported.
- Create `scripts/scratch-forced-route.mjs`: the store, `setRoute`, `clearRoute`, `clearRoutesOfCombat`, `noteForcedRouteTurn`, `forcedWalkFor`.
- Create `scripts/scratch-forced-route-api.mjs`: `createForcedRouteApi({ assertHeld, isPlayerActor, getCombat, isGM })`.
- Modify `scripts/combat-leaves-4.mjs`: import `forcedWalkFor`; the one seam line in `planNpcMove`.
- Modify `scripts/module.mjs`: import the api, spread it into `extraApi`, two `ready` hooks (`updateCombat`, `deleteCombat`).
- Modify `docs/architecture.md`.
- Tests: `tests/pathfinding-step-legal.test.mjs`, `tests/scratch-forced-route.test.mjs`, `tests/scratch-forced-route-api.test.mjs`, `tests/scratch-forced-route-wiring.test.mjs`; run `tests/scratch-turn-handlers-wiring.test.mjs` (it pins the `updateCombat` handler list).

---

### Task 1: Pin the planner's step test and the call sites

**Files:** Modify `scripts/pathfinding.mjs`; Test `tests/pathfinding-step-legal.test.mjs`.

**Interfaces:**
- Produces: `export function stepLegal(current: {gx,gy}, neighbor: {gx,gy}, isBlocked, bounds, footprint: {gw,gh}): boolean` and `export function stepCostOf(cellCost, cell): number`: exactly the tests `findPath` applies to one neighbour (`inBounds`, `footprintValid`, the diagonal source/target corner rules, `footprintBlocked(current, dx, dy)`), and the cost lookup. `findPath` calls them; its results do not change.

- [ ] **Step 1: Read** `findPath` (`pathfinding.mjs` ~149-230), `tokenCell` (`combat-primitives.mjs` ~1997), `npcMoveBudget` (`npc-move-parse.mjs` ~1059) and the planner call at `combat-leaves-4.mjs` ~3857; record the `{gx,gy}` canvas-origin shape, the `budget` keys and that no other `planPostureWalk` call in `planNpcMove` is a plain move. Note any difference from this plan in the PR.
- [ ] **Step 2: Write the failing tests** in `tests/pathfinding-step-legal.test.mjs`: `stepLegal` is false off-bounds, into a blocked cell, across a diagonal with a blocked corner (source side and target side), and for a 2x2 footprint whose second row is blocked; true for a clear orthogonal and clear diagonal step; `findPath` over a small grid returns the same path before and after (compare against a hard-coded expected path for three grids: open, one wall, one 2x2 mover).
- [ ] **Step 3: Run** `npx vitest run tests/pathfinding-step-legal.test.mjs`. Expected: FAIL (`stepLegal` is not exported).
- [ ] **Step 4: Extract** `stepLegal` and export it with `stepCostOf`; `findPath` uses `stepLegal` in its loop.
- [ ] **Step 5: Run** the new test plus every test that imports `pathfinding.mjs` (`grep -ln "pathfinding.mjs" tests/*.test.mjs`) and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 6: Commit** `refactor(#4459): export the findPath step test`.

### Task 2: The leaf store and the guarded hooks

**Files:** Create `scripts/scratch-forced-route.mjs` (store half), `scripts/scratch-forced-route-api.mjs`; Test `tests/scratch-forced-route-api.test.mjs`.

**Interfaces:**
- Produces in `scratch-forced-route.mjs` (imports nothing): `setRoute(combatId, combatantId, cells: {gx,gy}[]): void`, `clearRoute(combatId, combatantId): boolean`, `clearRoutesOfCombat(combatId): void`, `routeFor(combatId, combatantId): {gx,gy}[] | null`.
- Produces in `scratch-forced-route-api.mjs`: `createForcedRouteApi({ assertHeld, isPlayerActor, getCombat, isGM }): { forceRoute, clearForcedRoute }`. `assertHeld(combat, verb, { requireZz })` is `assertScratchHeldCombat`; `isPlayerActor(combatant, combat)` is the character / Party / player-owned test `scratch-turn-handlers.mjs` ~72-80 applies (export it from there if it is a named function, else copy its predicate and pin the two against each other in the test); `getCombat(id)` and `isGM()` read `game` inside the call. The file imports `scratch-forced-route.mjs` only (guards and readers are injected, so it needs no scratch import).

- [ ] **Step 1: Write the failing tests** (live-shape combatants: a flagged `zz` NPC combatant, a character, a Party actor, a player-owned actor): each refusal throws and `routeFor` stays null: not GM, no combat, `assertHeld` throwing (a non-`zz`, unheld and real-play scene), unknown combatant, character / Party / player-owned mover, `cells` not an array, empty, 13 long, a non-integer, a negative or a missing `row`; a valid call returns `{ ok: true, combatantId, cells }` and stores `{ gx: col, gy: row }`; a second call replaces the first; a bad second call leaves the first intact; `clearForcedRoute` returns `cleared: true` then `false`; `clearForcedRoute` is guarded the same way.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-forced-route-api.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** both files to the interfaces above; validation runs before any `setRoute`.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4459): forced-route store and guarded hooks`.

### Task 3: The seam

**Files:** Modify `scripts/scratch-forced-route.mjs`, `scripts/combat-leaves-4.mjs`; Test `tests/scratch-forced-route.test.mjs`.

**Interfaces:**
- Consumes: Task 1's `stepLegal`, `stepCostOf`; Task 2's `routeFor`.
- Produces: `forcedWalkFor(combat, combatant, { budget, passThroughHostiles, deps }): walk | null`. `deps` is `{ tokenCell, footprint, sceneBounds, movementBlockedEdges, buildMoverCellCost, otherCombatantFootprints, cellOccupied, stepLegal, stepCostOf }`, passed by the seam from what `combat-leaves-4.mjs` already imports (the `planHoardDiveMove` call already passes three of them). Returns `null` when the combat has no route for this combatant. Otherwise returns the planner's shape: `{ status: "ok", start, targetCell: <last cell>, stopWithin: 0, path: [start, ...cells], waypoint: { cell: <last cell>, steps: cells }, occupants, cellCost }`, or the same keys with `status: "no-route"`, `path: null`, `waypoint: null` and a `forcedReason` string naming the first failed rule. It never throws and writes nothing.

- [ ] **Step 1: Write the failing tests** with a live-shaped scene (grid 100, a 2-segment troop of Large 2x2 tokens side by side, a speed-20 mover, `budget.squares: 4`, real `movementBlockedEdges`, `buildMoverCellCost`, `otherCombatantFootprints` and `findPath`'s `stepLegal` so the test exercises the production legality): (a) a route through both segments with `passThroughHostiles: true` returns `status: "ok"` and `waypoint.steps` equal to the given cells; (b) the same route with `passThroughHostiles: "med"` is `no-route` (Large segments, Heavy Stride's rule); (c) first cell not adjacent to the mover, a gap between two cells, a wall-blocked step, a diagonal across a blocked corner, a cell off the scene, Infinity terrain, a route costing more than `budget.squares`, and a LAST cell on a creature each give `no-route` with a distinct `forcedReason`; an ally on a MIDDLE cell is allowed; (d) no rule for this combatant (or another combatant's rule) returns `null`; (e) planning twice returns equal steps (not consumed); (f) a mover that moved since the route was set (start no longer adjacent) is `no-route`; (g) **`planNpcMove` is unchanged with no forced route**: for the descriptors and targets of `tests/dungeon-combat-move-strike-route.test.mjs` and `tests/npc-move-save-passthrough.test.mjs` the returned object deep-equals a snapshot taken from the current code (add the snapshot as an expected literal), and a source-pin test asserts the seam is the only edit to `planNpcMove` (the line reads `forcedWalkFor(...) ?? planPostureWalk(...)`); (h) `planNpcMove` with a forced route for the mover returns `{ ok: true, kind: "move", budget, walk }` whose `walk.waypoint.steps` are the forced cells.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-forced-route.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `forcedWalkFor` in the leaf: convert nothing (cells are stored as `{gx,gy}`); walk the cells with `stepLegal` against `isBlocked = movementBlockedEdges(combat, combatant, null, { passThroughHostiles })`, the mover's `footprint` and `sceneBounds`; add `stepCostOf(cellCost, cell)` per cell and refuse above `budget.squares` or at Infinity; refuse a last cell for which `cellOccupied(last, otherCombatantFootprints(...), footprint)`.
- [ ] **Step 4: Wire the seam** in `combat-leaves-4.mjs`: import `forcedWalkFor`; at ~3857 change `const walk = planPostureWalk(...)` to `const walk = forcedWalkFor(combat, combatant, { budget, passThroughHostiles: <the same expression>, deps: FORCED_ROUTE_DEPS }) ?? planPostureWalk(...)`, with `FORCED_ROUTE_DEPS` a module-level const object of the nine helpers. No other line of `planNpcMove` changes.
- [ ] **Step 5: Run** the test, `tests/plan-npc-move-optional-strike.test.mjs`, `tests/dungeon-combat-move-strike-route.test.mjs`, `tests/dungeon-combat-npc-reposition.test.mjs`, `tests/dungeon-combat-treasure-dive.test.mjs`, `tests/npc-move-save-passthrough.test.mjs` and the ~31 whole-`scripts/` scan guards, through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4459): forced route seam in planNpcMove`.

### Task 4: Lifetime, wiring and docs

**Files:** Modify `scripts/scratch-forced-route.mjs`, `scripts/module.mjs`, `docs/architecture.md`; Test `tests/scratch-forced-route-wiring.test.mjs`.

**Interfaces:**
- Produces: `noteForcedRouteTurn(combat): void` in the leaf: for each rule of that combat, mark it `seen` while `combat.combatant?.id` is the mover, and delete it once the current combatant is anyone else after it was seen (a route set before the mover's turn survives until that turn ends). `module.mjs` gets `...createForcedRouteApi({ assertHeld: assertScratchHeldCombat, isPlayerActor, getCombat: (id) => game.combats?.get(id), isGM: () => !!game.user?.isGM })` in `extraApi`, and two `Hooks.once("ready", () => safeRegister("forcedRouteTurn" | "forcedRouteCleanup", ...))` lines: `updateCombat` (when `changes` has `turn` or `round`) calling `noteForcedRouteTurn`, and `deleteCombat` calling `clearRoutesOfCombat`, each in a try/catch that never breaks the other hooks.

- [ ] **Step 1: Write the failing tests**: `noteForcedRouteTurn` keeps a route while the mover is current, keeps it when set before the mover's turn, deletes it the turn the current combatant becomes someone else after the mover's turn, and ignores another combat; `clearRoutesOfCombat` removes every rule of that combat only; a source-pin test of `module.mjs` asserts the import, the `extraApi` spread, the two `safeRegister` lines inside `Hooks.once("ready"` and that nothing reads `game` at load.
- [ ] **Step 2: Run** the wiring test. Expected: FAIL.
- [ ] **Step 3: Implement** `noteForcedRouteTurn` and the `module.mjs` lines. Then run `tests/scratch-turn-handlers-wiring.test.mjs`: if it pins the set of `updateCombat` registrations, list `forcedRouteTurn` as excluded there with a one-line reason (it clears a test hook; it is not a turn step).
- [ ] **Step 4: Update the docs** with the `update-architecture-docs` skill: a `#4459` paragraph in `docs/architecture.md` after #4420's (the two files, their imports, "`scratch-forced-route.mjs` imports nothing and is imported by `combat-leaves-4.mjs`; `scratch-forced-route-api.mjs` is imported by `module.mjs` only", the seam line, the lifetime) and both files in `GROUPS`. Do not touch the generated graph block or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 5: Run** the wiring test, `tests/scratch-turn-handlers-wiring.test.mjs`, `tests/module-load.test.mjs` (or the module-load guard's real name: `grep -ln "safeRegister" tests/*.test.mjs`), the architecture-docs guards (`grep -ln "architecture.md" tests/*.test.mjs`) and the ~31 whole-`scripts/` scan guards, through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4459): forced route lifetime, wiring and docs`.

## Gate

- All four tasks' targeted tests and the whole-`scripts/` scan guards pass; `test` is green on the PR.
- **Ops-verifier live check** (scratch scene, `noRewards`, `holdAi`; the worker does no live writes): on a held `zz` combat with a 2-segment troop, a path-set mover (Devour All) and a trample mover each get `forceRoute` across both segments, run a turn, and the chat shows one save per crossed segment; Heavy Stride across two Large segments is refused with `no-route` and the verifier reads its reviewed row to confirm that is the rule; `clearForcedRoute` and a turn change both drop the route; a second client is not needed.
- Deployment impact: code module only, release job versions it, a Foundry reload picks it up. Architecture impact: Task 4.

## Self-review

- **Spec coverage:** design 1 (leaf) -> Tasks 2-3, as two files, see below; 2 (hooks) -> Task 2; 3 (seam, unchanged with no route) -> Task 3 (g); 4 (validation) -> Task 3 (a-c, f); 5 (lifetime) -> Task 4; 6 (guards) -> Task 2; Heavy Stride note -> Task 3 (b) and the gate.
- **Departure from the spec:** the spec's one leaf is two files. `combat-leaves-4.mjs` must import the store, and the guards (`scratch-hazard-turn.mjs`) import combat code, so one file would create an import cycle; the pure store imports nothing and the guarded hooks get the guards injected. The planner's step test is extracted into `pathfinding.mjs` (Task 1) so the forced route reuses the planner's own legality instead of a copy; that is the "reuses the planner's own legality" line of the spec.
- **Type consistency:** `{gx,gy}` inside the store, seam and planner; `{col,row}` only at the hooks. `forcedWalkFor` returns the planner's walk keys.
