# Forbidden zones and walls for the 28 encounter maps (#2414)

Refs #2414, stays open as the tracker. Refs #1928 (the mechanism, `docs/superpowers/specs/2026-12-12-encounter-map-forbidden-zones-design.md`) and #1843 (`docs/superpowers/specs/2026-12-10-forbidden-zones-design.md`).

**Owner decisions (2026-12-12):** the zones are both forbidden Regions (movement blocked, #1928's design) and real Foundry walls (sight and movement). Authoring and review as designed below.

**Depends on:** #1928's mechanism (the `forbiddenZones` data field and Region creation) landing first; this spec amends it with walls.

## Problem

`data/encounter-maps.json` lists 28 art-only battle maps (id, label, file, environments) with no wall or Region data, so nothing keeps the AI out of a map's solid areas and nothing blocks sight. #1928 designs Regions only and ships no zones. Zones cannot be derived from the art by code (rejected in #1928's spec).

## Approaches

1. **The worker reads each map's art and writes zones, the owner reviews an overlay per map, four maps per PR, and walls are generated from the same zones (chosen).**
2. The owner draws every zone in Foundry and exports it. Most accurate, but 28 maps of manual work. Rejected.
3. One PR for all 28 maps. Too large to review in one pass. Rejected.

## Design

1. **Two parts.** An amendment to #1928's mechanism that adds real Foundry walls, and the data work that authors zones for the 28 maps.
2. **The wall amendment to #1928.** Each zone in a map's `forbiddenZones` list gets an optional `walls` flag (default true). When true, scene creation also creates real Foundry walls along the zone's outline, one wall segment per edge of the rectangle or polygon, blocking movement and sight. A zone with `walls: false` (water, a pit or other terrain that stops movement but not sight) gets its Region only. Each wall carries the module's own flag with the zone's id so a later cleanup or edit can find and remove it. A failed wall creation is logged and never stops the scene or the Regions.
3. **Schema and validation.** The schema in `data/schema/` gains the `walls` field. The loader's validation, which drops only the bad zone, also covers a bad `walls` value.
4. **Authoring the 28 maps.** The worker reads each map's art and writes zones for its solid areas (walls, cliffs, water, props the art shows as impassable) into the map's `forbiddenZones` list, with a note naming each area and `walls: false` where it should not block sight. Zones are not derived from the image by code.
5. **Review.** Each PR carries one overlay image per map, the art with the zones drawn on it, for the owner to approve or send back per map before the PR merges.
6. **Batching.** Four maps per PR, seven PRs. Each PR is a data edit plus the loader's validation test. A map whose zones fail review stays out of the PR.
7. **Left out.** Doors, secret doors and windows, lighting and fog changes, and zones for the dungeon-crawl scenes (they keep GM-drawn Regions as #1843 designed); filed by the reporter if the owner wants them.
8. **Verification.** After the data lands, a live check: generate an encounter on a few maps, confirm the Regions and walls appear, tokens and the AI path around them, and walls block sight.

## Owner-review points

Walls from zone outlines are straight edges, so a curved cliff is approximated by polygon points. A zone drawn too generously blocks squares the art shows as open, which is why the owner reviews each overlay.

## Testing

A zone with `walls` true (or absent) produces one wall per edge, each flagged with the zone id; `walls: false` produces none; a failing wall creation keeps the scene and the Regions. A bad `walls` value drops only its zone. Every shipped zone passes the loader. Fixtures carry the live shape of the scene's walls and Regions as well as the on-disk shape.

## Architecture impact

None expected: edits to existing files and data.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
