# Terrain art so players can tell what the terrain is

**Issue:** #4373 (owner request). Refs #4373, stays open as the tracker.
**Builds on:** `scripts/room-terrain-regions.mjs` (#1043, #3955), `scripts/encounter-maps.mjs` `buildTerrainZoneRegionData` (#2740), `scripts/prose-zones.mjs` (#3718), `tools/image-fallback.mjs` (#429, the OpenRouter model chain).
**Status:** Design approved by the owner on 2026-12-30 with two changes: the art is generated through OpenRouter, and a Drawing is the fallback when the art does not exist or fails to load.

## Problem

Terrain is drawn as Foundry Regions with one flat colour per kind, so a player sees a tinted shape and cannot tell rubble from water from a low ceiling. Every generated Region is created with `visibility: 2` (always shown). Foundry 14 Regions have no texture field (read live: `_id, name, color, shapes, elevation, levels, restriction, attachment, behaviors, visibility, highlightMode, displayMeasurements, hidden, locked, ownership, flags`). A Drawing does (`fillType` pattern, `texture`, polygon shapes).

## Goals / non-goals

- Goals: each terrain type a player can meet reads at a glance at grid scale; the art is generated, reviewed, and shipped; a Drawing carries it; a plain Drawing stands in when the art is missing or does not load; a legend names the kinds on the scene; a hidden or GM-only zone is never revealed.
- Non-goals: changing any terrain rule or Region behaviour; art for `forbidden` (it steers the AI, it is not terrain the party sees); hover tips (Region hover shows the name to the GM only); full-width or animated art.

## Design

1. **Carrier.** New leaf `scripts/terrain-art.mjs`. For each terrain Region it makes one Drawing, under tokens and over the floor, with the Region's shapes (rectangle or polygon) and a flag `{terrainArt: {regionId}}`. The Region stays the rules object; the Drawing is the picture. A Drawing is deleted when its Region is deleted (zone end, scene rebuild) and rebuilt with the scene. Pure builder `buildTerrainArtDrawingData(region, {art})` plus a thin Foundry layer.
2. **Art, with the Drawing fallback.** Per kind the builder asks the art table for a tile. Present and loadable: a pattern-filled Drawing (`fillType` pattern, `texture` the tile, tiled at one grid square). Absent from `assets/terrain/manifest.json`, or the load check (`foundry.canvas.loadTexture`) rejects: a solid-fill Drawing in the kind's existing flat colour at the Region's usual alpha. The fallback is decided per kind, once per scene build, and logged once with the kind and the path. A scene never builds without a picture and never throws for a missing file.
3. **Kinds and tiles.** `rubble`, `water-shallow`, `water-deep`, `chasm`, `stone`, `climbable`, `low-ceiling` (generated rooms), `difficult`, `greater-difficult` (the #2740 maps), `uneven` (Grease and similar zone Regions). `lava` and `forest` are in `TERRAIN_KINDS` and get a tile only if the plan finds a generator that draws them; otherwise they stay on the fallback. `forbidden` is on the no-art list. Each tile carries a coloured edge in the kind's existing Region colour, so the old flat colour still identifies the type.
4. **Display rules.** A Drawing is made only for a Region that is visible to players (`visibility` always, not `hidden`) and whose kind is on the art list. A hidden or GM-only Region (trap-like) gets no Drawing, and the legend never lists it. A test pins this.
5. **Generation (OpenRouter).** New script `tools/generate-terrain-art.mjs`, reusing `openrouterModels` and `runFallbackChain` from `tools/image-fallback.mjs` (key from `OPENROUTER_API_KEY` in `.env`; never in the repo). One reviewed prompt per kind, seamless top-down, no creatures or text, a shared style line matching the room art. Four candidates per kind into a staging folder with a contact sheet; the owner picks; the picked tile is shrunk to 256 px webp into `assets/terrain/` and listed in `manifest.json`. The prompts are shown to the owner before any paid call. Paid calls are bounded by a per-run candidate cap and an explicit `--go` flag. CI never generates.
6. **Shipping.** `assets/terrain/` in the code module (about ten small tiles), not the art module. A tile change is a code release, as for `assets/dungeon-rooms/`.
7. **Legend.** One "Terrain legend" control in the module's scene controls opens a small panel listing only the kinds present on the current scene, each with its swatch (the tile, or the flat colour on fallback) and a one-line meaning from the rules text (for example difficult terrain: moving into it costs double). Static text kept in one table beside the art table.
8. **Switch.** World setting "Terrain art" (default on). Off: no Drawings are made and the flat Region colours show as today.

## Approaches considered

- **Drawings (chosen).** Follow polygon zones directly, tile a pattern, no per-cell bookkeeping.
- **Per-cell Tiles.** Matches the room art but needs a cell decomposition of polygon zones and hundreds of documents per lake. Rejected.
- **Region colour only, recoloured.** No art, and it fails the request.

## Calls of mine (owner may overrule)

- The fallback is a solid-colour Drawing in the existing flat colour, not nothing and not the Region's own tint alone.
- Drawings, not Tiles; no art for `forbidden`; no hover tips.
- `lava` and `forest` get tiles only if a generator draws them.
- Tiles live in the code module, not the art module.
- The legend is a scene-controls button, not a permanent HUD.

## Tests

Pure builder per kind; fallback chosen when the manifest lacks the kind and when the load check rejects (both, with a log once); a hidden Region yields no Drawing; a sweep test that every kind `buildRoomTerrainRegionData`, `buildTerrainZoneRegionData` and `buildZoneRegionData` emit has a tile, a fallback, or is on the no-art list; legend lists only kinds on the scene. The generation script is tested for prompt building and the model chain only, never against the network.

## Architecture impact

New leaf `scripts/terrain-art.mjs` and `tools/generate-terrain-art.mjs`; the `GROUPS` list in `docs/architecture.md` gets the leaf in the terrain group.

## Deployment impact

none (module code and assets only; no container or host needs a rebuild or restart).
