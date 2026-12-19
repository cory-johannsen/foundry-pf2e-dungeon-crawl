# Encounter-Map Terrain Zones Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each encounter map author `terrainZones` (difficult, greater-difficult, water shallow/deep) that become Regions on the battle scene, then annotate the 28 maps.

**Architecture:** `terrainZones` is parsed in `scripts/encounter-maps.mjs` next to `forbiddenZones` (geometry validation shared via `parseZone`), turned into Region data by a new `buildTerrainZoneRegionData`, and created by a new `createTerrainZoneRegions` in `scripts/encounter-scene.mjs` called from `createEncounterScene`. Difficulty uses the system's `environmentFeature` behaviour; water uses the module's existing Terrain behaviour (`kind: "water"`, `submerged` for deep). No movement or swim code is added. Data authoring follows the #2414 recipe (overlay image per map, owner review, four maps per PR).

**Tech Stack:** Vitest, Ajv (schema test), sharp (overlay tool), plain ESM modules.

**Spec:** `docs/superpowers/specs/2026-12-19-encounter-map-terrain-zones-design.md` (#2740)

## Global Constraints

- `forbiddenZones` and `buildForbiddenRegionData` / `buildZoneWallData` are unchanged; terrain zones never create walls.
- Zone `kind` is exactly one of `difficult`, `greater-difficult`, `water`; `depth` (`shallow` | `deep`) is accepted only on `water`.
- Difficulty is `environmentFeature` with `system.terrain.difficult` 1 (difficult) or 2 (greater-difficult); nothing else computes it.
- Water is behaviour type `pf2e-dungeon-crawl.terrain`, `system.kind: "water"`, `system.submerged` true for `deep`, false for `shallow`.
- Region flag: `flags["pf2e-dungeon-crawl"].encounterTerrainZone = { mapId, index }`.
- Bad zone: dropped with a problem line `map <id>: terrain zone <index>[ (<note>)]: <reason>`; the map still loads.
- No `module.json` version edits (the merge-time job versions the release). Targeted tests only; include the whole-`scripts/` scan guards (see memory/CLAUDE.md) before pushing.
- No new code in `scripts/dungeon-combat.mjs`.

## Live data shape (per field)

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| `environmentFeature` behaviour `system.terrain.difficult` | number 0/1/2 (`terrain.mjs pf2eDifficult` also tolerates `{value}`) | same | `scripts/terrain.mjs:20-24`, `tests/terrain.test.mjs` fixtures use the number; the ops-verifier confirms with a read-only query of an existing `environmentFeature` behaviour (zz scratch scope) before the first batch PR, and the creation data in Task 2 is adjusted if a required sibling field exists |
| module Terrain behaviour `system.kind` / `system.submerged` | strings / boolean on the DataModel (`terrain-region-behavior.mjs`) | n/a | `terrain.mjs terrainAt` reads `system.kind`, `system.submerged === true` |
| `scene.regions` / `region.behaviors` | `regions` a collection (`.contents`), `behaviors` a collection, each behaviour has `type`, `disabled`, `system` | n/a | `terrain.mjs listOf`; `tests/encounter-map-forbidden-routing.test.mjs regionFrom` |
| catalogue zone | array of `{x,y,w,h}` or `{points}` in grid cells, plus `kind`, `note`, `depth` | JSON in `data/encounter-maps.json` | spec section 1 |

Tests in Tasks 2 and 4 build Regions in the live shape (behaviours as a `{contents}` collection, `disabled: false`, `testPoint`) and also assert the raw creation data.

## Review Focus

- A zone with `kind: "water"` and no `depth`: expected to be valid and shallow (`submerged` false). Pinned in Task 1 and 2.
- A `terrainZones` value that is not an array: expected "ignored" problem line, map loads. Task 1.
- A zone carrying `walls`: expected rejected (terrain zones never wall). Task 1.
- Terrain behaviour type not registered on a scene: expected no throw, the registered kinds still created, error logged. Task 3.
- Overlapping difficult and water zones at one point: `terrainAt` takes the max difficulty and still reports water. Task 4.

---

### Task 1: Parse and validate `terrainZones`; schema

**Files:**
- Modify: `scripts/encounter-maps.mjs` (`parseCatalogueWithProblems`, new `parseTerrainZone`)
- Modify: `data/schema/encounter-maps.schema.json`
- Test: `tests/encounter-map-terrain-zones.test.mjs` (create)

**Interfaces:**
- Produces: each `MapEntry` gains `terrainZones: TerrainZone[]` (always an array). `TerrainZone = { kind: "rect"|"polygon", x,y,w,h | points, zoneKind: "difficult"|"greater-difficult"|"water", depth?: "shallow"|"deep", note?: string }`. The geometry key stays `kind` as in forbidden zones, so the terrain type is `zoneKind` in the parsed shape; the authored JSON key is `kind`.
- `export const TERRAIN_ZONE_KINDS = ["difficult", "greater-difficult", "water"]`.

- [ ] **Step 1: Write the failing tests** in `tests/encounter-map-terrain-zones.test.mjs` using `parseCatalogueWithProblems` with an `entry(terrainZones)` helper (as in `tests/zone-overlay.test.mjs`): `valid rect of each kind loads with zoneKind set`; `polygon zone loads`; `water without depth is accepted and carries no depth`; `unknown kind is dropped with problem "map m: terrain zone 0: ..."`; `depth on a difficult zone is dropped`; `depth other than shallow/deep is dropped`; `zone with walls key is dropped`; `bad polygon and out-of-grid rectangle are dropped`; `non-array terrainZones gives "map m: terrainZones is not an array; ignored"`; `a bad zone keeps its siblings and the map`; `map without the field has terrainZones []`; `forbiddenZones parse unchanged` (deep-equal against an entry with both fields). Add a schema test with Ajv (copy the setup from `tests/encounter-maps-data.test.mjs`) that a valid terrainZone passes and an unknown kind fails.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/encounter-map-terrain-zones.test.mjs`, expected FAIL (`terrainZones` undefined).
- [ ] **Step 3: Implement** `parseTerrainZone(z): TerrainZone | string` in `scripts/encounter-maps.mjs`: reject non-objects and a `walls` key with reason strings, validate `kind` against `TERRAIN_ZONE_KINDS` and `depth` (water only), then reuse `parseZone` for geometry (drop its `walls` field from the result, move the authored `kind` to `zoneKind`). Wire it into `parseCatalogueWithProblems` with the problem line format from Global Constraints, mirroring the `forbiddenZones` block. Add the `terrainZones` property and `terrainZone` definition (oneOf rect/polygon, `kind` enum required, `depth` enum, `note`) to the schema; `additionalProperties: false`, no `walls`.
- [ ] **Step 4: Run** the same command, expected PASS; also `npx vitest run tests/encounter-maps.test.mjs tests/encounter-maps-data.test.mjs` still green.
- [ ] **Step 5: Commit** `feat(#2740): parse terrainZones on encounter maps`.

### Task 2: Region creation data

**Files:**
- Modify: `scripts/encounter-maps.mjs`
- Test: `tests/encounter-map-terrain-zones.test.mjs`

**Interfaces:**
- Consumes: `TerrainZone` from Task 1.
- Produces: `export function buildTerrainZoneRegionData(map, { gridSize = 64, terrainBehaviorType = "pf2e-dungeon-crawl.terrain", moduleId = "pf2e-dungeon-crawl" } = {}): RegionData[]`; `[]` for a map without zones.

- [ ] **Step 1: Write failing tests:** difficult gives one behaviour `{ type: "environmentFeature", system: { terrain: { difficult: 1 } } }`; greater-difficult gives `difficult: 2`; deep water gives `{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water", submerged: true } }`; shallow and depth-less water give `submerged: false`; each Region has `flags["pf2e-dungeon-crawl"].encounterTerrainZone` equal to `{ mapId, index }` with the index in the authored array; shapes are pixel rectangle/polygon as in `buildForbiddenRegionData`; names are `Difficult: <note|label>`, `Greater difficult: ...`, `Water: ...`; a map with no zones gives `[]`; `buildZoneWallData` for a map with only terrain zones gives `[]`.
- [ ] **Step 2: Run to verify failure.**
- [ ] **Step 3: Implement** `buildTerrainZoneRegionData` modelled on `buildForbiddenRegionData` (shape conversion identical; colours: difficult `#b8862b`, greater-difficult `#a14a1e`, water `#2f6fb5`; `visibility: 2`).
- [ ] **Step 4: Run to verify pass.**
- [ ] **Step 5: Commit** `feat(#2740): Region data for terrain zones`.

### Task 3: Create the Regions on the battle scene

**Files:**
- Modify: `scripts/encounter-scene.mjs` (new `createTerrainZoneRegions`, call from `createEncounterScene` after `createForbiddenRegions`)
- Test: `tests/encounter-scene.test.mjs` (extend the #1928/#2414 block)

**Interfaces:**
- Consumes: `buildTerrainZoneRegionData`.
- Produces: `export async function createTerrainZoneRegions(scene, map, { registeredTypes } = {}): Promise<number>` returning how many Regions were created; never throws.

- [ ] **Step 1: Write failing tests** beside the existing forbidden-region ones: `createEncounterScene` on a map with only terrainZones makes one `Region` call (and no Wall call); a map with both zone lists makes Region, Region, Wall calls in that order (`created.map(c => c[0])` equals `["Region","Region","Wall"]`); `createTerrainZoneRegions` returns the count, 0 for no zones, 0 for a null scene, 0 when `createEmbeddedDocuments` throws (logged with `#2740` and the map id); when only `environmentFeature` is registered (`CONFIG.RegionBehavior.dataModels` lacks the module Terrain type) the water Regions are skipped, difficult ones created, and the error names the missing type; the retry and outdoor-lighting paths create the zones exactly once.
- [ ] **Step 2: Run** `npx vitest run tests/encounter-scene.test.mjs`, expected FAIL.
- [ ] **Step 3: Implement** `createTerrainZoneRegions` modelled on `createForbiddenRegions`: read the registered types from `globalThis.CONFIG?.RegionBehavior?.dataModels` (overridable by `registeredTypes`), filter Region data whose behaviour type is absent, create the rest in one `createEmbeddedDocuments("Region", ...)` call.
- [ ] **Step 4: Run** `npx vitest run tests/encounter-scene.test.mjs tests/encounter-map-forbidden-routing.test.mjs`, expected PASS.
- [ ] **Step 5: Commit** `feat(#2740): create terrain-zone Regions with the encounter scene`.

### Task 4: Terrain reads the zones (live-shape integration)

**Files:**
- Test: `tests/encounter-map-terrain-zones-routing.test.mjs` (create); no production change expected.

**Interfaces:**
- Consumes: `parseCatalogueWithProblems`, `buildTerrainZoneRegionData`, `terrainAt` from `scripts/terrain.mjs`, `submergedAt` from `scripts/submerged-regions.mjs`.

- [ ] **Step 1: Write the tests** using the `regionFrom` pattern of `tests/encounter-map-forbidden-routing.test.mjs` (collection-shaped behaviours with `disabled: false`, `testPoint` over the pixel shape): `terrainAt` inside a difficult zone gives `difficulty 1`, inside a greater-difficult zone `2`, outside `0`; inside deep water `kinds` has `water` and `zones[0].submerged === true` and `submergedAt` is true; shallow gives `submerged: false`; difficult overlapping water gives `difficulty 1` and `water`; a second fixture variant passes `system.terrain.difficult` as `{ value: 1 }` and still reads 1.
- [ ] **Step 2: Run** the file. Expected PASS immediately (the test pins the contract). If it fails, fix the data builder in Task 2, not `terrain.mjs`.
- [ ] **Step 3: Commit** `test(#2740): terrain zones reach terrainAt in the live Region shape`.

### Task 5: Overlay tool draws terrain zones

**Files:**
- Modify: `tools/zone-overlay.mjs` (`zoneOverlaySvg`, the log line in `main`)
- Test: `tests/zone-overlay.test.mjs`

**Interfaces:**
- Consumes: `map.terrainZones`.
- Produces: terrain zones drawn after forbidden zones, `class="terrain-zone"`, fill and stroke by kind (difficult `#b8862b`, greater-difficult `#a14a1e`, shallow water `#6fb1e8`, deep water `#1d4a8a`), label `T<index>: <kind>[ <depth>]: <note>` escaped like the forbidden labels.

- [ ] **Step 1: Write failing tests:** one `terrain-zone` element per terrain zone at scaled coordinates, colour per kind/depth, label text escaped, forbidden zones still drawn exactly as before (existing tests stay green).
- [ ] **Step 2: Run** `npx vitest run tests/zone-overlay.test.mjs`, expect FAIL.
- [ ] **Step 3: Implement** the drawing and update the CLI summary to report both counts.
- [ ] **Step 4: Run** the same, expect PASS.
- [ ] **Step 5: Commit** `feat(#2740): zone overlay shows terrain zones`.

### Task 6: Data guard and alpine-meadow-tarn

**Files:**
- Modify: `data/encounter-maps.json` (alpine-meadow-tarn)
- Create: `docs/encounter-map-zones/alpine-meadow-tarn.jpg` (overwrite with the new overlay)
- Test: `tests/encounter-map-terrain-zones-data.test.mjs` (create)

- [ ] **Step 1: Write failing tests:** every shipped map loads with no problem line mentioning "terrain zone"; every terrain zone lies inside the 30 by 16 grid (parser already enforces; assert no problems); alpine-meadow-tarn has at least one `water` zone and at least one `difficult` zone, and no forbidden zone whose note is `Tarn` with `walls: false` remains (it is replaced).
- [ ] **Step 2: Run to verify failure** (the water assertions).
- [ ] **Step 3: Author** the zones: open `assets/encounter-maps/alpine-meadow-tarn.webp`, write the tarn as one or more `water` zones (`depth` by the art: darker centre `deep`, lighter margin `shallow`) in place of the forbidden Tarn zone, and the scree slopes as `difficult`. Render `node tools/zone-overlay.mjs alpine-meadow-tarn`, read the JPEG, correct and re-render until every zone matches the art (two passes). Do not touch the other forbidden zones.
- [ ] **Step 4: Run** the Task 6 file plus `tests/encounter-maps-data.test.mjs`, expect PASS.
- [ ] **Step 5: Commit** `feat(#2740): alpine-meadow-tarn water and scree zones`.

### Task 7: Gate and PR for the infrastructure and the first map

- [ ] **Step 1:** Run targeted tests: `tests/encounter-map-terrain-zones.test.mjs tests/encounter-map-terrain-zones-routing.test.mjs tests/encounter-map-terrain-zones-data.test.mjs tests/encounter-maps.test.mjs tests/encounter-maps-data.test.mjs tests/encounter-scene.test.mjs tests/encounter-map-forbidden-routing.test.mjs tests/zone-overlay.test.mjs tests/terrain.test.mjs tests/terrain-movement.test.mjs tests/module-manifests.test.mjs` plus the whole-`scripts/` scan guards, through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: all green.
- [ ] **Step 2:** Confirm no change to `dungeon-combat.mjs`, `module.json` or `modules/art/`, and that `docs/architecture.md` needs no refresh (no imports changed; the spec says none expected). If `tools/zone-overlay.mjs` or a script gained an import, run the `update-architecture-docs` skill.
- [ ] **Step 3:** Open the PR, label per CLAUDE.md, `Refs #2740, stays open` (no closing keyword), automerge with explicit `--subject/--body`; the owner approves the tarn overlay in review. Deployment impact: `scripts/` and `data/` change, a world reload after the update; the ops-verifier checks one battle scene on alpine-meadow-tarn live (zz scratch scope), not the worker.

### Tasks 8 to 14: Annotate the remaining 27 maps, four per PR

Each task is one PR, same recipe as Task 6 (red data test first for that batch, author zones from the art, two overlay passes with the owner reviewing each overlay in the PR, replace any water forbidden zone with `walls: false` by its `water` zone, targeted tests, `Refs #2740, stays open`). A map whose zones fail owner review is left out of its PR; a map the art shows no difficult terrain or water on gets `terrainZones: []` omitted and a note in the PR body. Each batch adds a describe block to `tests/encounter-map-terrain-zones-data.test.mjs` pinning, per map, the zone kinds the art needs (e.g. `reef-shipwreck` has `water`).

- [ ] **Task 8:** summit-plateau, desert-basin, crystal-cavern-stream, druid-stone-clearing
- [ ] **Task 9:** wine-cellar, reef-shipwreck, autumn-ruined-cabin, swamp-stilt-village
- [ ] **Task 10:** forest-glade, flooded-temple-ruins, swamp-plank-crossing, haunted-bog
- [ ] **Task 11:** farmyard, coastal-cliff-road, crossroads-wagon, river-ford
- [ ] **Task 12:** ruined-tower-hill, snowfield, forest-stream-log, elemental-plateau
- [ ] **Task 13:** shattered-ritual-ground, alley-crossroads, harbor-dockside, city-gate-bridge
- [ ] **Task 14:** tavern-common-room, merchant-shop, temple-nave. The last PR closes nothing; the ticket moves to `verification` after the live check.

## Self-review

Spec sections 1 to 7 map to Tasks 1 (field, loader, schema), 2 to 4 (Regions, no invented rules), 5 to 14 (annotation, replacement of water forbidden zones, review overlays). Items left out by the spec (swim DCs, currents, shallow fall depth) have no task.

## Review notes

- Shallow water is still 20 ft deep for falls (#2220); flagged in the spec, unchanged here.
- The `environmentFeature` creation shape is confirmed read-only by the ops-verifier before the first batch merges (see the live-shape table).
