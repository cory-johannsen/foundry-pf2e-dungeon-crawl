# Difficult-terrain and water zones on the encounter maps (#2740)

Refs #2740, #2414, #2220, #1928, #1574. Builds on `scripts/encounter-maps.mjs` (`buildForbiddenRegionData`, `buildZoneWallData`), `docs/superpowers/specs/2026-12-13-encounter-map-zones-and-walls-design.md` (#2414), the Terrain behaviour (`scripts/terrain-region-behavior.mjs`, `scripts/terrain.mjs` `terrainAt`) and the submerged Regions (`scripts/submerged-regions.mjs`, #1201).

## Problem

`data/encounter-maps.json` holds 28 maps; only `forbiddenZones` (16 maps) and `axis` are authored. Scree slopes and water (the tarn, streams, pools) have no way to be difficult terrain or water. Facts (pf2e 8.7.2 and the module): difficulty comes from the system's `environmentFeature` behaviour (`terrain.difficult` 1 or 2) and Foundry's `modifyMovementCost`, which `terrainAt` reads (0 none, 1 difficult, 2 greater difficult); the module's Terrain behaviour has kind `water` with a `submerged` flag (surface water leaves it off); #2220 treats every water Region as at least 20 ft deep for falls; the system's Swim action is an Athletics check to move up to 10 feet through water, calm water usually an automatic critical success, and a creature ending its turn in water without a successful Swim sinks 10 feet or is moved by the current.

## Design

1. **A `terrainZones` field per map.** An array with the same geometry as `forbiddenZones` (a rectangle `x, y, w, h` or a polygon `points`, in grid squares) plus `kind` (`difficult`, `greater-difficult` or `water`), a `note`, and for water a `depth` of `shallow` or `deep`. `forbiddenZones` is unchanged.
2. **Loader and schema.** `data/schema/` gains the field. The loader validates it as it validates `forbiddenZones`: a bad zone is dropped with a problem line, an unknown `kind` is rejected, `depth` is accepted only on water.
3. **Regions.** One Region per zone, built where the forbidden Regions are built when a battle scene is created, flagged `encounterTerrainZone { mapId, index }`, with no walls (none of these stop sight or movement). `difficult` and `greater-difficult` use the system's own `environmentFeature` behaviour with `terrain.difficult` 1 or 2, so every rule that reads difficulty applies without new movement code. `water` uses the module's Terrain behaviour at kind `water`: `deep` sets `submerged: true` (a creature ending its move there holds its breath), `shallow` leaves it off.
4. **No invented rules.** The module adds no movement cost for water and no swim rules; the existing water behaviour and the system's Swim action handle that, as for GM-drawn water Regions today. `shallow` and `deep` map only to the `submerged` flag. Shallow water that is also hard to cross is authored as an overlapping `difficult` zone.
5. **The 28 maps.** A second authoring pass in the style of #2414: the worker reads each map's art and writes `terrainZones`, with one overlay image per map (zones coloured by kind) for the owner to approve or send back per map, four maps per PR. The first is alpine-meadow-tarn (approved in #2414's first batch): the tarn becomes a `water` zone and the scree slopes `difficult`. A map whose zones fail review stays out of its PR.
6. **Replacing water forbidden zones.** Some maps mark water as a forbidden zone with `walls: false` (the Tarn in alpine-meadow-tarn), which keeps the AI out entirely. When a map is annotated, such a zone is replaced by the matching `water` zone in the same PR and the same review.
7. **Left out.** Per-zone swim DCs and currents (GM-run, as today) and a depth for falls: #2220's 20 ft minimum applies to every water Region, shallow ones included. The reporter can ticket a `shallow` exception if wanted.

## Owner-review points

The shallow and deep split is the existing `submerged` flag and nothing more. A shallow tarn is still treated as 20 ft deep for falls (#2220) until a follow-up changes that. Replacing a map's water forbidden zone with a water zone changes how the AI behaves around it, and is shown in each overlay.

## Testing

A valid zone of each kind loads; a bad kind, a bad polygon and a depth on a non-water zone are dropped with a problem line while the map keeps loading. Each zone yields one Region with the right behaviour and flag; difficult gives `terrain.difficult` 1 or 2; deep water has `submerged` true and shallow false; no walls are made. `terrainAt` on a point inside each Region returns the right difficulty or kind. Every shipped map passes the loader. Fixtures carry the live shape of a Region's behaviours (`environmentFeature` with `terrain.difficult`, the module's `terrain` behaviour) as well as the on-disk shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
