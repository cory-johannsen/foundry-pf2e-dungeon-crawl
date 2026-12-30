# Swelling Hallways Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hallway can swell to 1, 2 or 3 cells wide in the middle of a long straight run and stays one cell at both ends, at every bend and at every door (#4351). Widening stays **off** (a constant) until the two new floor pieces exist and the sweep is green.

**Architecture:** A new Foundry-free leaf `scripts/hallway-width.mjs` picks a seeded target width per edge, finds the widenable interior of each straight run, runs the fit check against the whole layout's rooms and corridors, and returns the extra strip cells. The scene adds those cells to the corridor's cell set; `corridorEdgeTiles` (with a new `widePieces` option) picks pieces from openings, using two new pieces `fill` and `edge`; the strip's walls are the perimeter of the cell set. Everything is gated by `hallwayWideningEnabled()`; with it false every output is byte-identical to today.

**Tech Stack:** Vanilla ES modules, Vitest, the existing `tools/compose-corridor-pieces.py` art composer.

**Spec:** `docs/superpowers/specs/2026-12-29-swelling-hallways-design.md`

**Deployment impact:** none (module code and art assets only). New art files under `assets/dungeon-rooms/`. Scenes already built are not rewritten.

**Architecture impact:** new leaf `scripts/hallway-width.mjs` imported by the scene (and layout) builders. Task 5 refreshes `docs/architecture.md` prose and the `GROUPS` list in `tools/generate-architecture-graph.mjs` through the `update-architecture-docs` skill; the Mermaid block is generated and never hand-edited.

## Global Constraints

- Do not edit `module.json` / `modules/art/module.json` (#2386). `scripts/dungeon-combat.mjs` is frozen; not touched.
- Width is a **ceiling**: actual = min(target, what fits), falling back one width at a time to 1.
- Widened rows are only the interior of a straight run of at least 4 cells: the first and last cell of the run, every bend, junction and transit crossing cell, and every door cell stay one cell.
- Doors stay one cell (`DOOR_WIDTH = 1`); no change to the router lanes (#427) or door sites. Full-width hallways with wide doors are a separate 1.1 ticket.
- The game-clock corridor length (`corridorLengthFeetFromSegments`, #785) keeps using run length (segments), not tile count.
- A seeded stream keyed on the edge id (`splitmix32(seedFromString(\`${seed}-hallway-width-${edgeId}\`))`) so no existing seed's layout moves.
- With the constant false, the pinned numbers of `tests/dungeon-corridor-joins-sweep.test.mjs` and `tests/dungeon-corridor-overshoot-sweep.test.mjs` do not move. (#4345 was closed as not-a-bug: `chooseRunLayout` already rejects every layout with a third-room crossing, and no crossings leaf, verdict key or third-room sweep shipped. This plan depends on none of them.)
- Art: files go in `assets/dungeon-rooms/`; the composer is deterministic from `tools/corridor-art-sources/`, no ComfyUI run needed. The creature-art pack rule (CLAUDE.md) does not apply.
- Live Foundry reads belong to the ops-verifier (zz scratch scope), never the worker.
- Local tests: targeted only, `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`).

## Live data shape

| Field | Live shape | How checked | Fixture |
|---|---|---|---|
| Corridor tile flags | `flags['pf2e-dungeon-crawl'].dungeonCorridorEdge` = edge id `"<src>-><dest>"`; transit crossings also `dungeonTransitCellCrossing` = marker | `scripts/dungeon-scene.mjs` tile push (~2230) and `buildTransitCellIfNeeded`; the ops-verifier confirms on a reseeded scratch run (Gate) | real scratch scene of `buildSceneForLayout` plus one hand-made tile |
| Tile cell | centre-anchored pixels, cell = `Math.round((x - 50) / 100)`, 1x1 | `corridorTileAt`, `corridorCellKeyOfTile` | built through the builder |
| Room rect | `{gx,gy,gw,gh}` cells, `roomRect(seed,id,rank,col)` | `dungeon-layout.mjs` 66 | rects from `L.pos` |
| Corridor segment | `{gx,gy,gw,gh}` (gh >= gw means vertical, a fractional start is floored once in `corridorTilesForSegments`) | `corridorTilesForSegments` ~251 | fractional-start fixture (the live door anchor) next to an integer one |
| Piece art | tile `texture.src` ending `/corridor(-piece)?.webp` (`CORRIDOR_TILE_SRC`) | `corridorCellKeyOfTile` | `corridor-fill.webp` / `corridor-edge.webp` must match this regex |

## Review Focus

- **A width-3 run never touches a room rect or another corridor's cell**, including cells of corridors built later (the fit check reads the whole layout, not the scene built so far).
- **One-cell necks at both ends** of every wide run, and no wide cell at a bend or transit crossing.
- **No wall across an open joint** between a neck and the first wide row (the swelling edge uses corner pieces, not caps).
- **A run of exactly 4 cells widens only rows 1 and 2**; a run of 3 or fewer never widens.
- **Trap candidates in a wide run use any strip cell** while a non-widened edge's candidate order is unchanged.
- **Legacy #555 wide path** (`hasBlock2x2` → `legacy`) must not swallow a widened corridor: the new option bypasses it for widened edges only.

---

## File Structure

- Create `scripts/hallway-width.mjs` (the pure leaf) and `tests/hallway-width.test.mjs`.
- Modify `scripts/corridor-pieces.mjs` (`fill`, `edge`, `widePieces`), `tests/corridor-pieces.test.mjs`, `tools/compose-corridor-pieces.py`; Create `assets/dungeon-rooms/corridor-fill.webp`, `corridor-edge.webp`.
- Modify `scripts/dungeon-scene.mjs` (`CORRIDOR_ART_BY_VARIANT`, `corridorEdgeTiles` options, the room-build call site ~2228, trap candidates ~2240, walls) and, only if Task 1 shows it is where main-leg walls are assembled, `scripts/dungeon-layout.mjs` (~3545).
- Create `tests/dungeon-hallway-width-sweep.test.mjs`; Modify `tests/dungeon-corridor-joins-sweep.test.mjs`; docs per Task 5.

### Task 1: Read and measure (no code change)

Record on #4351 so the owner can see how often a wide hallway appears.

- [ ] **Step 1: Measure** with a scratch test (not committed) over 500 routed seeds (generator of `tests/dungeon-corridor-overshoot-sweep.test.mjs`): per edge, the main-leg straight segments (`corridorSegments`) of length >= 4, and for each whether width 2 and width 3 fit (strip cells outside every room rect and every other edge's cells, main and transit, from `layoutEdgeGeometry` of the whole layout). Report: corridors with a >= 4 run, fit counts by width and side, share of edges that would actually widen with the seeded target.
- [ ] **Step 2: Read the wall assembly.** Find where main-leg `plainWalls` of `buildEdgeCorridor` (`dungeon-layout.mjs` 906, 1121, 1386, 1491) reach the scene (`baseWalls.push(...result.plainWalls ...)` ~3545 and the scene's room build) and which of the four layout branches can contain a straight run of >= 4 cells; state the one place the strip's walls can replace the run's one-cell flank (Task 4 uses it). Check for wall lines that would coincide with transit-cell margin walls or room enclosure walls.
- [ ] **Step 3: Read the tiling facts.** Confirm `corridorTilesForSegments` orientation (`gh >= gw` is vertical) so no widened block is ever expressed as a wide segment (a 3x2 block would be misread as horizontal): the leaf returns **cells**, not segments.
- [ ] **Step 4:** Comment the counts and the wall-assembly finding on #4351. If fewer than ~5% of edges can widen at width >= 2, say so in the comment (the owner decides; the plan continues).

### Task 2: The leaf `scripts/hallway-width.mjs`

**Interfaces:**
- `hallwayWideningEnabled(): boolean`, backed by `const HALLWAY_WIDENING_ENABLED = false`. Tests turn it on with `vi.mock` of this function.
- `targetWidth(seed: string, edgeId: string): 1 | 2 | 3`, seeded, uniform over 1..3.
- `widenableRows(segments, { transitCells = [] }): Array<{ segmentIndex: number, cells: Array<{gx,gy}>, axis: "h" | "v" }>`, for each straight segment of length >= 4 (per `corridorTilesForSegments` flooring), the interior cells (indices 1..len-2), excluding any cell that is a transit crossing cell or a bend/shared cell of another segment of the same edge.
- `planHallway({ seed, edgeId, segments, transitCells, blockedCells, enabled }): { width: 1 | 2 | 3, extraCells: Array<{gx,gy}>, wideRows: Array<{gx,gy}> }` where `blockedCells` is a `Set<string>` of `"gx,gy"` (every room-rect cell and every other edge's corridor cell, main and transit, from the whole layout). Fit: the target width falls back 3 → 2 → 1; for width 2 the seeded side is tried first, then the other; width 3 takes both sides. `enabled` false (or width 1) returns `{ width: 1, extraCells: [], wideRows: [] }`. Extra cells are listed run order, near side first.
- `hallwayBlockedCells(geometry, rects, edgeId): Set<string>`: the blocked set for one edge from `layoutEdgeGeometry` output and the room rects, excluding the edge's own cells.

- [ ] **Step 1: Write the failing tests** (`tests/hallway-width.test.mjs`): determinism (same seed and edge id, same width; different ids spread across 1..3 over 300 ids, each width >= 20%); a 3-cell run never widens, a 4-cell run widens rows 1 and 2 only; a 10-cell run at width 3 returns 2 extra cells per interior row (8 rows → 16 extra); the first and last cell of the run, and a bend cell, are never wide; a blocked cell beside the run drops width 3 to 2 on the free side and a blocked cell on both sides drops to 1; `enabled: false` returns width 1 with no cells; a segment with a fractional start (e.g. `gx: 5.5`) tiles on the floored cell, the same cell `corridorTilesForSegments` uses; a transit crossing cell in the run is excluded.
- [ ] **Step 2:** `npx vitest run tests/hallway-width.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the leaf (imports `splitmix32`, `seedFromString` from `./prng.mjs` only).
- [ ] **Step 4:** Run the Step 2 command. Expected: PASS. **Commit.**

### Task 3: The two floor pieces and their art

**Files:** Modify `scripts/corridor-pieces.mjs`, `tests/corridor-pieces.test.mjs`, `tests/corridor-piece-art-orientation.test.mjs` (if it enumerates `PIECE_OPENINGS`), `tools/compose-corridor-pieces.py`, `scripts/dungeon-scene.mjs` (`CORRIDOR_ART_BY_VARIANT`); Create the two `.webp` files.

**Interfaces:**
- `PIECE_OPENINGS` gains `'fill@0': ['N','E','S','W']` and `'edge@0': ['E','S','W']` (wall on N), with `edge@90` wall E (open N,S,W), `edge@180` wall S, `edge@270` wall W.
- `corridorPieceForOpenings(openings, { widePieces = false } = {})`: with `widePieces` true, 4 openings → `{ variant: 'fill', rotation: 0 }`, 3 openings → `{ variant: 'edge', rotation }` with the wall on the missing side (N:0, E:90, S:180, W:270). Without it, behaviour is unchanged (3+ openings fall back to `mid`).

- [ ] **Step 1: Write the failing tests:** each of the four `edge` rotations and `fill` map as above and the openings round-trip through `PIECE_OPENINGS`; `widePieces` false keeps the `mid` fallback for 3 and 4 openings; the docstring cross-check in `tests/corridor-pieces.test.mjs` (it reads `tools/compose-corridor-pieces.py`) covers the new pieces; `corridor-fill.webp` and `corridor-edge.webp` exist under `assets/dungeon-rooms/` and match `CORRIDOR_TILE_SRC`.
- [ ] **Step 2:** `npx vitest run tests/corridor-pieces.test.mjs tests/corridor-piece-art-orientation.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the pure part (`PIECE_OPENINGS`, `widePieces`) and add `fill`/`edge` to `CORRIDOR_ART_BY_VARIANT`.
- [ ] **Step 4: Art.** In `tools/compose-corridor-pieces.py` add the two pieces to `PIECES` (`fill` = no walls, `edge` = wall N at rotation 0) and update its docstring openings list verbatim from the module; run `.venv/bin/python tools/compose-corridor-pieces.py`; commit only the two new files (the five existing pieces must be byte-unchanged: `git status` shows no other asset modified, otherwise stop). Look at both images and at a 3x3 mock tiling (corner, edge, fill, edge, corner) with the existing `mid`/`end` pieces for seams; if the result is not acceptable, stop and tell the dispatcher (the owner reviews art; the flag stays false).
- [ ] **Step 5:** Run the Step 2 command plus `tests/corridor-pieces.test.mjs`'s existing cases. Expected: PASS. **Commit.**

### Task 4: Scene wiring behind the flag

**Files:** Modify `scripts/dungeon-scene.mjs` (and `scripts/dungeon-layout.mjs` only where Task 1 Step 2 says); Test `tests/dungeon-scene-corridor-edge-tiles.test.mjs`, `tests/dungeon-scene-trap-placement.test.mjs`, a new `describe` in `tests/dungeon-hallway-width-sweep.test.mjs` (created here, extended in Task 5).

**Interfaces:**
- Consumes Task 2's `planHallway`, `hallwayBlockedCells`, `hallwayWideningEnabled`, Task 3's `widePieces`.
- `corridorEdgeTiles(input, { fullWidth, dropRects, extraCells = [], widePieces = false })`: `extraCells` join the main leg's cell set for piece selection and are owned by 'main'; `widePieces` is forwarded to `corridorPieceForOpenings` and also skips the `hasBlock2x2` legacy return. `mainCells` stays the unfiltered main-leg cells **without** the extras (as today); the result gains `extraCells` unchanged. With both options absent the output is byte-identical to today.

- [ ] **Step 1: Write the failing tests** (flag mocked on): a straight 8-cell corridor with a width-3 plan → neck cell at each end is an `end`/`mid` as today, the swelling rows use `corner` at the strip's outer columns of row 1, `edge` along the sides, `fill` in the middle; width 2 uses `edge` on the neck column; `extraCells` cells hold exactly one tile each (no stack); `widePieces` false with extras present is not exercised; a real-builder case through `buildPopulateAndUnlockGraphNode` on the `cState`/`cBuild` fixture of `tests/dungeon-scene-trap-placement.test.mjs` with a hand-injected wide plan: the strip's wall lines are the perimeter of the cell set (no wall inside the strip, the one-cell flank of the run replaced for the run only, necks keep their flank), `corridorLengthFeetFromSegments` is unchanged, and `corridorTrapCandidateCells` over `edgeCells` + extras keeps the main cells first (a non-widened edge's list is unchanged, deep-equal).
- [ ] **Step 2:** Run `npx vitest run tests/dungeon-scene-corridor-edge-tiles.test.mjs tests/dungeon-scene-trap-placement.test.mjs tests/dungeon-hallway-width-sweep.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** (a) the `corridorEdgeTiles` options above; (b) at the room-build call site compute the edge's plan once per layout state: build the blocked set from the whole layout (`layoutEdgeGeometry` plus all room rects) and memoize per state object so a room built later sees the same plan; call `planHallway`; pass `extraCells` / `widePieces: plan.extraCells.length > 0` to `corridorEdgeTiles`; (c) the walls at the place Task 1 identified: compute the perimeter of (main-run cells + extras) per the existing `flankSegments` cell-perimeter rule, drop the run's old flank lines, add the perimeter's strip edges (door cells excluded as `flankSegments` does); (d) trap candidates: `[...edgeCells, ...plan.extraCells]` through `corridorTrapCandidateCells` (still forced 1x1); (e) `extraCells` are skipped by `skipClaimedCorridorTiles` like any cell (first wins), which the fit check makes a no-op.
- [ ] **Step 4:** Run the Step 2 command, the scan guards, and the source-pin tests for `dungeon-scene.mjs` (`grep -ln "dungeon-scene.mjs" tests/*.test.mjs | head -40`, run those that `readFileSync` it). With the flag false every existing test passes unmodified. Expected: PASS. **Commit.**

### Task 5: Sweep, pins, flag and docs

- [ ] **Step 1: Write the routed sweep** in `tests/dungeon-hallway-width-sweep.test.mjs` (100 routed seeds, flag mocked on, the generator of the joins sweep, `buildSceneForLayout(L, 3)`): no stacked tile (I0), no wall across an open joint (the joins sweep's I1/I2 rules over the flagged tiles, which treat wide groups: extend its `judge` or copy its pair check for non-wide cells and add a wide-strip rule: every strip cell has a floor tile and every cell on the strip's outer ring has a wall), no corridor tile in a room that is not an endpoint of its edge (counted by a small measuring helper local to this test file: for every tile flagged `dungeonCorridorEdge`, derive its cell, compare with every room rect from `sweepShapeOfRunLayout(...).rect`, skip the two rooms named by the edge id; it is test code, not a product leaf), none inside an endpoint room (#859), and the product's own verdict unchanged: for every seed `planRunLayoutStubs` gives the same `verdict.goal` and `verdict.unreachable` with the flag on as with it off, and `chooseRunLayout` keeps the same `seed` and `reseedTries` (widening must neither lose the goal nor change which candidate is kept), a one-cell neck at both ends of every wide run, a floor tile in front of every door cell (`tests/helpers/door-corridor-oracle.mjs`), and the count of wide runs by width pinned to the Task 1 measurement.
- [ ] **Step 2:** In `tests/dungeon-corridor-joins-sweep.test.mjs` keep the flag-off numbers; add a second pass (or note) so the `newWide` pin moves from 0 to the measured count only in the flag-on test, not the flag-off one.
- [ ] **Step 3: Flip the flag** (`HALLWAY_WIDENING_ENABLED = true`) only if Task 3's art was accepted and Steps 1-2 are green; then re-run the three corridor sweeps (`tests/dungeon-corridor-joins-sweep.test.mjs tests/dungeon-corridor-overshoot-sweep.test.mjs`) and `tests/dungeon-walled-sweep.test.mjs tests/dungeon-corridor-wall-crossing-sweep.test.mjs`; re-pin only counts that moved because of widened tiles, each with a "#4351" comment. If the art was not accepted, leave the constant false, say so on the ticket and tell the dispatcher.
- [ ] **Step 4: Architecture docs** through the `update-architecture-docs` skill: `hallway-width.mjs` (pure leaf) in the dungeon-layout prose of `docs/architecture.md` and the matching `GROUPS` entry in `tools/generate-architecture-graph.mjs` next to `scripts/corridor-pieces.mjs`; do not touch the generated graph block. Run the architecture guard tests (`grep -ln "generate-architecture-graph" tests/*.test.mjs`).
- [ ] **Step 5:** Run the whole-`scripts/` scan guards once. **Commit.**

## Gate

- Targeted tests and the sweeps green; flag-off runs byte-identical (pins unmoved); every re-pinned number carries a "#4351" comment.
- **Deployment impact:** none; code and two new art files, versioned by the `assign-version` job. Existing scenes keep their tiles.
- **Architecture impact:** prose and `GROUPS` refreshed in the same PR (Task 5 Step 4).
- **Verifier (ops-verifier, zz scratch scope, read-only reads then one scratch build):** (1) on a reseeded scratch run read the live tile flags (`dungeonCorridorEdge`, `dungeonTransitCellCrossing`) and one corridor tile's `x`, `y`, `texture.src` shape and report any difference from the fixtures; (2) after release and with the flag on, build a scratch dungeon with several rooms, find a widened hallway, and check on the canvas that the walls close the strip, tokens path through it, a trap placed in it lands on a strip cell, and the necks look right; delete the scratch scene by recorded ids only. A scratch layout that has no widened hallway is a gap for the dispatcher.

## Self-review

- **Spec coverage:** width leaf with seeded stream, ceiling not guarantee, fit check (Task 2); where it widens (Task 2 `widenableRows`); geometry reuse and walls moved to the strip edges (Task 4 c); clock length unchanged (Task 4 test); `fill`/`edge` pieces from openings and widening off until art (Tasks 3 and 5 Step 3); trap/encounter candidates in the strip (Task 4 d; encounter placement reads cells and needs no change, Task 1 Step 2 confirms); sweep invariants (Task 5 Step 1); plan's first tasks, the measurement and the live tile-flag shape (Task 1 Step 1, Gate verifier (1)).
- **Beyond the spec:** the leaf returns cells, not segments (the `gh >= gw` orientation rule would misread a wide block); `widePieces` bypasses the `hasBlock2x2` legacy path only for widened edges; the fit check reads the whole layout so room build order cannot change a plan.
- **Type consistency:** `planHallway` → `extraCells` → `corridorEdgeTiles({ extraCells, widePieces })` → `corridorPieceForOpenings(openings, { widePieces })`; `hallwayWideningEnabled()` is the one gate in Tasks 2, 4 and 5.
- **Risk:** the swelling edge pieces depend on corner/edge/fill art seams (Task 3 Step 4 stops for an owner art look); the constant stays false until then.
