# Generated terrain Regions in rooms and corridors (#1043)

Refs #1043, #973, #1201, #2414, #2740, #3448. Date 2026-12-26.

## What exists

#973 is closed. The module registers a Terrain Region behavior (`scripts/terrain-region-behavior.mjs`; kinds `water`, `lava`, `chasm`, `rubble`, `stone`, `climbable`, `ceiling`, plus `submerged` for water). The terrain-aware pathing (`scripts/terrain.mjs`, `scripts/terrain-modes.mjs`), the swim, fly, burrow and climb rules and the submerged-water breath counter (`scripts/submerged-regions.mjs`, #1201) read it. Hand-made encounter maps already create terrain zones (`buildTerrainZoneRegionData` in `scripts/encounter-maps.mjs`, #2740: difficult, greater-difficult and water, with optional movement-stopping walls from #2414). Procedural dungeon rooms create none, so nothing in a generated dungeon exercises those rules. Rooms are built one at a time in `buildRoomAtGraphNode` (`scripts/dungeon-scene.mjs`) from a seed, a room `kind`, a `locationTag` and a theme.

## Design (owner approved 2026-12-26)

1. **A pure planner `scripts/room-terrain.mjs`:** `planRoomTerrain({ seed, roomId, kind, theme, locationTag, rect, doors, reserved })` returns zones in cell coordinates. A closed table maps theme and `locationTag` to the features a room may get: cave and aberration rooms rubble, water pools and chasms; ruins rubble and stone pillars; flooded or aquatic themes water; elemental, earth and construct tags stone and rubble; low-ceilinged themes may get a `ceiling` zone. Features: `rubble` (difficult 1), `water` (shallow, or deep and swimmable), `chasm`, `stone`, `climbable` (a chasm's walls), `ceiling`. No lava in v1 (deadly; needs its own damage handling).
2. **Seeded and isolated.** The planner draws from its own generator, `hash(seed, roomId, "terrain")`, never from the main sequence, so adding terrain cannot shift a room's layout, doors or encounters, and the same seed always gives the same terrain.
3. **Old runs are untouched.** A run-state `terrainVersion` is set to 1 only for runs created after this ships (as `layoutVersion` gates routing changes). A world setting "Generate terrain Regions" (default on for new runs) turns it off.
4. **A hard connectivity rule.** Walker-blocking features (deep water, chasm, stone) are placed only as pools or pits that leave a walkable route of at least one cell between every pair of doors, and never on a door cell or its ring, the party start, a feature or treasure token cell, a trap cell or an encounter slot cell. After placing, a flood fill over the room's cells verifies it; on failure the zone shrinks, then is dropped. Passable features (rubble, shallow water, climbable, ceiling) may touch those cells.
5. **Budget and room rules.** At most 25% of a room's floor cells and at most two zones. No terrain in the first narrative room, in safe-rest rooms, or in rooms carrying a hazard that owns its terrain through room state (#3448). Treasure rooms get only rubble and stone; combat and boss rooms get the full table.
6. **Corridors get rubble only:** one patch of at most 3 cells on a straight segment, never on a door or transit cell, so a corridor cannot be cut.
7. **Created in one call** per room after its walls (`scene.createEmbeddedDocuments("Region", ...)`), each region flagged `generatedTerrain: { roomId }` so a rebuild or removal can find it. Region data is checked against the registered Terrain behavior, as `createTerrainZoneRegions` does, and skipped with a log line if it is not registered.
8. **Art:** a Region colour per kind (the zone is visible with no art) and an optional overlay tile through the existing room-feature art manifest (`roomFeatureArtPath`, keys like `terrain-water`). A missing tile means colour only; no new art is required.
9. **Chasms** get the movement-stopping outline walls #2414 gives pit zones (walls that stop movement, not sight), so player tokens are stopped as well as the AI. A flying player token is for the GM to adjudicate.

## My calls (flagged for the owner)

The 25% budget and two-zone limit; no lava; the setting defaults on; chasm walls apply to players too.

## Left out

Lava and other damaging terrain, moving currents, elevation in generation, terrain in the first room, generated art assets.

## Plan Task 1

Read `roomRect` and the room cell model, and the walkable test the corridor router already uses, for the flood fill; measure the cost of one Region call per room.

## Tests (live-shaped)

- The planner is deterministic, and changing only the terrain stream leaves the main sequence's draws identical.
- Over 500 seeded rooms every door pair stays connected and every reserved cell stays clear (flood fill).
- The 25% and two-zone limits hold.
- The first room, safe-rest rooms and hazard-owned rooms get none; treasure rooms get only rubble and stone.
- Corridor rubble is one patch of at most 3 cells and never on a door or transit cell.
- A run without `terrainVersion` gets none; the setting off creates nothing.
- Region data matches the Terrain behavior schema and carries the flag.

## Architecture impact

A new leaf `scripts/room-terrain.mjs`, imported by `scripts/dungeon-scene.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code, `lang/` and a setting).
