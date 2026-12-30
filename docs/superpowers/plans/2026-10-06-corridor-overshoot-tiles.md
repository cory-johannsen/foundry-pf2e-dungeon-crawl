# Corridor Overshoot Tile Drop Implementation Plan (refreshed 2026-12-29)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix #859 — a corridor never lays a floor tile on a cell inside the source or destination room's own rect (the zero-length final leg of `cornerConnector`'s `max(1,…)`), and the corridor's last real cell then gets the same end-cap piece every non-overshoot corridor ends with. The cell list #779's trap placement reads stays unchanged.

**Why this is a refresh:** the first plan (PR #867, 2026-10-06) was never implemented: `dropCorridorTilesInRects` and `corridorCellOfTile` are not in `scripts/` on main. Since then #823 (`corridorEdgeTiles`, openings-based pieces), #860/#906 (routing) and #4138/#4193 (trap placement) moved the code, so the October wiring (filter the tile list at the push site) is replaced. A tile-list filter after `corridorEdgeTiles` would leave the last real cell drawn as a `mid` piece (open toward the room) instead of the end cap, and would break the #823 sweep's door-end invariant. The filter therefore goes **inside** `corridorEdgeTiles`, before the pieces are chosen.

**Measured on current main (reporter, read-only sweep, 2026-12-30):** 233 of 20,948 corridor tiles lie inside a room's footprint rect, in 97 of 100 routed seeds. 20,948 is exactly the `corridorTiles` count pinned in `tests/dungeon-corridor-joins-sweep.test.mjs`, so that file's generator (`computeRunLayout({topologyRouting:true})` → `planRunLayoutStubs` → `buildSceneForLayout(L, 3)`) is the oracle.

**Architecture:** `corridorEdgeTiles({ corridorSegments, transitCells }, { fullWidth, dropRects })` gains an optional `dropRects` (array of `{gx,gy,gw,gh}`). The main leg's cells inside any of those rects are removed from the cell set the piece rules read (so the last real cell sees no neighbour in the room and becomes an end cap) and get no tile. `mainCells` in the result stays the **unfiltered** list. The one real call site passes `[sourceRect, rect]`, the same two rects #779's `corridorTrapCandidateCells` already excludes.

**Tech Stack:** Vanilla ES modules, Vitest.

**Spec:** None. A bounded, diagnosed bug fix reusing #779's rect exclusion. Reporter validity comment on #859 (2026-12-30) is the source of the measurements.

**Deployment impact:** `scripts/` change that reaches the Foundry module only. Module version comes from the `assign-version` job (agents do not bump). No container, host or restart ticket. Scenes already built keep their old tiles; the fix applies to rooms built after the module reloads.

**Architecture impact:** none. No import added or removed; `corridorEdgeTiles` only gains an option. `docs/architecture.md` needs no refresh.

## Global Constraints

- Do not edit `module.json` or `modules/art/module.json` (#2386). Do not hand-edit generated docs.
- `scripts/dungeon-combat.mjs` is frozen; this plan does not touch it.
- `corridorTilesForSegments` is unchanged (its test "corridor floor tiles still include the overshoot cell (art output unchanged)" in `tests/dungeon-scene-trap-placement.test.mjs` must pass unmodified).
- `corridorEdgeTiles` without `dropRects` behaves byte-for-byte as today, so every existing caller and test is unaffected.
- `mainCells` (what #779 / #4138 trap placement read) is the unfiltered list in every return path, legacy included.
- Transit crossings are not filtered (a crossing is a mid-route waypoint cell; Task 1 confirms none lies in a room).
- Live Foundry reads and writes belong to the ops-verifier under the "zz scratch scope", never to the worker (see the Gate).
- Local tests: targeted only, `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`).

## Live data shape

| Field | Live shape | Compendium / on-disk shape | How checked | Fixture |
|---|---|---|---|---|
| Corridor tile `x`,`y` | centre-anchored pixels, `cell*100 + 50` (`GRID_SIZE = 100`, `corridorTileAt` at `scripts/dungeon-scene.mjs` ~213) | n/a | read of `corridorTileAt`; the same arithmetic as `corridorCellKeyOfTile` | every tile test builds tiles with `corridorTileAt` or through the real builder |
| Tile art | `tile.texture.src` string ending `/corridor(-piece)?.webp` (a stub scene's plain object and a live `TileDocument` both expose it) | n/a | `CORRIDOR_TILE_SRC` in the same file | one fixture on the stub scene (`makeFakeScene`) |
| Room rect | `{gx, gy, gw, gh}` in grid cells from `roomRect(seed, roomId, rank, col)` (not pixels) | n/a | `scripts/dungeon-layout.mjs` 66 | rect arguments are always cells; tile cells are derived, never compared in pixels |
| Corridor cell | `{gx, gy}` cells from `corridorTilesForSegments(...).cells`, parallel to `tiles` | n/a | `tests/dungeon-scene-corridor-edge-tiles.test.mjs` | the existing `mainCells` test |

Where code branches on a type: `dropRects` absent, `[]`, one rect and two rects are all tested (Task 2).

## Review Focus

- **A main-leg tile on a cell inside the destination room's rect is never drawn**: the issue's own complaint.
- **The same for the source room's rect**: the overshoot can be at either end; #779's precedent excludes both.
- **The last real cell becomes an end cap, not a `mid`**: a `mid` open toward the room would look like the corridor runs into the floor. The #823 door-end invariant (`newDoorEndBad = 0`) must still hold untouched.
- **A corridor whose every cell is inside a rect**: it must not throw and must not strand a marker. Main tiles carry only `dungeonCorridorEdge`; confirm in Task 1 that nothing reads "this edge has at least one tile" (the cleanup and sweeps group by that flag).
- **`mainCells` unfiltered** and the wide/legacy (`hasBlock2x2`) path filtered the same way.

---

## File Structure

- Modify `scripts/dungeon-scene.mjs`: `corridorEdgeTiles` (~308, the `dropRects` option) and its one call site (~2219).
- Modify `tests/dungeon-scene-corridor-edge-tiles.test.mjs`: unit tests for the option.
- Modify `tests/dungeon-scene-trap-placement.test.mjs`: the real-builder case on the existing overshoot mock (`overshoot.on`, `cState`, `cBuild`, `rects`, `inRect`, `edgeCells`).
- Create `tests/dungeon-corridor-overshoot-sweep.test.mjs`: the 100-seed sweep oracle.
- Modify `tests/dungeon-corridor-joins-sweep.test.mjs`: re-measured pinned numbers.

### Task 1: Read — classify the 233 and find readers of "tile per edge"

No code change. Record the result in a comment on #859.

- [ ] **Step 1: Re-measure with the real generator.** In a scratch test (not committed) reuse the `computeRunLayout` / `planRunLayoutStubs` / `buildSceneForLayout(L, 3)` loop from `tests/dungeon-corridor-joins-sweep.test.mjs` over `sweep-0`…`sweep-99` (`roomCount: 6 + (i % 15)`). For every flagged corridor tile (`flags[MODULE_ID].dungeonCorridorEdge`) and every `dungeonTransitCellCrossing` tile, derive its cell and test it against **every** room's `roomRect(seed, id, pos.rank, pos.col)` from `L.pos`. Expected: 233 tiles in 97 seeds.
- [ ] **Step 2: Classify** each in-rect tile as main leg or transit crossing, and as inside the edge's own source rect, own destination rect, or a third room's rect.
- [ ] **Step 3: Decide.** If every one is a main-leg tile in the edge's own source or destination rect, continue with Task 2 as written. If any is a transit tile or sits in a third room's rect, stop and tell the dispatcher: it is a routing finding, not this ticket's fix, and the dispatcher routes it to the reporter.
- [ ] **Step 4: Read the consumers.** `grep -n "dungeonCorridorEdge" scripts/*.mjs` and check that nothing assumes at least one tile per edge (cleanup, hazards, trap and rubble code). Also check `corridorRubbleInputs` / `planCorridorRubble` (`scripts/room-terrain-regions.mjs` ~137, ceil(length) cells): if a rubble Region can cover an overshoot cell inside a room, record it as a gap for the dispatcher, do not fix it here.
- [ ] **Step 5: Comment** the counts, the classification and the consumer findings on #859.

### Task 2: `dropRects` in `corridorEdgeTiles`

**Files:** Modify `scripts/dungeon-scene.mjs`; Test `tests/dungeon-scene-corridor-edge-tiles.test.mjs`, `tests/dungeon-scene-trap-placement.test.mjs`.

**Interfaces:**
- Produces: `corridorEdgeTiles(input, { fullWidth?: boolean, dropRects?: Array<{gx,gy,gw,gh}> })`, same return shape `{ main, transit, mainCells, legacy }`. `mainCells` is unfiltered.
- Produces: `cellInRects(cell: {gx,gy}, rects): boolean`, a small exported pure helper in the same file; `corridorTrapCandidateCells` is refactored to call it (one rect-membership test, not two copies).

- [ ] **Step 1: Write the failing tests** in `tests/dungeon-scene-corridor-edge-tiles.test.mjs`, in a new `describe('corridorEdgeTiles dropRects (#859)')` using that file's own `piece()` helper:
  - a straight 3-cell corridor whose last cell is inside `dropRects`: `main` has 2 tiles, none on the dropped cell, and the last real cell is the same end piece (`piece(...)`) as in the same corridor built with 2 cells and no `dropRects`.
  - `mainCells` has all 3 cells with `dropRects` set.
  - both ends: a cell inside the source rect and a cell inside the destination rect are both dropped.
  - the `hasBlock2x2` wide corridor with a cell in a rect: `legacy` is true and that cell has no tile.
  - every cell inside a rect: `main` is `[]`, `mainCells` has them all, no throw.
  - `dropRects` absent and `[]` give output deep-equal to today's for the file's existing fixtures.
  - a transit crossing cell inside a rect is NOT dropped (transit untouched).
  In `tests/dungeon-scene-trap-placement.test.mjs`, inside the `#779 … (overshoot cell)` describe: **"#859: with the overshoot mock, no corridor tile of the built edge lies inside either room's rect"** (build with `overshoot.on = true` through `cBuild`, assert over `scene.tiles` whose flags carry `dungeonCorridorEdge === EDGE`, with at least one such tile left), and **"#859: the trap candidate list still contains the overshoot cell before #779's own rect filter"** (`edgeCells(st)` still has a cell in `rects(st)[1]`, the call to `corridorTrapCandidateCells` still removes it).
- [ ] **Step 2: Run to confirm they fail:** `npx vitest run tests/dungeon-scene-corridor-edge-tiles.test.mjs tests/dungeon-scene-trap-placement.test.mjs -t "#859"`. Expected: FAIL (option ignored, tile inside the room still drawn).
- [ ] **Step 3: Implement** in `scripts/dungeon-scene.mjs`: add `cellInRects`; in `corridorEdgeTiles` take `dropRects = []`; build `main` as today, then derive the claim set from `main.cells` minus the cells `cellInRects` matches, and in the legacy branch filter `main.tiles` by the parallel `main.cells` the same way (tiles and cells are parallel arrays). Piece selection reads `cellSet` built from the filtered claim, so the last real cell sees no neighbour inside the room. Return `mainCells: main.cells` (unfiltered) on both paths. Do not change the transit claim order.
- [ ] **Step 4: Wire the call site** (~2219): `corridorEdgeTiles({ corridorSegments, transitCells }, { fullWidth: layoutVersion >= 3, dropRects: [sourceRect, rect] })`. `sourceRect` and `rect` are the two in-scope rects already used on the #779 line (~2240).
- [ ] **Step 5: Run to confirm they pass**, plus the existing files that read these: `npx vitest run tests/dungeon-scene-corridor-edge-tiles.test.mjs tests/dungeon-scene-trap-placement.test.mjs tests/dungeon-scene-locked-door-trap.test.mjs tests/trap-door-site-real-build.test.mjs`. The "art output unchanged" test stays green unmodified.
- [ ] **Step 6: Commit**: `git add scripts/dungeon-scene.mjs tests/dungeon-scene-corridor-edge-tiles.test.mjs tests/dungeon-scene-trap-placement.test.mjs && git commit -m "fix(#859): corridor lays no tile on a cell inside a room's rect"`.

### Task 3: The sweep oracle and the pinned numbers

**Files:** Create `tests/dungeon-corridor-overshoot-sweep.test.mjs`; Modify `tests/dungeon-corridor-joins-sweep.test.mjs`.

**Interfaces:** Consumes Task 2's behaviour only.

- [ ] **Step 1: Write the sweep test** (same generator and `installFoundryStubs()` as the joins sweep; 100 seeds): **"no corridor tile lies inside any room's rect"**: for every flagged tile (`dungeonCorridorEdge` or `dungeonTransitCellCrossing`) derive its cell and assert none is inside any room rect from `L.pos`; **"every routed edge keeps at least one flagged tile unless all its cells were inside rects"**: count edges with zero tiles and expect 0 (a one-cell corridor inside a rect would show up here, and the count is the answer to Review Focus 4); **"the dropped tiles are what the reporter measured"**: the number of tiles in `scene.tiles` flagged as corridor equals `20948 - 233` only if Task 1 reproduced 233; use Task 1's measured figure as the pinned dropped count, and pin the new total in the joins sweep below.
- [ ] **Step 2: Run it against main's builder first** (Task 2 stashed locally by checking out only the test): it must FAIL with the 233 in-rect tiles. Then with Task 2 it must PASS.
- [ ] **Step 3: Re-measure the joins sweep.** Run `npx vitest run tests/dungeon-corridor-joins-sweep.test.mjs`. Expected movement: `corridorTiles` 20948 → 20948 minus the dropped count, `newPairs` lower by the same count, `newDoorEnds` unchanged (each overshoot's door end moves one cell back), `newDoorEndBad`, `newI1`, `newI2`, `newCrossEdgeCells` still 0. `oldTiles` and the `oldI2/oldI1/oldStackedCells` triple (1735/518/1230) must NOT move: they come from the unchanged `corridorTilesForSegments`. Update only the pinned numbers that moved as listed, with a one-line comment "#859: N overshoot tiles no longer drawn". If any number outside that list moves, stop: the filter is wider than intended.
- [ ] **Step 4: Run the other corridor sweeps** that go through the real builder: `tests/dungeon-corridor-hidden-west-overlap-sweep.test.mjs tests/dungeon-corridor-wall-crossing-sweep.test.mjs tests/dungeon-walled-sweep.test.mjs tests/dungeon-router-pipeline-sweep.test.mjs` (use the flock). Update a pinned tile count only when the movement is the dropped overshoot tiles, with the same comment.
- [ ] **Step 5: Run the whole-`scripts/` scan guards** (`grep -ln readdirSync tests/*.test.mjs`) once, since `scripts/dungeon-scene.mjs` changed.
- [ ] **Step 6: Commit** the tests.

## Gate

- Targeted tests green (Tasks 2 and 3), the existing "art output unchanged" test unmodified, no pinned number moved outside the list in Task 3 Step 3.
- **Deployment impact:** scripts-only module change, released by the `assign-version` job, no restart ticket. New dungeons built after a module reload get the fix; existing built scenes are not rewritten.
- **Architecture impact:** none, so no doc task. `tests/architecture-*` style guards stay green because no import changed.
- **Verifier step (ops-verifier, zz scratch scope, `noRewards` and `holdAi`; not the worker).** The reporter did not check whether room floor art hides an overshoot tile, so the verifier looks at a built scene on both sides of the release:
  1. *Before the module with this fix is live:* build a scratch dungeon through `module.api.testing` (the #4177/#4180 scratch build hook), pick a built room whose edge has an overshoot cell (a corridor tile whose centre cell lies inside a room rect), and compare that tile's `sort` / `elevation` with the room floor tile covering the same cell. Record on #859 whether the corridor tile draws above the floor art (visible) or below it (hidden). This sets the bug's real severity and is read-only.
  2. *After it is live:* build a scratch dungeon with several rooms, list every corridor tile and assert none sits inside a room rect, and look at one overshoot-prone edge on the canvas: the corridor ends in an end cap at the door, with no tile on the room floor. Delete the scratch scene afterward by the recorded ids only.
  The worker never runs live checks. If the scratch build hook cannot place a layout that overshoots, the verifier sends the dispatcher a gap, and the dispatcher routes it to the reporter.

## Self-review

- **Spec coverage:** the issue's scope (stop laying tiles inside the destination room, keep #779's cells, verify with a sweep) maps to Task 2 (both rects, `mainCells` unfiltered) and Task 3 (100-seed sweep, pinned). The reporter's two extras (refresh the code references, the floor-art check) map to the "Why this is a refresh" paragraph and the Gate's verifier step.
- **Changed from the October plan:** the filter is inside `corridorEdgeTiles` (before the pieces) instead of a tile-list filter at the push site; the new helper is `cellInRects` (reused by `corridorTrapCandidateCells`) instead of `dropCorridorTilesInRects` / `corridorCellOfTile`; the version-bump task is gone (#2386); the sweep is a committed test, not a live-only check; the live check moved to the ops-verifier.
- **Type consistency:** `dropRects` uses the same `{gx,gy,gw,gh}` cell rect as `roomRect` and `corridorTrapCandidateCells`; `cellInRects(cell, rects)` takes the `{gx,gy}` cells `corridorTilesForSegments` already returns.
- **Risk:** the one real behaviour change beyond "fewer tiles" is the last real cell's piece (mid → end cap). Task 2's first test and Task 3 Step 3's "doorEndBad stays 0" pin it.
