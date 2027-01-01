# Full-Width Hallways Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hallway keeps its seeded width (1 to 3 cells) from door to door, and its door is one wide opening of `min(width, 2)` cells (#4357). The whole feature stays **off** behind a constant until the owner accepts the two-cell door art.

**Architecture:** The layout and the router keep routing a one-cell **spine**. A hallway's footprint is the spine inflated by strip cells on its seeded side (both sides at width 3), with a corner-fill cell on the outside of every bend. The lane placer (#427) tests the footprint, not the spine, and falls back one width at a time, so the width is a pure function of the layout (recomputed like the routing, nothing persisted). The door span is widened to `doorWidth` cells at the few places that build door and margin openings. The scene plans the footprint from the whole layout (the #4351 pattern), builds one tile per cell with the existing `fill`/`edge` pieces, walls the footprint's perimeter and cuts one wide opening per door. While full-width is on, the #4351 swelling rule is not used.

**Tech Stack:** Vanilla ES modules, Vitest, the existing `tools/compose-corridor-pieces.py` composer and the room-feature art manifest.

**Spec:** `docs/superpowers/specs/2026-12-31-full-width-hallways-design.md`

**Depends on:** nothing unmerged (#4351, #4375, #4376, #427, #823, #859 are on main). Milestone 1.1; the no-dispatch-before-1.0 hold is lifted, the art gate below still applies.

**Deployment impact:** `scripts/`, `tests/` and art assets are installed module code: the `assign-version` job versions the merge. No restart. Scenes already built keep their tiles.

**Architecture impact:** `hallway-width.mjs` changes role (full-width footprint beside the #4351 swelling code) and `dungeon-layout.mjs`/`dungeon-scene.mjs` gain a per-edge `doorWidth`. Task 5 refreshes `docs/architecture.md` prose and the `GROUPS` list through the `update-architecture-docs` skill; the Mermaid block and `docs/dungeon-combat-clusters.md` are generated and never hand-edited.

## Global Constraints

- Do not edit `module.json` / `modules/art/module.json` (#2386). `scripts/dungeon-combat.mjs` is frozen and not touched.
- Hallway width 1 to 3; the door is `min(width, 2)` cells: one wide door per hallway, never wider than 2 or than the hallway. A 3-wide hallway has a 2-cell door and its third cell is closed by the room's wall; the two door cells are the spine plus the seeded `side` cell.
- Width is door to door (ends included, no one-cell necks). It is a **ceiling**: actual = min(target, what fits along the whole route), falling back one width at a time (3 to 2 to 1). A room face too short for a 2-cell door keeps a 1-cell door.
- `DOOR_WIDTH = 1` and `CORRIDOR_LEN = 1` stay the spine constants. With the gate constant false, or `doorWidth` absent or 1, every output is byte-identical to today (`tests/dungeon-layout-default-identical.test.mjs` `GOLDEN_DIGEST` and the sweep pins do not move).
- The seeded stream is the existing `drawFor(seed, edgeId)` (`${seed}-hallway-width-${edgeId}`), so no seed draws differently.
- A wide door is one door: one lock, one trap trigger (#4375, #4376), stamps centred on the span; the door-sound hook keys on the wall and is unchanged. The game-clock corridor length keeps using run length (segments), not tile count.
- The corridor invariants of #823, #859 and #4345 keep running: no stacked tiles, no wall across an open joint, no corridor through a third room, no overshoot.
- `layoutVersion >= 3` only. Art: files in `assets/dungeon-rooms/` or the room-feature manifest; the creature-art pack rule (CLAUDE.md) does not apply. No art is committed as accepted: the owner reviews it.
- Live Foundry reads and writes belong to the ops-verifier (zz scratch scope), never the worker.
- Local tests: targeted only, `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`).

## Live data shape

| Field | Live shape | How checked | Fixture |
|---|---|---|---|
| Door wall | wall doc with `door: 1`, `ds` (closed/locked), the room's own flags (`dungeonDoorToRoomId` etc.), one segment `c: [x1,y1,x2,y2]` in pixels | `wallDoc` in `dungeon-scene.mjs`; the ops-verifier reads one door on a reseeded scratch run (Task 1 Step 4) | a built scene plus one hand-made 200 px door wall |
| Door art | the wall's art path from `roomFeatureArtPath({ kind: "door" })`, one image per wall segment | `doorArtForRoom` ~1188; the ops-verifier reads how a 200 px segment draws it | the same two fixtures |
| Corridor tile | `flags['pf2e-dungeon-crawl'].dungeonCorridorEdge` = edge id, 1x1, centre-anchored (cell = `Math.round((x-50)/100)`) | #4351 plan, `corridorCellKeyOfTile` | built through `buildSceneForLayout` |
| Corridor segment | `{gx,gy,gw,gh}`, `gh >= gw` is vertical, a fractional start is floored once | `corridorTilesForSegments` | a fractional-start segment next to an integer one |
| Routing | `routingFor(edgeId)` gives `{ blockedCells, lanes }`, `{ unresolvable: true }` or undefined; recomputed and memoised from the layout, not stored in run state | `routingForLayout`, `makeRoutingFor` ~3655 | lanes from `routeEdgesTopologyAware` on a routed seed |
| Door span | `{x1,y1,x2,y2}` in grid units, 1 cell long today (`doorSpansByFace` entries, stub and placeholder walls) | `roomEnclosureWalls`, `faceWallsAroundSpans` | 1-cell and 2-cell spans on one face |

## Review Focus

- **A 2-cell door next to another door on the same face** never overlaps the neighbour's span or runs past the face end; the wide door falls back to 1 cell.
- **Bends**: a 2- or 3-wide hallway turning a corner has no hole at the outer corner and no wall across the inner corner.
- **A wide hallway never touches a third room** or another corridor's cell, including the transit cells it crosses (#823, #4345), and a lane that cannot fit takes a narrower width instead of leaving the edge unresolved.
- **The closed third cell of a 3-wide hallway** has a wall on the room side and no door or lock stamp on it.
- **A 1-wide hallway is unchanged** (pieces, walls, door span), and a layout with the gate off is byte-identical.

---

## File Structure

- Modify `scripts/hallway-width.mjs` (full-width footprint, door cells, gate) and `tests/hallway-width.test.mjs`.
- Modify `scripts/dungeon-layout.mjs` (lane placer footprint test, width fallback in `routeEdgesTopologyAware` and `makeRoutingFor`, `doorWidth` at the door and margin openings) and its tests.
- Modify `scripts/dungeon-scene.mjs` (plans from state, tiles, walls, door walls, stamps, trap cells) and its tests; Create `tests/dungeon-full-width-sweep.test.mjs`.
- Art: the wide-door entry of the room-feature art manifest (path named by Task 1) and the composer under `tools/` if door art is composed there.
- Docs: `docs/architecture.md`, `tools/generate-architecture-graph.mjs` `GROUPS`.

### Task 1: Read and measure (no code change)

Record the findings in one comment on #4357.

- [ ] **Step 1: Measure** with a scratch test (not committed) over 500 routed seeds (the generator of `tests/dungeon-corridor-overshoot-sweep.test.mjs`): for every edge of a `layoutVersion 3` run, the seeded `targetWidth` and whether the footprint at width 2 and 3 (spine inflated on the seeded side, both sides at 3, outer-corner fill at bends) fits outside every room rect and every other edge's cells **without** any router change. Report counts by width, the share that fits, and how often a 2-cell door fits its face. If fewer than 30 % of the edges whose target is >= 2 get their width, say so in the comment (the owner decides; the plan continues).
- [ ] **Step 2: Read the door seams** and list them with line numbers: every place a door or margin opening takes `DOOR_WIDTH` as a span or an `{ offset, width }` (`outgoingMarginOffset`, `plannedMarginOpenings`, `pendingForeignMarginOpenings`, `clampDoorStart`, the four `buildEdgeCorridor` branches' `exitPoint`/`entryPoint`/`doorSpan`, `doorSlotsForFace`, `outgoingSlotsForFace`, `assignDoorSlotsWithPriority`, `roomEnclosureWalls`), and which of the ~40 `DOOR_WIDTH`/`CORRIDOR_LEN` uses are the spine (stay) and which are the door (take `doorWidth`). Task 3 edits exactly that list.
- [ ] **Step 3: Read the door art and stamps.** Find how `wallDoc` takes `art` and how a span longer than one cell draws it; where the lock and trap stamps are positioned (#4375, #4376, `door-trap-triggers.mjs`) and whether they centre on the span; name the manifest entry the wide-door art will use.
- [ ] **Step 4: Route to the ops-verifier (read-only, zz scratch scope):** one door wall doc and one door art draw on a reseeded scratch run; report the live shape next to the fixtures above. A difference is a gap for the dispatcher, not for the worker to guess.
- [ ] **Step 5:** Comment the numbers, the seam list and the art finding on #4357.

### Task 2: The footprint in the leaf

**Files:** Modify `scripts/hallway-width.mjs`, `tests/hallway-width.test.mjs`.

**Interfaces:**
- Produces `fullWidthHallwaysEnabled(): boolean`, backed by `const FULL_WIDTH_HALLWAYS_ENABLED = false`; tests mock it on with `vi.mock`. `hallwayWideningEnabled()` (swelling) is unchanged and is not consulted when this is on.
- `hallwayDraw(seed, edgeId): { width: 1|2|3, side: -1|1 }` (the existing `drawFor`, exported).
- `doorWidthFor(width: 1|2|3): 1|2` = `Math.min(width, 2)`.
- `footprintCells(segments, transitCells, { width, side }): Array<{gx,gy}>`: the spine cells (floored like `corridorTilesForSegments`) plus, per spine cell, the strip cell on each side the width asks for (width 2: `side` only; width 3: both), plus one corner-fill cell on the outer side of every bend (where two consecutive spine cells turn). Spine cells first, in spine order; strip cells after, deduplicated. Returns cells, never segments (a wide block would be misread as horizontal by `corridorTilesForSegments`).
- `doorCellsAt(spineDoorCell, inwardAxis, { width, side }): Array<{gx,gy}>`: the door's cells on the room face: the spine cell alone for width 1; plus the `side` neighbour for width 2 and 3 (the third cell of width 3 is not a door cell).
- `footprintFits({ cells, blockedCells, cellIdOf }): boolean`: no cell in `blockedCells` (a Set of "gx,gy") and every cell in one layout cell with its spine cell (the #4351 `cellIdOf` rule).

- [ ] **Step 1: Write the failing tests:** a straight 6-cell spine at width 2 gives 12 cells, at width 3 gives 18; the ends are as wide as the middle; a width-1 footprint equals the spine; an L-bend at width 2 has no hole (the 2x2 corner block is complete) and at width 3 the outer corner fill makes a solid 3x3; an S-bend (two opposite turns) has a fill cell at each outer corner and none inside; a spine with a fractional start floors to the same cells as `corridorTilesForSegments`; a transit crossing cell is inflated like any spine cell; `doorWidthFor` gives 1, 2, 2; `doorCellsAt` returns 1, 2, 2 cells and for width 3 the cell on the other side of the spine is not included; `footprintFits` is false with one blocked cell or one cell in another layout cell; `hallwayDraw` is deterministic, spreads over 1..3 (each >= 20 % of 300 ids) and gives the width `targetWidth` already returns.
- [ ] **Step 2:** `npx vitest run tests/hallway-width.test.mjs`. Expected: FAIL (exports missing).
- [ ] **Step 3: Implement** the six exports above in the leaf (imports stay `./prng.mjs` only; the bend's corner cell is the one diagonal to the turn on the side away from the turn's inside).
- [ ] **Step 4:** Run the Step 2 command. Expected: PASS, and the existing swelling tests unchanged. **Commit.**

### Task 3: Router lanes and door geometry

**Files:** Modify `scripts/dungeon-layout.mjs` (the seams Task 1 Step 2 lists); Test `tests/dungeon-router-pipeline.test.mjs`, `tests/dungeon-layout-endpoints.test.mjs`, `tests/dungeon-layout-default-identical.test.mjs`, a new `describe` in `tests/dungeon-layout.test.mjs`.

**Interfaces:**
- Consumes Task 2's `footprintCells`, `doorWidthFor`, `hallwayDraw`, `fullWidthHallwaysEnabled`.
- `makeLanePlacer().tryPlace(chain)`: `chain` gains optional `width` (1..3, default 1) and `side`; the conflict test and the stored floors use the footprint of the cell's floors (each floor rect inflated by `width - 1` cells on its side, plus the corner fill); width 1 is the code path of today.
- `routeEdgesTopologyAware({ ..., widthFor })`: `widthFor(edgeId) -> { width, side }` (default: always width 1). For each edge it runs the existing search at the target width and, when no candidate places, again at the next narrower width down to 1. Returns `widthByEdge: Map<edgeId, { width, side, doorWidth }>` (edges of width 1 are absent).
- `makeRoutingFor` returns `{ blockedCells, lanes, width?, side?, doorWidth? }`; `routingForLayout` passes `widthFor` from `hallwayDraw` only when `fullWidthHallwaysEnabled()`, and that gate state joins its memo key.
- `clampDoorStart(lo, hi, ideal, width = DOOR_WIDTH)`; the door builders (the seams of Task 1 Step 2) take `doorWidth` from `routing?.doorWidth ?? 1`: exit and entry spans are `[point, point + doorWidth)`, the margin opening is `{ offset, width: doorWidth }`. A face slot narrower than `doorWidth` (or a second door on the face that would overlap) lowers that edge's `doorWidth` to 1, never the hallway width.

- [ ] **Step 1: Write the failing tests:** (a) `makeLanePlacer`: two straight chains one cell apart place at width 1 each; at width 2 the second is refused and the search moves it; a width-3 chain hugging a placed floor is refused; width-1 results deep-equal today's. (b) `routeEdgesTopologyAware` with a `widthFor` returning 3 everywhere: every routed edge reports a `width` <= 3, the footprints of two placed edges never intersect in any cell, and no edge that resolved at width 1 is unresolvable at width 3 (a narrower width is taken instead). (c) the door: `buildEdgeCorridor` with `routing.doorWidth = 2` gives an `exitPoint`, `entryPoint` and `doorSpan` 2 cells long, inside the slot, with `clampDoorStart` honouring the width; a slot 1 cell long keeps 1; two doors on one face never overlap. (d) absent `widthFor` and `doorWidth`: `tests/dungeon-layout-default-identical.test.mjs` passes with its existing `GOLDEN_DIGEST`.
- [ ] **Step 2:** Run `npx vitest run tests/dungeon-layout.test.mjs tests/dungeon-router-pipeline.test.mjs tests/dungeon-layout-endpoints.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the interfaces above, editing only the Task 1 seam list.
- [ ] **Step 4:** Run the Step 2 files plus `tests/dungeon-layout-default-identical.test.mjs`, `tests/dungeon-layout-stubs-geometry.test.mjs`, `tests/dungeon-corridor-overshoot-sweep.test.mjs` and the scan guards. With the gate false every existing test passes unmodified. Expected: PASS. **Commit.**

### Task 4: The scene

**Files:** Modify `scripts/dungeon-scene.mjs` (`hallwayPlansForState` ~656, the room build ~839-880 and ~990-1040, the corridor build ~2272-2360); Test `tests/dungeon-scene-corridor-edge-tiles.test.mjs`, `tests/dungeon-scene-trap-placement.test.mjs`, `tests/dungeon-door-corridor-coverage.test.mjs`.

**Interfaces:**
- Consumes Tasks 2 and 3. `hallwayPlansForState(state)` returns the same `Map<edgeId, { segmentsKey, segments, plan }>` but, when `fullWidthHallwaysEnabled()`, `plan = { width, side, doorWidth, extraCells, doorCells: { exit, entry } }` built from `routingFor(edgeId)` and `footprintFits` against the whole layout (rooms, stubs, every other edge); the swelling branch runs only when full-width is off.
- `corridorEdgeTiles(input, { extraCells, widePieces })` is reused unchanged: the footprint's strip cells are `extraCells`, pieces come from openings, so the ends and the closed third cell pick `end`/`edge`.
- The door walls: the `doorSpansByFace` entries and the source door wall, the target entry wall, stub placeholders and hidden/reveal doors use a span `doorWidth` cells long; lock and trap stamps centre on the span; the room enclosure opening, the margin walls and `flankSegments` are computed from the footprint perimeter.

- [ ] **Step 1: Write the failing tests** (gate mocked on): a straight width-2 corridor has one tile per cell, ends as wide as the middle, no stacked tile, a floor tile in front of every door cell; width 3 has a wall behind the closed third cell and a 2-cell door; an L-bend has no hole and a wall on the outer ring; a width-1 edge is deep-equal to the gate-off scene; the door wall span of a width-2 edge is 200 px long and is one wall doc with one lock flag and one trap trigger (a real `buildPopulateAndUnlockGraphNode` on the `cState`/`cBuild` fixture of `tests/dungeon-scene-trap-placement.test.mjs`); stamps lie on the span centre; trap candidates are main cells first, then the strip; `corridorLengthFeetFromSegments` is unchanged; two doors on one face with a 2-cell door keep every span inside the face and apart.
- [ ] **Step 2:** Run the new and changed files. Expected: FAIL.
- [ ] **Step 3: Implement** in `dungeon-scene.mjs` at the named seams only; one-cell doors take the unchanged code path.
- [ ] **Step 4:** Run the Step 2 files, the scan guards and the source-pin tests for `dungeon-scene.mjs` (`grep -ln "dungeon-scene.mjs" tests/*.test.mjs`, those that `readFileSync` it). With the gate false every existing test passes unmodified. Expected: PASS. **Commit.**

### Task 5: Wide-door art, sweep, pins, flag and docs

- [ ] **Step 1: The wide-door art.** Add the two-cell door entry named in Task 1 Step 3 (falling back to the one-cell door art stretched over the span while the new image does not exist); test that the manifest lookup returns it for a 2-cell span and the one-cell art for a 1-cell span. Add the image through the art pipeline only if Task 1 found a composer for door art; otherwise the new image is a gap for the dispatcher and the gate stays off.
- [ ] **Step 2: Write the routed sweep** `tests/dungeon-full-width-sweep.test.mjs` (100 routed seeds, gate mocked on, `computeRunLayout({ topologyRouting: true })` to `planRunLayoutStubs` to `buildSceneForLayout`): no stacked tile; no wall across an open joint; no corridor tile in a room that is not an endpoint of its edge; a floor tile in front of every door cell (`tests/helpers/door-corridor-oracle.mjs`); a wall behind the closed third cell of every 3-wide hallway; no door longer than 2 or than its hallway; the verdict unchanged (same `goal`, `unreachable`, `seed`, `reseedTries` as gate off); counts of hallways by width and doors by size pinned to the Task 1 measurement.
- [ ] **Step 3:** In `tests/dungeon-corridor-joins-sweep.test.mjs` keep the gate-off numbers and move the #4351 `newWide` pin to the measured count in the gate-on pass only, each re-pin with a "#4357" comment.
- [ ] **Step 4: Flip the gate** (`FULL_WIDTH_HALLWAYS_ENABLED = true`) only if the owner accepted the two-cell door art (the ops-verifier asks him with the scratch screenshot, Gate) and Steps 2-3 are green; then re-run the corridor sweeps (joins, overshoot, walled, wall-crossing). Otherwise leave it false, say so on the ticket and tell the dispatcher; the merged code is then inert.
- [ ] **Step 5: Architecture docs** through the `update-architecture-docs` skill: `hallway-width.mjs`'s full-width role and the per-edge `doorWidth` in the dungeon-layout/scene prose of `docs/architecture.md` and the matching `GROUPS` entry; never the generated graph block. Run `grep -ln "generate-architecture-graph" tests/*.test.mjs` and those tests.
- [ ] **Step 6:** Run the whole-`scripts/` scan guards once. **Commit.**

## Gate

- Targeted tests and the sweeps green; gate-off runs byte-identical (default-identical digest and sweep pins unmoved); every re-pinned number carries a "#4357" comment.
- **Deployment impact:** none beyond the release job's version; no restart. **Architecture impact:** prose and `GROUPS` refreshed in the same PR (Task 5 Step 5).
- **Art gate:** the flag flips only after the owner accepts the two-cell door art; until then the merge is inert.
- **Verifier (ops-verifier, zz scratch scope, `noRewards`, `holdAi`):** (1) Task 1 Step 4 reads; (2) after release and with the gate on in a scratch build, find one 2-wide and one 3-wide hallway: the door opens as one 2-cell door, the third cell of the 3-wide one is walled, tokens path through, a lock and a trap trigger act once, a trap in the hallway lands on a hallway cell, the bends look closed; screenshot the door for the owner. A scratch layout with no wide hallway is a gap for the dispatcher. Delete scratch scenes by recorded ids only.

## Self-review

- **Spec coverage:** width door to door and fallback (Tasks 2 to 4); one wide door of min(width, 2) and the seeded cell of a 3-wide hallway (Tasks 2, 3, 4); per-connection `doorWidth` with default 1 and a too-short face keeping 1 (Task 3); router lanes reserve the footprint and fall back (Task 3); invariants and the new sweep checks (Task 5 Step 2); one lock, one trap trigger, centred stamps, door sound and clock length unchanged (Task 4); art and the constant (Task 5 Steps 1 and 4); placement in the strip (Task 4 trap test); first tasks, the measurement and the live door shape (Task 1).
- **Departures from the spec (sent to the specifier):** the spec threads `doorWidth` through exit and entry points, door slots, lane crossing points and turn segments. The plan keeps the route a one-cell spine, threads `doorWidth` only into the door and margin openings, and inflates the spine into the footprint in the lane placer and the scene; the outcome is the spec's (wide hallway, wide door, default 1 unchanged) with far fewer edits among the ~40 `DOOR_WIDTH` uses. Task 1 Step 2 fixes the exact list; if it shows a spine use must change too, stop and tell the dispatcher. The 3-wide door cells are the spine plus the seeded side (the spec's "my call"). The swelling code stays for the gate-off case.
- **Type consistency:** `hallwayDraw`, `footprintCells`, `doorCellsAt`, `doorWidthFor` (Task 2) are what Tasks 3 and 4 call; `routingFor(edgeId)` gives `width`, `side` and `doorWidth` (Task 3) to Task 4; `extraCells` is the #4351 option name.
- **Risk:** the router change is the part most likely to move existing pins; the default-identical digest and the gate-off sweeps catch it, and a width that does not fit always falls back instead of losing the edge.
