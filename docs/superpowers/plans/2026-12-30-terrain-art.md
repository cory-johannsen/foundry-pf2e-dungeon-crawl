# Terrain art — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player can tell what a piece of terrain is at a glance: each terrain Region on the scene gets generated, tile-patterned art carried by Drawings, with a plain solid-colour Drawing when the art is missing or fails to load, and a legend naming the kinds on the scene.

**Architecture:** Regions stay the rules objects. A new pure leaf `scripts/terrain-art.mjs` maps a Region's data to an art key and builds Drawing data (one Drawing per Region shape); a thin Foundry layer `scripts/terrain-art-hooks.mjs` keeps Drawings in step with Regions through one set of `createRegion`/`updateRegion`/`deleteRegion`/`canvasReady` hooks on the active GM client (no edit to the three Region builders). `tools/generate-terrain-art.mjs` makes the tiles through OpenRouter; the owner picks them.

**Tech Stack:** Foundry VTT 14 Regions and Drawings, ESM, vitest, `sharp` (already a dependency), `tools/image-fallback.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-30-terrain-art-design.md` (issue #4373; refs #4373, stays open as the tracker).

## Global Constraints

- No terrain rule or Region behaviour changes. No art for `forbidden`. No hover tips, no animation.
- A Drawing is made only for a Region with `visibility === 2` (always) and not `hidden`, whose kind is on the art list. A hidden or GM-only Region gets no Drawing and never appears in the legend.
- A scene never builds without a picture and never throws for a missing file; the fallback is decided per kind, once per scene, and logged once with the kind and the path.
- Tiles: about ten small webp files in `assets/terrain/` (code module, not the art module) listed in `assets/terrain/manifest.json`. CI never generates art; the API key (`OPEN_ROUTER_API_KEY` or `OPENROUTER_API_KEY`, as `tools/generate-token-art.mjs` reads it) is never in the repo; paid calls need an explicit `--go` flag and a per-run cap; the prompts are shown to the owner before any paid call.
- World setting "Terrain art", default on. Off: no Drawings, flat Region colours as today.
- Foundry 14 only. Agents never bump `module.json`. Hook registration is in `Hooks.once("ready")` through `safeRegister`; no `game` read at module load.
- Deployment impact: none (module code and assets only; no container or host needs a rebuild or restart). Architecture impact: two leaves, one tool (Task 5).

## Evidence for the spec's open question (lava and forest)

`TERRAIN_KINDS` (`scripts/terrain.mjs:14`) lists `lava` and `forest`, but no generator draws them: `room-terrain.mjs` (`TERRAIN_TABLE`, "No lava in v1") never emits either, `STYLE` in `room-terrain-regions.mjs` has no entry for them, `buildTerrainZoneRegionData` emits only `difficult`, `greater-difficult` and `water`, and a grep of `scripts/` for a zone or Region with `kind: "lava"` or `"forest"` finds none (the `lava` in `hazard-room-state.mjs` is hazard-room state, not a Region). So both stay on the fallback (a solid Drawing) and are in `FALLBACK_ONLY`; Task 1 re-runs the grep.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| Region creation data | `{ name, color, visibility: 2, shapes: [...], behaviors: [{ type, system }], flags }`; shapes `{ type: "rectangle", x, y, width, height, hole }`, `{ type: "polygon", points: [x,y,...] }` or `{ type: "circle", x, y, radius }` | `room-terrain-regions.mjs:40`, `encounter-maps.mjs:155`, `prose-zones.mjs:91` | the data each builder returns, pixels |
| Region document | no texture field (`_id, name, color, shapes, elevation, levels, restriction, attachment, behaviors, visibility, highlightMode, displayMeasurements, hidden, locked, ownership, flags`) | read live, per spec | a `getFlag`-less plain object and a Document-like |
| terrain behaviour | `type "pf2e-dungeon-crawl.terrain"`, `system: { kind, submerged? }`; difficulty is `type "environmentFeature"`, `system.terrain.difficult` 1 or 2 | `encounter-maps.mjs:163-167` | both |
| Drawing data (UNVERIFIED live until the Task 6 gate) | `x`, `y`, `shape: { type: "r", width, height }` or `{ type: "p", points: [relative x,y,...] }`, `fillType` (`CONST.DRAWING_FILL_TYPES`: 1 solid, 2 pattern), `fillColor`, `fillAlpha`, `texture`, `strokeWidth`, `strokeColor`, `strokeAlpha`, `locked`, `hidden` | `hazard-channels-button.mjs` reads `shape.width/height/points` live; the rest is the spec | builder output compared field by field |
| pattern tile size | a pattern fill draws the texture at its natural pixel size; no scale field is assumed | UNVERIFIED | see Task 4 |

## Review Focus

1. A hidden Region (`hidden: true`) and a GM-only Region (`visibility: 1`) get no Drawing and are not in the legend (Task 1, 2, 3 tests).
2. A manifest with no entry for a kind, a missing file, and a tile whose `loadTexture` rejects each give the solid fallback, one log line per kind per scene, and the scene still builds (Task 1, 2 tests).
3. Deleting a Region (zone end, scene rebuild, a followed spell zone moving) removes its Drawings; running the sync twice creates nothing the second time (Task 2 tests).
4. A Region with many rectangles (a room's cells) gets one Drawing per shape; a `hole: true` shape is skipped, never filled (Task 1 test).
5. Setting off removes every terrain-art Drawing; turning it on rebuilds them; a non-active GM client creates nothing (Task 2 tests).

## File Structure

- Create `scripts/terrain-art.mjs` (leaf, pure) and `scripts/terrain-art-hooks.mjs` (Foundry layer); `assets/terrain/manifest.json`; `tools/generate-terrain-art.mjs`.
- Modify `scripts/module.mjs` (register hooks, setting, scene-control tool: a few lines), `scripts/room-terrain-regions.mjs` (`export` the `STYLE` table), `lang/en.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` (`GROUPS`).
- Tests: `tests/terrain-art.test.mjs`, `tests/terrain-art-hooks.test.mjs`, `tests/terrain-art-legend.test.mjs`, `tests/generate-terrain-art.test.mjs`, `tests/terrain-art-assets.test.mjs`.

---

### Task 1: The leaf: art keys, Drawing builder, art resolver

**Files:** Create `scripts/terrain-art.mjs`, `assets/terrain/manifest.json` (`{ "version": 1, "tiles": {} }`); Test `tests/terrain-art.test.mjs`.

**Interfaces:**
- Produces: `ART_KEYS` = `["rubble","water-shallow","water-deep","chasm","stone","climbable","low-ceiling","difficult","greater-difficult","uneven"]`; `FALLBACK_ONLY` = `["lava","forest"]`; `NO_ART` = `["forbidden"]`; `ART_EDGE_COLORS` (key → the kind's existing Region colour, the one the generator draws as the tile edge); `TILE_SIZES = [64, 100]` (the two grid sizes the module builds: encounter maps and generated dungeons); `FALLBACK_FILL_ALPHA = 0.4` (a plan call: Foundry's own Region fill is faint; the live gate compares; the owner may overrule).
  `terrainArtKey(regionData): string | null`: the terrain behaviour's `kind` (`water` → `water-deep` when `submerged` else `water-shallow`; `ceiling` → `low-ceiling`; `lava`/`forest` returned as they are), or `environmentFeature` `system.terrain.difficult` 1 → `difficult`, 2 → `greater-difficult`; `null` for `forbidden`, a Region with no terrain behaviour (obscuring clouds, trigger runes) and an unknown kind.
  `buildTerrainArtDrawingData(regionData, { regionId, art = null }): DrawingData[]`: `[]` when `terrainArtKey` is null, `visibility !== 2` or `hidden`; else one Drawing per non-hole shape (rectangle → `shape.type "r"`; polygon → `"p"` with points relative to the bounding box origin and the first point repeated at the end; circle → a 32-point polygon, so no ellipse semantics are assumed), `art = { path }` → `fillType 2`, `texture: path`, stroke in the Region's colour; `art = null` → `fillType 1`, `fillColor` the Region's colour, `fillAlpha FALLBACK_FILL_ALPHA`; always `locked: true`, `hidden: false`, flag `{ [MODULE_ID]: { terrainArt: { regionId, key, shapeIndex } } }`.
  `createArtResolver({ manifest, gridSize, loadTexture, log }): (key) => Promise<{ path } | null>`: memoised per key; a missing manifest entry, a missing size, or a rejected `loadTexture(path)` returns `null` and logs once `{ key, path }`; picks the exact `gridSize` entry else the nearest of `TILE_SIZES`.

- [ ] **Step 1: Re-run the lava/forest grep** from "Evidence" (`grep -rnE "kind: ?[\"'](lava|forest)" scripts`); if any Region emitter now draws either, move the kind into `ART_KEYS` and say so in the PR.
- [ ] **Step 2: Write the failing tests:** `terrainArtKey` for every kind `buildRoomTerrainRegionData` can emit (rubble, water shallow and deep, chasm, stone, climbable, ceiling), both `buildTerrainZoneRegionData` kinds, a prose-zone `uneven` Region, `forbidden`, an obscuring cloud (no behaviours) and a trigger rune (`null`); `buildTerrainArtDrawingData`: rectangle, polygon (relative points, closed), circle (32 points), a two-rectangle Region gives two Drawings with `shapeIndex` 0 and 1, a `hole: true` shape gives none, art vs fallback fields, `hidden: true` and `visibility: 1` give `[]`; `createArtResolver`: empty manifest → `null` with one log (a second call logs nothing), a present tile whose `loadTexture` resolves → `{ path }`, rejects → `null` with one log, exact then nearest size.
- [ ] **Step 3: Run** `npx vitest run tests/terrain-art.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** the leaf (imports nothing but the module id constant).
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4373): terrain art leaf`.

### Task 2: Keep Drawings in step with Regions

**Files:** Create `scripts/terrain-art-hooks.mjs`; Modify `scripts/module.mjs`, `lang/en.json`; Test `tests/terrain-art-hooks.test.mjs`.

**Interfaces:**
- Consumes: Task 1. Produces: `syncSceneTerrainArt(scene, deps): Promise<{ created, removed }>` (`deps`: `enabled()`, `resolverFor(scene)`, `createDrawings(scene, data[])`, `deleteDrawings(scene, ids[])`, `isActiveGm()`; idempotent: it builds the wanted set from the scene's Regions, creates what is missing, removes Drawings whose `regionId` no longer exists, and every Drawing when disabled; never throws, a failure is logged); `registerTerrainArt(deps)` registers the setting `terrainArt` (boolean, world, default true, `onChange` syncs every scene) and the hooks `canvasReady` (sync the viewed scene), `createRegion` and `updateRegion` (`shapes`, `color`, `hidden`, `visibility` or behaviours changed: resync that Region), `deleteRegion` (delete its Drawings), all gated on `isActiveGm()`.

- [ ] **Step 1: Write the failing tests** with stub scenes: a created visible rubble Region gets Drawings; a second sync creates none; deleting the Region removes them; a hidden Region and a `visibility: 1` Region get none; a missing tile gives fallback Drawings and one log; setting off removes all, on rebuilds; a non-active GM creates nothing; a `createDrawings` that throws is logged and the sync resolves; the resolver is built once per scene (memoised) and dropped on `deleteScene`.
- [ ] **Step 2: Run** `npx vitest run tests/terrain-art-hooks.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the layer. `loadTexture` is `foundry.canvas.loadTexture`; the manifest is fetched once from `modules/pf2e-dungeon-crawl/assets/terrain/manifest.json` (a failed fetch is an empty manifest). In `module.mjs` add the import and one line in the existing `ready` block: `safeRegister("terrainArt", () => registerTerrainArt())`.
- [ ] **Step 4: Run** the file plus the module-load test and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`, about 31 files) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4373): terrain Drawings follow Regions`.

### Task 3: The legend

**Files:** Modify `scripts/terrain-art.mjs`, `scripts/terrain-art-hooks.mjs`, `scripts/module.mjs`, `lang/en.json`; Test `tests/terrain-art-legend.test.mjs`.

**Interfaces:**
- Produces: `terrainLegendEntries(drawings, { manifest }): Array<{ key, swatch: { path } | { color } }>` (unique keys from the `terrainArt` flags of the scene's Drawings, in `ART_KEYS` order, so a hidden Region, which has none, is never listed); `LEGEND_TEXT`: one table key → lang suffix, with `PF2EDC.TerrainArt.Legend.<key>.Name` and `.Meaning` in `lang/en.json` (difficult: "Moving into it costs double."; the others from the rules text of the Terrain behaviour); `terrainLegendSceneTool(localize)` (same shape as `marchingOrderSceneTool`, visible to every user) whose click opens `foundry.applications.api.DialogV2.prompt` listing the entries.

- [ ] **Step 1: Write the failing tests:** only kinds present on the scene are listed; a scene with no terrain Drawings lists none (and says so); the swatch is the tile path, or the flat colour on fallback; every `ART_KEYS` and `FALLBACK_ONLY` key has both lang strings.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement.** In `module.mjs`'s existing `getSceneControlButtons` hook, add the tool next to `marchingOrderButton` in both branches (array and object), one line each.
- [ ] **Step 4: Run** the file plus the scan guards. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4373): terrain legend`.

### Task 4: Tile size and the shipped manifest shape

**Files:** Modify `scripts/terrain-art.mjs`; Create `tests/terrain-art-assets.test.mjs`.

- [ ] **Step 1: Write the failing tests:** every path in `assets/terrain/manifest.json` exists on disk and is a webp; each tile file is square and its pixel size equals the key's size in the manifest (`64` or `100`); the manifest shape is `{ version: 1, tiles: { <key>: { "64": "assets/terrain/<key>-64.webp", "100": "assets/terrain/<key>-100.webp" } } }`; every tile key is in `ART_KEYS`. (Passes on the empty manifest shipped in Task 1; it guards the later art PR.)
- [ ] **Step 2: Run** it. Expected: PASS on the empty manifest, FAIL on a bad entry (add a temporary bad entry to see it fail, then remove it).
- [ ] **Step 3: Record the plan call.** A pattern fill draws the texture at its natural size and the module builds two grid sizes (64, 100), so a tile is shipped at both pixel sizes and the resolver picks by `scene.grid.size`; if the live gate shows Foundry 14's pattern fill has a scale field, drop the second size in a follow-up and say so on the ticket.
- [ ] **Step 4: Commit** `test(#4373): terrain asset manifest guard`.

### Task 5: The generation tool

**Files:** Create `tools/generate-terrain-art.mjs`; Test `tests/generate-terrain-art.test.mjs`.

**Interfaces:**
- Produces: `STYLE_LINE` (one shared line matching the room art; copy the wording from the dungeon-room art prompt in `tools/`: `grep -rn "top-down" tools/*.mjs | head`); `terrainPrompt(key): string` (one reviewed prompt per `ART_KEYS` entry: seamless top-down tile of that terrain, no creatures, no text, then `STYLE_LINE`); `planRun({ kinds, perKind = 4, maxCalls = 40 }): { calls }` (throws when `kinds.length * perKind > maxCalls`); `generate({ kinds, perKind, go, fetchImage, outDir })`: without `go` prints each prompt, the call count and the estimated cost (`calls * 0.015` dollars, from the per-image costs in `tools/image-fallback.mjs`) and calls nothing; with `go` calls `fetchImage(model, prompt)` through `runFallbackChain(openrouterModels(), ...)`, writes `out/terrain-art/<key>/<n>.png` (`/out/` is already gitignored) and an `out/terrain-art/contact-sheet.html` listing every candidate; `pick(key, n)` (`--pick=<key>:<n>`) shrinks the chosen candidate with `sharp` to each size in `TILE_SIZES`, draws a 3-pixel inset edge in `ART_EDGE_COLORS[key]`, writes `assets/terrain/<key>-<px>.webp` and updates the manifest.
  The real `fetchImage` posts to `https://openrouter.ai/api/v1/images` exactly as `openrouterGenerateOne` in `tools/generate-token-art.mjs` does (`b64_json` response, key from `OPEN_ROUTER_API_KEY` or `OPENROUTER_API_KEY`; a missing key is a `fatal` error).

- [ ] **Step 1: Write the failing tests** (never the network: `fetchImage` is a stub): every `ART_KEYS` entry has a prompt containing "seamless", "top-down", "no creatures", "no text" and `STYLE_LINE`; `planRun` refuses over the cap; without `go` `fetchImage` is never called and the output lists every prompt and the cost; with `go` and a stub that fails on the first model the second model is tried and the file is written; `pick` writes both sizes and the manifest entry in the shape of Task 4; a missing key rejects fatally before any call.
- [ ] **Step 2: Run** `npx vitest run tests/generate-terrain-art.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the tool; `main()` runs only when the file is the entry point (as `tools/generate-token-art.mjs` does).
- [ ] **Step 4: Run** the file and `tests/image-fallback.test.mjs`. Expected: PASS.
- [ ] **Step 5: Docs.** Add `terrain-art.mjs` and `terrain-art-hooks.mjs` to the terrain group of `docs/architecture.md` and `GROUPS` in `tools/generate-architecture-graph.mjs`, and the tool to the tools prose. The Mermaid block is generated and never edited.
- [ ] **Step 6: Commit** `feat(#4373): terrain art generator`.

### Task 6: The sweep, then the art run (owner-gated)

**Files:** Test `tests/terrain-art.test.mjs`.

- [ ] **Step 1: Write the sweep test:** every kind the three builders can emit (`buildRoomTerrainRegionData` over every `STYLE` key and `ceiling`, `buildTerrainZoneRegionData` over its three zone kinds, `buildZoneRegionData` with each `terrain.kind` the repo uses: `grep -rn "terrain: { kind" scripts`) maps through `terrainArtKey` to an `ART_KEYS` entry, a `FALLBACK_ONLY` entry or a `NO_ART` entry; and `ART_EDGE_COLORS` equals each source colour table (`STYLE`, the `TERRAIN_ZONE_STYLE` colours) for its kinds.
- [ ] **Step 2: Run** it with the scan guards. Expected: PASS. Open the PR for Tasks 1-6 (the shipped manifest is empty, so every kind uses the fallback; nothing changes for the owner until tiles land).
- [ ] **Step 3: The art run (owner decision; do not skip, do not spend unprompted).** After the PR merges, ask the owner through the dispatcher: run `node tools/generate-terrain-art.mjs` (no `--go`) and show the owner the ten prompts and the cost line; on their go, run it with `--go --per-kind=4`; show the contact sheet; apply their picks with `--pick`; commit the tiles and manifest in a second PR (a code release).

## Gate

- Targeted tests, module-load test and scan guards pass; CI `test` green; PR auto-merged with "Refs #4373, stays open".
- Deployment impact: none. Architecture impact: Task 5 step 5.
- **Live (ops-verifier, "zz scratch scope", a second client as a player)**: on a scratch scene with generated terrain: with no tiles shipped every terrain Region shows a solid Drawing, the legend lists exactly the kinds present, a hidden or GM-only Region shows nothing to the player and is not in the legend, the setting off shows only the flat Region colours. After the art PR: each tile is one grid square (or two sizes ship), edges read in the kind's colour, deleting a Region removes its picture. Report the Drawing field names actually accepted if any differs from the table above.

## Self-review

- Spec coverage: carrier (Tasks 1-2), art with Drawing fallback (Tasks 1-2), kinds and tiles (Tasks 1, 4, 6), display rules (Tasks 1-3), OpenRouter generation (Task 5), shipping (Tasks 4, 6), legend (Task 3), switch (Task 2), the open lava/forest question (Evidence).
- Departures and calls: one Drawing per Region shape (a Drawing holds a single shape; rooms are many rectangles); Drawings are kept in step by Region hooks instead of edits to the three builders; circles become polygons (no ellipse semantics assumed); tiles at two pixel sizes because a pattern has no scale field assumed; `FALLBACK_FILL_ALPHA` 0.4 is a guess for the owner to confirm; the art run is a separate owner-gated PR.
- Types: `terrainArtKey` keys are the same strings in `ART_KEYS`, the manifest, `LEGEND_TEXT` and `ART_EDGE_COLORS`; `createArtResolver` returns `{ path } | null` and `buildTerrainArtDrawingData` takes exactly that as `art`.
