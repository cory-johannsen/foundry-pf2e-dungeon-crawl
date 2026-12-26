# Generated Terrain Regions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Procedurally generated dungeon rooms and corridors get terrain Regions (rubble, water, chasms, stone, climbable chasm walls, ceilings) from a seeded pure planner, so the module's existing terrain rules (pathing, swim, fly, burrow, climb, submerged breath) are exercised in generated dungeons, without ever cutting a room off or shifting an existing layout.

**Architecture:** A pure planner `scripts/room-terrain.mjs` (`planRoomTerrain`) returns zones in cell coordinates from its own PRNG stream. `buildRoomAtGraphNode` (`scripts/dungeon-scene.mjs:670`) calls it after the room's walls and creates the Regions in one `scene.createEmbeddedDocuments("Region", ...)` call, reusing the Terrain behavior type check of `createTerrainZoneRegions` (`scripts/encounter-scene.mjs:165`) and the zone-to-Region builder pattern of `buildTerrainZoneRegionData` (`scripts/encounter-maps.mjs:155`, #2740). A run-state `terrainVersion` (stamped on new runs, like `layoutVersion`, `dungeon-layout.mjs` ~158) and a world setting gate it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, `scripts/prng.mjs` (`splitmix32`, `seedFromString`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-generated-terrain-regions-design.md` (Refs #1043, #973, #1201, #2414, #2740, #3448).

**Depends on:** nothing unmerged (#973 closed; #2414 and #2740 on `main`). The hazard room-state work (#3448) is read by the "hazard owns its terrain" exclusion: Task 1 confirms how that is detected; if its code is unmerged the exclusion reads the hazard's flag and the plan notes it.

## Global Constraints

- **Planner (pure, no Foundry globals):** `planRoomTerrain({ seed, roomId, kind, theme, locationTag, rect, doors, reserved })` returns `{ zones: [{ kind, cells: [[cx, cy]], depth? }] }` in cell coordinates. A closed table maps theme and `locationTag` to allowed features: cave and aberration: rubble, water pools, chasms; ruins: rubble and stone pillars; flooded or aquatic: water; elemental, earth and construct tags: stone and rubble; low-ceilinged themes may get a `ceiling` zone. Features: `rubble` (difficult 1), `water` (shallow, or deep and swimmable), `chasm`, `stone`, `climbable` (a chasm's walls), `ceiling`. NO lava in v1.
- **Seeded and isolated:** its generator is `splitmix32(seedFromString(`${seed}|${roomId}|terrain`))`-style (`hash(seed, roomId, "terrain")`), never the main sequence, so adding terrain cannot shift a room's layout, doors or encounters; same seed gives the same terrain.
- **Gating:** run-state `terrainVersion = 1` stamped only on runs created after this ships; a world setting "Generate terrain Regions" (default on for new runs; a run without `terrainVersion`, or the setting off, creates nothing). Old runs are untouched.
- **Hard connectivity:** walker-blocking features (deep water, chasm, stone) are placed only as pools or pits leaving a walkable route of at least one cell between every pair of doors, never on a door cell or its ring, the party start, a feature or treasure token cell, a trap cell or an encounter slot cell (`reserved`). After placing, a flood fill over the room's walkable cells verifies it; on failure the zone shrinks, then is dropped. Passable features (rubble, shallow water, climbable, ceiling) may touch those cells.
- **Budget and room rules:** at most 25% of a room's floor cells and at most two zones. No terrain in the first narrative room, in safe-rest rooms, or in rooms carrying a hazard that owns its terrain through room state (#3448). Treasure rooms get only rubble and stone; combat and boss rooms get the full table.
- **Corridors:** rubble only, one patch of at most 3 cells on a straight segment, never on a door or transit cell, so a corridor cannot be cut.
- **Regions:** created in one call per room after its walls; each flagged `generatedTerrain: { roomId }` so a rebuild or removal finds it; data checked against the registered Terrain behavior (skipped with a log line if it is not registered); a Region colour per kind and an optional overlay tile through `roomFeatureArtPath` (keys like `terrain-water`; a missing tile means colour only, no new art).
- **Chasms** also get the movement-stopping outline walls #2414 gives pit zones (stop movement, not sight), so player tokens are stopped as well as the AI; a flying player token is the GM's call.
- **Specifier's calls (flagged for the owner in the PR body):** the 25% budget and two-zone limit; no lava; the setting defaults on; chasm walls apply to players too.
- **Left out:** lava and damaging terrain, currents, elevation in generation, terrain in the first room, generated art assets. `dungeon-combat.mjs` not edited. Agents never bump `module.json`. Deployment impact: world reload (module code, `lang/` and a setting).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| room rect | `{ gx, gy, gw, gh }` in grid cells (`roomRect`, `dungeon-layout.mjs:66`) | the code |
| terrain Region data | the shape `buildTerrainZoneRegionData` returns (shape, behavior `pf2e-dungeon-crawl.terrain`, kind, difficulty, flags) | encounter-maps.mjs:155 |
| run state | `{ layoutVersion, ... }` stamped at creation; `terrainVersion` added beside it | dungeon-layout.mjs:158 |
| room | `{ id, kind, theme, locationTag, ... }`; first room is the narrative intro | dungeon-scene.mjs:670 |
| seed | the run seed string/number the layout uses | dungeon-layout.mjs |

## Review Focus

- Over 500 seeded rooms every door pair stays connected and every reserved cell stays clear; the 25% and two-zone limits hold.
- Adding terrain leaves a room's walls, doors, encounters and the main PRNG draws byte-identical; the same seed gives the same terrain.
- A run without `terrainVersion`, a rebuilt old run and the setting off create nothing.
- The first room, safe-rest rooms and hazard-owned rooms get none; treasure rooms only rubble and stone.
- A corridor patch is at most 3 cells on a straight segment and never on a door or transit cell; a chasm's walls stop a player token.

## File Structure

- Create `scripts/room-terrain.mjs`, `tests/room-terrain.test.mjs`, `tests/room-terrain-scene.test.mjs`.
- Modify `scripts/dungeon-scene.mjs` (the call after walls, corridor patches, chasm walls), the run creation site that stamps `layoutVersion`, `scripts/module.mjs` (the setting registration), `lang/en.json`, `docs/architecture.md` / `GROUPS`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read `roomRect` and the room cell model (`gx/gy/gw/gh`, margins, `cellMarginWalls`), the door list a room carries and the cells of the party start, features, treasure, traps and encounter slots at the point `buildRoomAtGraphNode` has walls built; read the walkable test the corridor router already uses and reuse it for the flood fill; find where a new run's state is stamped (`layoutVersion`) and where `terrainVersion` goes; find how a hazard "owns its terrain through room state" (#3448: a flag or a room-state key) and the first-room and safe-rest room tests; read `createTerrainZoneRegions` and #2414's pit outline walls (`buildZoneWallData`); measure (ops-verifier, read-only) the cost of one `createEmbeddedDocuments("Region")` call per room on a built dungeon scene.

### Task 2: The pure planner

**Files:** Create `scripts/room-terrain.mjs`, `tests/room-terrain.test.mjs`.

**Interfaces:**
- Produces: `TERRAIN_TABLE` (frozen: theme/`locationTag` -> allowed kinds), `planRoomTerrain(args): { zones }`, `planCorridorRubble({ seed, edgeId, segments, doors, transit }): { zones }`, `doorsConnected(cells, doors, blocked): boolean`.

- [ ] **Step 1: Write the failing tests:** deterministic for a seed; changing only the terrain stream leaves the main sequence's draws identical (spy on the PRNG); over 500 seeded rooms every door pair stays connected and every reserved cell clear (flood fill); at most 25% of floor cells and two zones; the first room, safe-rest and hazard-owned rooms get none; treasure rooms only rubble and stone; a chasm gets `climbable` wall zones; corridor rubble at most 3 cells on a straight segment and never on a door or transit cell; an impossible placement (a tiny room) yields no blocking zone.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/room-terrain.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the planner (imports only `prng.mjs`; shrink-then-drop on a failed flood fill).
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.

### Task 3: Scene integration, gating and setting

**Files:** Modify the files above.

**Interfaces:**
- Produces: `buildGeneratedTerrainRegionData(zones, { gridSize, terrainBehaviorType, roomId, art })` (a thin adapter over the #2740 builder pattern); the `generatedTerrain` flag; setting `generateTerrainRegions`.

- [ ] **Step 1: Write the failing tests** (a scene fake with walls, `createEmbeddedDocuments` spy): a v-stamped run with the setting on creates one Region call per room with the flag and valid Terrain behavior data; a run without `terrainVersion` and the setting off create nothing; the Terrain behavior not registered skips with a log line; chasm outline walls are created; a rebuild finds and replaces flagged Regions; room walls, doors and encounters are identical with and without terrain (snapshot).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/room-terrain-scene.test.mjs tests/room-terrain.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the `terrainVersion` stamp beside `layoutVersion`, the setting (`module.mjs`, `config` visible, default true, world scope), the call in `buildRoomAtGraphNode` after walls, the corridor patch call, the chasm walls and the colour/overlay keys, and the `lang/en.json` strings.
- [ ] **Step 4: Run to verify pass:** the same files plus the dungeon-scene tests (`ls tests | grep -i "dungeon-scene\|dungeon-layout"`), `tests/encounter-maps*.test.mjs`, the terrain tests (`ls tests | grep -i terrain`), the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (the new leaf imported by `dungeon-scene.mjs`, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** generate a scratch dungeon with a cave theme: terrain Regions appear on the map with colours, the AI path routes around a chasm, a player token is stopped at a chasm wall, and every room is still traversable door to door; generate another with the setting off: no Regions. Delete the scratch scene afterwards.
- [ ] **Step 7: Commit** `git commit -m "feat(#1043): generated terrain Regions in rooms and corridors"` (one commit per task is fine).

## Gate

- Targeted tests, the dungeon-scene and terrain tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: planner and table (Task 2); isolated PRNG (Task 2); `terrainVersion` and setting (Task 3); connectivity flood fill (Tasks 1, 2); budget and room rules (Task 2); corridor rubble (Task 2); one-call creation with flag and behaviour check (Task 3); art keys (Task 3); chasm walls (Task 3); Task 1's cell-model and cost reads; the spec's seven tests (Tasks 2, 3).
- Plan-level choice: the planner and the integration are separate tasks so the 500-room connectivity test runs with no Foundry globals.
- Left to code reads at implementation: Task 1's cell model, run-stamp site, hazard-owned-terrain detection and Region-call cost.
- Types: `planRoomTerrain`, `planCorridorRubble`, `doorsConnected`, `buildGeneratedTerrainRegionData` and the `generatedTerrain` flag are named the same in every task.
