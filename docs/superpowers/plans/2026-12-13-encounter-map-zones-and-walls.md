# Encounter-Map Zones And Walls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Amend #1928's forbidden-zone mechanism so each zone also creates real Foundry walls along its outline (opt out with `walls: false`), then author zones with notes for all 28 encounter battle maps in seven reviewed PRs of four maps each.

**Architecture:** Task 1 extends `scripts/encounter-maps.mjs` (validation of `walls`, a pure `buildZoneWallData`) and `scripts/encounter-scene.mjs` (walls created beside the Regions, flagged with the zone id) and the schema. Task 2 adds `tools/zone-overlay.mjs`, which draws a map's zones on its art for the owner's review. Tasks 3 to 9 are data edits, four maps each, each with the loader's validation test.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest, `sharp` (already a devDependency) for overlays.

**Spec:** `docs/superpowers/specs/2026-12-13-encounter-map-zones-and-walls-design.md`; amends `docs/superpowers/specs/2026-12-12-encounter-map-forbidden-zones-design.md` (#1928) and builds on #1843.

## Global Constraints

- **Depends on #1928's code merging first** (its plan `docs/superpowers/plans/2026-12-12-encounter-map-forbidden-zones.md` is `planned`; its `parseCatalogueWithProblems`, `buildForbiddenRegionData`, `createForbiddenRegions` and `ENCOUNTER_GRID_CELLS` do not exist on `main` yet). The worker starts Task 1 only after #1928 is merged; the dispatcher serializes the two tickets. Task 1's steps name those #1928 functions.
- Zone shapes are #1928's: rectangle `{ x, y, w, h }` or polygon `{ points: [[x, y], ...] }` in grid cells from the top-left of a 30 by 16 cell scene (64 px squares, 1920 by 1024), plus `note`. New optional field `walls` (boolean, default true).
- Walls: for each zone with `walls !== false`, one wall segment per edge (a rectangle gives four, a polygon one per point pair, closed). Each wall doc is `{ c: [x1, y1, x2, y2] (pixels), move: CONST.WALL_MOVEMENT_TYPES.NORMAL, sight: CONST.WALL_SENSE_TYPES.NORMAL, door: CONST.WALL_DOOR_TYPES.NONE, ds: CONST.WALL_DOOR_STATES.CLOSED, flags: { "pf2e-dungeon-crawl": { encounterZoneWall: { mapId, index } } } }` (the `wallDoc` shape in `scripts/dungeon-scene.mjs`). A bad `walls` value (not a boolean) drops only its zone with a problem naming the map and zone. A failed wall creation is logged and never stops the scene or the Regions.
- Zones are authored by the worker reading each map's art (never derived by code): solid areas (walls, cliffs, water, impassable props) with a `note` naming the area, `walls: false` for water, pits and the like (movement stops, sight does not). Leave doors, secret doors, windows, lighting and fog out.
- Batching and review: four maps per PR, seven PRs, in the catalogue's order below. Each PR carries one overlay image per map; the owner approves or sends back each map before the PR merges; a map whose zones fail review stays out of the PR (its ids go back in a later batch). Each data PR is a `data/encounter-maps.json` edit (version bump `2` stays) plus the loader's validation test.
- Runtime change (`scripts/`, `data/`, `tools/`): world reload, no restart; versions come from #2386's assign-version job (no hand bump). This plan PR is docs-only. Every PR says "Refs #2414, stays open"; the ticket goes to `verification` after the last PR.

## Live shape of the fields read and written

The scene-side shapes follow `scripts/dungeon-scene.mjs` (`wallDoc`, `scene.createEmbeddedDocuments("Wall", ...)`) and #1928's plan (Regions); Task 1 Step 1 is the worker's read-only live confirmation.

| Field | On-disk shape | Live shape |
|---|---|---|
| zone | `{ x, y, w, h, note?, walls? }` or `{ points: [[x, y], ...], note?, walls? }`, cells | Region shapes in pixels per #1928; wall `c` is four pixel numbers |
| wall document | n/a | `{ c: [Number x4], move, sight, door, ds, flags }`; `CONST.WALL_*` enums are numbers; `scene.walls` an embedded collection (`.contents`), not an Array |
| scene size | 30 by 16 cells | `scene.grid.size` 64, `scene.width` 1920, `scene.height` 1024 |
| overlay input | `assets/encounter-maps/<id>.webp`, 2752 by 1536 | read with `sharp`, scaled by `1920 / 2752` to the scene (the scene's 1920 by 1024 crop, so the overlay must use the same scale and crop the generator uses; Task 2 Step 1 reads `encounter-scene.mjs` for it) |

Type branches: `walls` true, absent, false, and a non-boolean; rectangle vs polygon; wall creation failing vs not. Each is in the tests.

## Review Focus

- A rectangle makes four walls and a triangle three, each flagged with its zone (Task 1).
- `walls: false` makes no walls and the Region is still made (Task 1).
- A non-boolean `walls` drops only its zone (Task 1).
- A failing wall creation keeps the scene and the Regions (Task 1).
- Every shipped zone passes the loader and sits inside the grid (Tasks 3 to 9).
- The overlay uses the same scale and crop as the scene, so what the owner reviews is what the game gets (Task 2).

## Planner findings

- **#1928 is not merged**, so Task 1 waits on it; the plan names its functions rather than guessing them.
- **Overlay images in the repo:** 28 PNGs add repo weight. The plan writes them as JPEG (quality 80, about 1000 px wide, roughly 150 to 300 KB each) to `docs/encounter-map-zones/<id>.jpg`, which a docs path keeps out of version decisions for that file only (the PR still has data edits). The owner may prefer them not committed; then the PR comment links local files (an owner-review point).
- **The catalogue lists 28 maps** (below); batches follow its order so reviewers can predict them.
- **Spawn strips** (#1928's open finding) stay unhandled; a zone near a spawn edge should be reported to the reporter.

Batches (catalogue order): 1 alpine-meadow-tarn, summit-plateau, desert-basin, crystal-cavern-stream; 2 druid-stone-clearing, wine-cellar, reef-shipwreck, autumn-ruined-cabin; 3 swamp-stilt-village, forest-glade, flooded-temple-ruins, swamp-plank-crossing; 4 haunted-bog, farmyard, coastal-cliff-road, crossroads-wagon; 5 river-ford, ruined-tower-hill, snowfield, forest-stream-log; 6 elemental-plateau, shattered-ritual-ground, alley-crossroads, harbor-dockside; 7 city-gate-bridge, tavern-common-room, merchant-shop, temple-nave.

---

### Task 1: The wall amendment (after #1928 merges)

**Files:**
- Modify: `scripts/encounter-maps.mjs` (the zone validator from #1928 accepts `walls`; new `buildZoneWallData(map, { gridSize = 64, moduleId } = {}) => WallData[]`), `scripts/encounter-scene.mjs` (`createForbiddenRegions` also creates the walls; its failure is isolated), `data/schema/encounter-maps.schema.json` (`walls` boolean on both zone shapes)
- Test: `tests/encounter-maps.test.mjs`, `tests/encounter-scene.test.mjs`, `tests/encounter-maps-data.test.mjs`

**Interfaces:**
- Consumes: #1928's `parseCatalogueWithProblems`, `buildForbiddenRegionData`, `createForbiddenRegions`, `ENCOUNTER_GRID_CELLS`.
- Produces: `buildZoneWallData` as above; zones keep `walls` (default true) after parsing.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print the `c`, `move`, `sight`, `door` and `ds` of one existing dungeon wall (`canvas.scene.walls.contents[0]`) and confirm `CONST.WALL_MOVEMENT_TYPES.NORMAL` and `CONST.WALL_SENSE_TYPES.NORMAL` are numbers; record on the ticket.
- [x] **Step 2: Write the failing tests:** a rectangle `{ x: 2, y: 3, w: 4, h: 2 }` at 64 px gives four walls whose `c` arrays trace its outline (`[128,192,384,192]`, `[384,192,384,320]`, `[384,320,128,320]`, `[128,320,128,192]`); a triangle gives three; every wall carries `flags["pf2e-dungeon-crawl"].encounterZoneWall = { mapId, index }`; `walls: false` gives none; `walls: "no"` drops only that zone with a problem naming the map and the zone; the scene creation makes one `Wall` batch and one `Region` batch for a mixed map; a throwing wall creation is logged and the scene and the Regions are still returned; the schema accepts `walls` booleans and rejects strings. Fixtures use the live wall shape (numeric enums, flags) as well as the on-disk zone shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/encounter-maps.test.mjs tests/encounter-scene.test.mjs tests/encounter-maps-data.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2414): forbidden zones also make walls`.

---

### Task 2: The overlay tool

**Files:**
- Create: `tools/zone-overlay.mjs`
- Test: `tests/zone-overlay.test.mjs` (new)

**Interfaces:**
- Produces: `zoneOverlaySvg(map, { width, height, gridSize }) => string` (pure: translucent red polygons and rectangles, dashed outline where `walls` is true, the note as a label, a faint grid); CLI `node tools/zone-overlay.mjs <mapId>... [--out docs/encounter-map-zones]` composes the SVG over `assets/encounter-maps/<id>.webp` with `sharp` and writes `<id>.jpg` (quality 80, 1000 px wide).

- [ ] **Step 1: Read `encounter-scene.mjs` for how the 2752 by 1536 art maps to the 1920 by 1024 scene (scale and crop) and encode the same in the tool;** record the numbers in the tool's header comment.
- [ ] **Step 2: Write the failing tests:** `zoneOverlaySvg` for a rectangle and a triangle contains the expected shapes at scaled coordinates, the note text (escaped), a dashed outline only when walls are on, and a grid line count of 29 vertical and 15 horizontal; an unknown map id exits non-zero; with a tiny generated test image (made by `sharp` in the test) the CLI writes a JPEG of the expected width.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2414): zone overlay tool`.

---

### Tasks 3 to 9: One batch each (four maps per PR)

Each task has the same shape; batch N is Task N+2 and uses the map list under Batches above.

**Files (per batch):**
- Modify: `data/encounter-maps.json` (the batch's four maps' `forbiddenZones`)
- Create: `docs/encounter-map-zones/<id>.jpg` for each map
- Test: `tests/encounter-maps-data.test.mjs` (the existing loader test; it already asserts every shipped zone passes `parseCatalogueWithProblems` with no problems and lies in the 30 by 16 grid)

- [ ] **Step 1: Read each map's art** (`assets/encounter-maps/<id>.webp`, viewed at full size) and write its `forbiddenZones` into `data/encounter-maps.json`: one zone per solid area, polygons for diagonals and curves (straight-edge approximation), `note` naming the area, `walls: false` where sight should pass (water, pits, low props), coordinates in cells within `0..30` and `0..16`.
- [ ] **Step 2: Run the loader test** (`npx vitest run tests/encounter-maps-data.test.mjs`); every zone passes with no problems.
- [ ] **Step 3: Generate the overlays** (`node tools/zone-overlay.mjs <four ids>`) and read each one back to check the zones sit on what the art shows as solid and nothing open is covered; fix and regenerate until the worker would defend each.
- [ ] **Step 4: Open the PR** with the four overlays, a list of each map's zones and notes, and "Refs #2414, stays open" (`--auto` with an explicit `--subject/--body`); **do not merge before the owner approves each map's overlay** (the PR carries a comment asking for approval per map). A map the owner sends back stays out of the PR and joins a later batch. Update the ticket's progress line (N of 28 maps merged) in the same turn.
- [ ] **Step 5 (last batch only): live check.** On a scratch world, generate an encounter on three authored maps (one with a `walls: false` zone): confirm the Regions and walls appear, tokens and the AI path around the Regions, walls block sight, and the `walls: false` area does not; record on the ticket and move it to `verification`.

---

## Gate

- **Architecture impact:** none (edits to existing files, one new tool and data); confirm with `update-architecture-docs` that no `scripts/` import changed.
- **Deployment impact:** `scripts/` and `data/`: world reload after each update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the last batch's live check above.
- **Owner-review points:** (1) walls from zone outlines are straight edges, so curved cliffs are approximated; (2) overly generous zones are caught in the overlay review, one approval per map; (3) the overlay JPEGs are committed under `docs/encounter-map-zones/` (about 28 images); say if they should not be; (4) spawn strips near a zone are not handled (#1928's open point).
