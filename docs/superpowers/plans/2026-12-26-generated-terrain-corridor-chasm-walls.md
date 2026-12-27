# Generated Terrain: Corridor Rubble and Chasm Walls (Plan Patch) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the two pieces #1043's Task 3 left out: wire corridor rubble Regions into the scene (`createCorridorTerrain`, through the same gated one-call path as rooms) and add merged-edge chasm outline walls that stop movement but not sight.

**Architecture:** This patches `docs/superpowers/plans/2026-12-26-generated-terrain-regions.md` (merged; its code shipped in PR #3940: `scripts/room-terrain.mjs` planner, `scripts/room-terrain-regions.mjs` `createRoomTerrain`, called from `dungeon-scene.mjs:1026` gated by `terrainVersion >= 1` and the `generateTerrainRegions` setting). `planCorridorRubble({ seed, edgeId, segments, doors, transit })` is merged and tested. New: `createCorridorTerrain` beside `createRoomTerrain`, and a pure `buildChasmWallData` beside the encounter-map wall builder (`buildZoneWallData`, `scripts/encounter-maps.mjs:178`, #2414).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-generated-terrain-corridor-chasm-walls-design.md` (Refs #3955, #1043, #2414; addendum to `2026-12-26-generated-terrain-regions-design.md`).

**Depends on:** nothing unmerged (#1043's code is on `main`).

## Global Constraints

- **Corridor rubble:** `createCorridorTerrain(scene, { enabled, seed, edgeId, segments, doors, transit, gridSize })` in `scripts/room-terrain-regions.mjs`, mirroring `createRoomTerrain` (:55): `enabled` false does nothing; runs `planCorridorRubble` (25% chance, one patch of at most 3 cells, straight segments of 5+ cells only, never on a door or transit cell); builds one Region through the same builder with the `generatedTerrain` flag; creates it in ONE `createEmbeddedDocuments("Region", ...)` call; checks the terrain behavior is registered (as :63-68 do); never throws (log, return 0). Called once per edge right after `buildEdgeCorridor` returns the segments (`dungeon-scene.mjs`, ~2126; segments in grid cells, inclusive ends; transit cells from `buildTransitCellIfNeeded`; Task 1 confirms), under the same `terrainVersion >= 1` and setting gate. A corridor with no straight run gets nothing.
- **Chasm walls:** pure `buildChasmWallData(zone, { gridSize, moduleId })` returning wall creation data, one wall per merged outline edge of a chasm zone: the boundary of the zone's cell set (a cell edge with no chasm cell on the other side), collinear runs joined into one wall (a rectangular chasm is four walls), `move` blocked, `sight` NONE, numeric `CONST.WALL_*` enums read at call time with the same fallbacks as `buildZoneWallData` (20 / sight NONE 0 / door NONE 0 / closed 0 per its comment: confirm in Task 1), flagged `{ generatedTerrainWall: { roomId, zoneIndex } }`. `createRoomTerrain` creates them in the same room pass, only for `kind: "chasm"` zones (rubble, water, lava get none).
- **Doors stay clear:** the planner already keeps chasm cells two cells off every door face; tests assert no outline wall touches a door cell. Players are stopped too (decided in the parent spec); a flying player token is the GM's call (named limit; owner-approved as a deviation from RAW in #4008, GM override = scripted move `displace`; see README "Terrain regions"). Doors approximated as whole faces stays a note.
- **Regeneration:** the wall flag lets a re-run delete the room's old chasm walls first (`scene.deleteEmbeddedDocuments("Wall", ids)` for walls with that flag and `roomId`) so regenerating never doubles them; the deletion also never throws.
- `dungeon-combat.mjs` not touched. Agents never bump `module.json`. Architecture impact: none beyond existing imports (Task 2 checks `docs/architecture.md`). Deployment impact: world reload (module code under `scripts/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| corridor segments | `buildEdgeCorridor` return: segments in grid cells, inclusive ends (some anchors fractional) | Task 1; dungeon-scene.mjs ~243-276 |
| transit cells | from `buildTransitCellIfNeeded` | Task 1 |
| wall document | `{ c: [x1,y1,x2,y2], move, sight, door, ds, flags }`; movement-only wall has `sight: 0` | encounter-maps.mjs:178-199; Task 1 live |
| zone | `{ kind, cells: [{gx,gy}] }` from the planner (chasm kept off door faces) | room-terrain.mjs |

## Review Focus

- A v-stamped run with the setting on creates at most one corridor Region per edge and none on a door or transit cell; without `terrainVersion` or with the setting off, none.
- A rectangular chasm yields four joined walls with sight NONE; an L-shaped chasm yields the right merged edges; a rubble zone yields none.
- A re-run replaces the room's chasm walls (no doubling); no chasm wall touches a door cell.
- A throwing `scene` never breaks scene generation; the existing room Regions are unchanged.

## File Structure

- Modify `scripts/room-terrain-regions.mjs` (`createCorridorTerrain`, chasm walls in `createRoomTerrain`, regeneration delete), `scripts/encounter-maps.mjs` (`buildChasmWallData`, beside `buildZoneWallData`), `scripts/dungeon-scene.mjs` (one call per edge), the existing #1043 tests.
- Create `tests/generated-terrain-corridor-chasm.test.mjs`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm what `buildEdgeCorridor` returns (segments in grid cells, inclusive ends) and where the transit cells and door cells for `planCorridorRubble` come from at the call site; the live wall document shape for a movement-only wall (`sight: 0`, enum values in v14); how `createRoomTerrain`'s caller passes `terrainVersion` and the setting (`dungeon-scene.mjs:1026`) so the corridor call mirrors it.

### Task 2: Corridor Regions and chasm walls

**Files:** modify the files above; create the test.

**Interfaces:**
- Produces: `createCorridorTerrain(scene, opts): Promise<number>` (Regions created); `buildChasmWallData(zone, { gridSize, moduleId }): WallData[]`.

- [ ] **Step 1: Write the failing tests** (a scene fake with real wall and Region creation spies): the Review Focus lines, each as its own case, including an L-shaped chasm and a regeneration run.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/generated-terrain-corridor-chasm.test.mjs` (plus the existing `grep -ln "room-terrain\|createRoomTerrain\|buildZoneWallData" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** `createCorridorTerrain`, `buildChasmWallData` (outline-edge merge), the chasm walls in the room pass with the regeneration delete, and the one call per edge in `dungeon-scene.mjs`.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture check** (`update-architecture-docs`): run only if imports changed (`dungeon-scene.mjs` already imports `room-terrain-regions.mjs`).
- [ ] **Step 6: Ops-verifier live check (zz scratch scope; world-state writes only on a scratch generated run, never the live party scene):** a scratch run with the setting on shows a rubble Region in a corridor with a long straight segment and chasm outline walls that block a scratch token's movement but not its sight; a re-run does not double the walls.
- [ ] **Step 7: Commit** `git commit -m "feat(#3955): corridor rubble Regions and chasm outline walls"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: unchanged (checked in Step 5).
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: `createCorridorTerrain` and its call site (Task 2); `buildChasmWallData` and merged edges (Task 2); doors clear (tests); regeneration (Task 2); named limits; the five spec tests (Task 2); Task 1's reads.
- Found beyond the spec: the corridor segments may carry fractional anchors (`dungeon-scene.mjs` ~263), so the call must pass what `planCorridorRubble` already accepts (the merged planner's own tests are the contract); the regeneration delete is a second scene write needing the same never-throw guard; the chasm wall pass belongs inside `createRoomTerrain`'s try so a wall failure still returns the Region count.
- Left to code reads at implementation: Task 1's return shapes.
- Types: `createCorridorTerrain`, `buildChasmWallData`, the `generatedTerrainWall` flag named the same in every task.
