# Generated terrain: corridor rubble wiring and chasm outline walls (#3955)

Refs #3955, #1043, #2414. Date 2026-12-26. An addendum to `docs/superpowers/specs/2026-12-26-generated-terrain-regions-design.md`: the design (corridor rubble through the same one-Region path as rooms; chasm walls that also stop players) was settled there and approved. PR #3940 shipped the planner and the room Regions but left these two out; this spec pins the integration points for a plan patch.

## What the code shows

- `createRoomTerrain` (`scripts/room-terrain-regions.mjs`) is called from `scripts/dungeon-scene.mjs` after a room's walls, tile and light, gated by `terrainVersion >= 1` and the `generateTerrainRegions` world setting, and never throws.
- `planCorridorRubble({ seed, edgeId, segments, doors, transit })` is merged and tested: `{ zones: [{ kind: "rubble", cells }] }`, a 25% chance, one patch of at most 3 cells, only on straight segments of 5 or more cells, never on a door or transit cell.
- Corridors are built by `buildEdgeCorridor` (`dungeon-scene.mjs`, around line 2126) and transit cells by `buildTransitCellIfNeeded`.
- `buildZoneWallData` (`scripts/encounter-maps.mjs`, #2414) already makes "movement stops, sight does not" outline walls for pit zones, with a module flag per wall; the chasm variant sets sight to NONE.

## Design (owner approved 2026-12-26)

1. Corridor rubble: a new `createCorridorTerrain(scene, { enabled, seed, edgeId, segments, doors, transit, gridSize })` in `scripts/room-terrain-regions.mjs`, mirroring `createRoomTerrain`: it runs `planCorridorRubble`, builds one Region through the same builder with the `generatedTerrain` flag, and creates it in one call under the same `terrainVersion` and setting gate, never throwing. It is called once per edge right after `buildEdgeCorridor` returns the segments. A corridor with no straight run gets nothing.
2. Chasm outline walls: a pure `buildChasmWallData(zone, { gridSize, moduleId })` beside the encounter-map builder, one wall per outline edge of each chasm zone with `move` blocked and `sight` NONE, flagged `{ generatedTerrainWall: { roomId, zoneIndex } }`. `createRoomTerrain` creates them in the same room pass, only for `kind: "chasm"` zones; rubble, water and lava zones get none.

## Details fixed here

- Outline edges are merged cell edges: the boundary of the zone's cell set (a cell edge with no chasm cell on the other side), with collinear runs joined into one wall, so a rectangular chasm is four walls.
- Doors stay clear: the planner already keeps chasm cells two cells off every door face, so no outline wall can sit on a doorway; the tests assert it.
- Players are stopped too, as already decided; a flying player token is the GM's call (a named limit, unchanged).
- Regeneration: the wall flag lets a re-run delete the room's old chasm walls first, so regenerating a room never doubles them.

## Left out

Doors approximated as whole faces stays a note, as the ticket says.

## Plan Task 1

Confirm what `buildEdgeCorridor` returns (the segments in grid cells, inclusive ends), where the transit cells come from, and the live wall document shape for a movement-only wall (`sight: 0`).

## Tests (live-shaped)

A scene fake with real wall and Region creation spies:

- a v-stamped run with the setting on creates at most one corridor Region per edge and none on a door or transit cell;
- a run without `terrainVersion`, or with the setting off, creates none;
- a rectangular chasm yields four joined walls with sight NONE, and a rubble zone yields none;
- a re-run replaces the room's chasm walls;
- a chasm wall never touches a door cell.

## Architecture impact

None beyond the existing imports (the plan checks).

## Deployment impact

World reload (module code under `scripts/`).
