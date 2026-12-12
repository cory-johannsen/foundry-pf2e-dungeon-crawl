# Encounter-Map Forbidden Zones Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An encounter map in `data/encounter-maps.json` may list `forbiddenZones`; the encounter scene created for that map gets one Region per zone carrying the module's Terrain behavior at kind `forbidden` (#1843), so AI movement routes around the solid art. No zone ships.

**Architecture:** `parseCatalogue` (pure, `scripts/encounter-maps.mjs`) validates each zone against the scene's fixed grid and drops only a bad zone, reporting a problem naming the map and zone. A new pure `buildForbiddenRegionData(map, opts)` turns the kept zones into Region creation data. `createEncounterScene` (`scripts/encounter-scene.mjs`) creates those Regions after `Scene.create`, on both of its return paths, logging a failure and keeping the scene.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest, Ajv (schema test).

**Spec:** `docs/superpowers/specs/2026-12-12-encounter-map-forbidden-zones-design.md`; builds on #1843 (`docs/superpowers/specs/2026-12-10-forbidden-zones-design.md`) and #1296 (encounter scenes).

## Global Constraints

- Zone shapes (grid cells from the map's top-left, plus optional `note`): rectangle `{ x, y, w, h }`; polygon `{ points: [[x, y], ...] }`.
- Rejected, dropping only that zone: outside the map's grid, `w` or `h` not above 0, fewer than three polygon points. The problem names the map and the zone (its index and note).
- Region name `Forbidden: <note or map label>`; behavior `{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "forbidden" } }`; the Region carries the module flag `flags["pf2e-dungeon-crawl"].encounterForbiddenZone = { mapId, index }`.
- A failed Region creation is logged and the scene is kept and used as before. No migration; `data/encounter-maps.json` `version` rises 1 to 2 and no map gets a zone.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number; update the `download` URL). This plan PR is docs-only and does not bump. "Refs #1928, stays open".

## Live shape of the fields read and written

Checked from the module's own source (`scripts/prose-zones.mjs` `buildZoneRegionData`, `scripts/terrain.mjs`, `scripts/encounter-scene.mjs`) and the existing #1843 test fixture; no live world query was run by the planner, so Task 3 carries a live-check gate step for the worker.

| Field | Catalogue / data shape | Live shape | Notes |
|---|---|---|---|
| polygon points | `[[x, y], ...]` in grid cells | Region shape `{ type: "polygon", points: [x1, y1, x2, y2, ...], hole: false }`, flat pixel numbers | Task 2 converts; a test pins both |
| rectangle | `{ x, y, w, h }` cells | `{ type: "rectangle", x, y, width, height, rotation: 0, hole: false }` pixels | rename `w`/`h` |
| scene grid | `GRID` 64 px, width 1920, height `floor(1536*1920/2752/64)*64` = 1024 | `scene.grid.size`, `scene.width`, `scene.height` (numbers) | 30 by 16 cells; Task 1 exports the cell counts |
| `scene.regions` | not read | an embedded collection (`.contents`, `.get(id)`), not an Array | read through `Array.from(scene.regions?.contents ?? scene.regions ?? [])` as `prose-zones.mjs` does |
| Terrain behavior | not read | `region.behaviors` collection; `behavior.system.kind` string; type registered in `CONFIG.RegionBehavior.dataModels["pf2e-dungeon-crawl.terrain"]` | creation is refused (logged) when not registered, like `createZone` |
| `region.testPoint` | not read | takes the object form `{ x, y, elevation }` | #1843's AI test fixture fakes it identically |

Type branches: a zone is a rectangle when it has numeric `x, y, w, h` and a polygon when it has a `points` array; an entry with both or neither is invalid (Task 1 lists both shapes in its tests).

## Review Focus

- A zone that runs off the map (even by one cell) or has zero or negative size is dropped, and only it; the other zones and the map survive (Task 1).
- A polygon with two points, repeated points or non-numeric coordinates is dropped, not crashed on (Task 1).
- A map with zones and a map with none behave identically to today when Region creation throws, and the scene is returned (Task 3).
- Both `createEncounterScene` return paths (plain and outdoor-lighting, including the retry after the options are rejected) create the zones exactly once (Task 3).
- The generated Region reads as forbidden through the real `terrainAt`, so an AI path routes around it (Task 4).
- Party and enemy spawn strips (3 squares deep along an edge) could sit inside a zone: not handled by this ticket; see Planner findings.

## Planner findings

- **Hard-coded scene size.** The scene is always 1920 px wide with 64 px squares (30 cells) and a height of 1024 px (16 cells), because `SCENE_WIDTH`, `GRID` and `SCENE_HEIGHT` are module constants and every bundled map is 2752x1536. "Outside the map's grid" therefore means outside 30 by 16; Task 1 exports `ENCOUNTER_GRID_CELLS = { cols: 30, rows: 16 }` from `encounter-scene.mjs`'s constants through a pure place (`encounter-maps.mjs` cannot import the Foundry-bound file) and a test pins it against the derivation.
- **`createEncounterScene` has three return statements** (no options; options rejected and retried; options applied). Zones go through one wrapper so none is missed (Task 3).
- **Spawn strips can land in a zone.** `encounter-generator.mjs` spawns the party and enemies in 3-square strips along two opposite edges with no forbidden check. The spec does not cover this and no zone ships, so it stays out; the first map to ship a zone near an edge needs it (owner-review point, below).
- **The map's `axis` and the zones are independent**; the data loader needs no other change (`loadEncounterMaps` calls `parseCatalogue`).
- **Problems reporting.** `parseCatalogue` returns an array and has no problems channel. Task 1 adds `parseCatalogueWithProblems(raw)` returning `{ maps, problems }` and keeps `parseCatalogue(raw)` as its `.maps`; `loadEncounterMaps` logs the problems with `console.warn`.

---

### Task 1: The data, the schema and the validation

**Files:**
- Modify: `scripts/encounter-maps.mjs` (`parseCatalogue`, new `parseCatalogueWithProblems`, `ENCOUNTER_GRID_CELLS`), `scripts/data-loader.mjs` (`loadEncounterMaps` ~82), `data/schema/encounter-maps.schema.json` (a `forbiddenZone` definition), `data/encounter-maps.json` (`version` 2)
- Test: `tests/encounter-maps.test.mjs`, `tests/encounter-maps-data.test.mjs`

**Interfaces:**
- Produces: `ENCOUNTER_GRID_CELLS = { cols: 30, rows: 16 }`; `parseCatalogueWithProblems(raw) => { maps: MapEntry[], problems: string[] }` where a `MapEntry` gains `forbiddenZones: Zone[]` (empty array when none; `Zone` is `{ kind: "rect", x, y, w, h, note? }` or `{ kind: "polygon", points: [[x, y], ...], note? }`); each problem reads `map <id>: forbidden zone <index><note>: <reason>`; `parseCatalogue(raw)` returns `parseCatalogueWithProblems(raw).maps`; the schema's zone is `oneOf` a rectangle (`x`, `y` at least 0, `w`, `h` above 0) and a polygon (`points` at least 3 pairs of numbers), each with an optional string `note`, `additionalProperties: false`.

- [ ] **Step 1: Write the failing tests.** `encounter-maps.test.mjs`: a good rectangle (`{ x: 2, y: 3, w: 4, h: 2 }`) and a good polygon (three points) pass and come back normalized; each of these is dropped alone with a problem naming the map and the zone: `x + w` above 30, `y + h` above 16, negative `x`, `w: 0`, `h: -1`, two polygon points, a point outside the grid, a non-numeric coordinate, an entry with both `points` and `x`; a map keeps its other zones when one is dropped; a map without `forbiddenZones` gets `[]`; `ENCOUNTER_GRID_CELLS` equals `{ cols: 1920 / 64, rows: Math.floor(((1536 * 1920) / 2752) / 64) }`. `encounter-maps-data.test.mjs`: the shipped file validates against the extended schema, has `version` 2, and no map has zones; a schema-level negative control (an Ajv run over a map with `w: 0`) fails; `loadEncounterMaps` over a stubbed fetch holding one bad zone resolves the map without it and calls `console.warn` once.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/encounter-maps.test.mjs tests/encounter-maps-data.test.mjs` FAIL.
- [ ] **Step 3: Implement** the validator (rectangle needs numeric `x, y, w, h`; polygon needs an array of at least three `[x, y]` finite pairs; all coordinates within `0..cols` and `0..rows`), the schema and the version bump. `loadEncounterMaps` warns with `pf2e-dungeon-crawl | #1928: <problem>`.
- [ ] **Step 4: Run to verify they pass.** PASS, existing catalogue tests included.
- [ ] **Step 5: Commit** `feat(#1928): encounter maps accept validated forbiddenZones`.

---

### Task 2: Zones to Region data

**Files:**
- Modify: `scripts/encounter-maps.mjs` (new `buildForbiddenRegionData`)
- Test: `tests/encounter-maps.test.mjs`

**Interfaces:**
- Consumes: Task 1's `MapEntry.forbiddenZones`.
- Produces: `buildForbiddenRegionData(map, { gridSize = 64, behaviorType = "pf2e-dungeon-crawl.terrain", moduleId = "pf2e-dungeon-crawl" } = {}) => RegionData[]`: for each zone, `{ name: "Forbidden: <note || map.label>", color: "#8f3a3a", visibility: 2, shapes: [shape], behaviors: [{ type: behaviorType, name: <same name>, system: { kind: "forbidden" } }], flags: { [moduleId]: { encounterForbiddenZone: { mapId: map.id, index } } } }` with the shape a rectangle `{ type: "rectangle", x, y, width, height, rotation: 0, hole: false }` or a polygon `{ type: "polygon", points: [x1, y1, ...], hole: false }`, pixels = cells times `gridSize`; `[]` for a map without zones.

- [ ] **Step 1: Write the failing tests.** A rectangle `{ x: 2, y: 3, w: 4, h: 2 }` at `gridSize` 64 gives `x: 128, y: 192, width: 256, height: 128`; a triangle `[[1, 1], [5, 1], [3, 4]]` gives the flat points `[64, 64, 320, 64, 192, 256]`; the name uses the note, else the map label; the behavior has `kind: "forbidden"` and the flag names the map and zone index; a map with none returns `[]`; a different `gridSize` scales. Add a live-shape check: a fake `Region` whose `testPoint` uses these shapes (point-in-rectangle on the pixel data) and the real `terrainAt` over a scene stub `{ regions: [region] }` reports `kinds` containing `forbidden` inside the rectangle and not outside it (the same stub shape as `tests/dungeon-combat-terrain-forbidden.test.mjs`).
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement** `buildForbiddenRegionData` (pure, no Foundry globals).
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#1928): forbidden zones to Region creation data`.

---

### Task 3: Creating the Regions with the scene

**Files:**
- Modify: `scripts/encounter-scene.mjs` (`createEncounterScene` wrapper, new `createForbiddenRegions(scene, map)`)
- Test: `tests/encounter-scene.test.mjs`

**Interfaces:**
- Consumes: Task 2's `buildForbiddenRegionData`.
- Produces: `createEncounterScene` keeps its signature and return value; internally the existing body becomes `createSceneDocument(args)` and `createEncounterScene` calls it, then `await createForbiddenRegions(scene, map)`; `createForbiddenRegions(scene, map, { behaviorRegistered } = {}) => Promise<number>` (count created; `0` when the map has no zones; never throws): it builds the data, skips and logs (`pf2e-dungeon-crawl | #1928: ...`) when the Terrain behavior is not registered in `CONFIG.RegionBehavior.dataModels`, and otherwise calls `scene.createEmbeddedDocuments("Region", data)` in one call; a throw is caught, logged with the map id, and the scene is still returned.

- [ ] **Step 1: Write the failing tests** in `encounter-scene.test.mjs` (its `Scene.create` stub is at line 34; give the created scene a `createEmbeddedDocuments` vi.fn): a map with two zones makes one `createEmbeddedDocuments("Region", [two])` call whose first entry has the Terrain behavior at `forbidden`; a map without zones makes none; the outdoor path (`outdoorTimeLighting: true` with an outdoor map) creates the zones once; the retry path (first `Scene.create` rejecting) creates them once on the retried scene; `createEmbeddedDocuments` rejecting is logged (`console.error` spied) and the scene is returned unchanged; an unregistered behavior type creates nothing and logs; a map object without `forbiddenZones` (an older caller) is treated as none.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/encounter-scene.test.mjs` FAIL.
- [ ] **Step 3: Implement** the wrapper and `createForbiddenRegions`; the original three return statements stay in `createSceneDocument` so their behavior is untouched.
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/encounter-scene.test.mjs tests/encounter-generator-terrain.test.mjs` PASS.
- [ ] **Step 5 (live-check gate, worker): verify the Region data against a real v14 world** with a read-only script run on a scratch scene the worker creates and deletes: `scene.createEmbeddedDocuments("Region", buildForbiddenRegionData(<a test map with one rectangle and one polygon>))` succeeds, `region.testPoint({ x, y, elevation: 0 })` is true inside and false outside, and a Region without `levels` covers the encounter scene's level. Record the output on the ticket; if v14 needs a `levels` field the creation data gets it. (Foundry REST writes need the owner's explicit confirmation before they run.)
- [ ] **Step 6: Commit** `feat(#1928): the encounter scene gets its map's forbidden Regions`.

---

### Task 4: The AI path, the shipped data and the version bump

**Files:**
- Create: `tests/encounter-map-forbidden-routing.test.mjs`
- Modify: `module.json` (`version`, `download`)
- Test: that file, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 to 3; the setup helpers of `tests/dungeon-combat-terrain-forbidden.test.mjs` (`installGlobals`, `makeCombatant`, `makeCombat`).

- [ ] **Step 1: Write the failing tests.** Build a test map with a rectangle zone across a corridor with a gap, run it through `parseCatalogue` and `buildForbiddenRegionData`, wrap each result in a fake Region (`testPoint` over its pixel rectangle, `behaviors` as the Terrain behavior) on `combat.scene.regions`, and assert `strideByPosture(combat, mover, "approach", target)` moves the AI through the gap and never into a cell inside the zone; with the gap closed it returns `"blocked-by-forbidden-zone"`. A final case loads the shipped `data/encounter-maps.json` and asserts every map parses with no problems and no zone (the shipped state).
- [ ] **Step 2: Run to verify they fail, implement nothing** (the code exists from Tasks 1 to 3): the first run fails only if a seam is wrong; fix the seam, not the assertion. `npx vitest run tests/encounter-map-forbidden-routing.test.mjs`.
- [ ] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 4: Run the neighbours.** `npx vitest run tests/encounter-maps.test.mjs tests/encounter-maps-data.test.mjs tests/encounter-scene.test.mjs tests/encounter-generator-terrain.test.mjs tests/encounter-map-forbidden-routing.test.mjs tests/dungeon-combat-terrain-forbidden.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#1928): forbidden-zone routing test and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1928, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files and one new test); confirm with `update-architecture-docs` that no import was added.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a test map with one authored zone (a temporary data edit the verifier reverts, or a scratch world copy), an encounter built on it, the zone's Region present on the encounter scene, and an AI combatant routing around it.
- **Owner review points:** (1) spawn strips along the two chosen edges are not checked against zones, so the first map that ships a zone near an edge needs a spawn-accept follow-up (a ticket for the reporter); (2) the grid is the fixed 30 by 16 cells because every bundled map is 2752x1536; a differently sized map would need its own bounds; (3) zones are never shipped here, so the first real zone needs a visual check against its art.
