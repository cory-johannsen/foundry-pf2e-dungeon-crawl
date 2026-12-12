# Default forbidden zones for encounter battle maps (#1928)

Refs #1928, stays open as the tracker. Split from #1843 (`docs/superpowers/specs/2026-12-10-forbidden-zones-design.md`, merged), which added the `forbidden` Terrain kind a GM draws as a Foundry Region and shipped no default zones.

## Finding

`data/encounter-maps.json` lists 28 art-only battle maps (id, label, file, environments, axis) with no wall or Region data. `scripts/encounter-scene.mjs` creates one scene per encounter with the image as its background and no walls, so nothing needs migrating, but no generated scene carries a forbidden Region: the AI can path into solid art on any map that has some. No map is yet known to need one.

## Approaches

1. **Build the mechanism now, ship no zones (chosen).** Adding a map's zones later is a data edit and a test.
2. Defer until a real map needs it. Avoids a feature with no consumer, but the next map to need it waits for a spec. Rejected.
3. Derive zones from the image. Rejected: it cannot be done reliably.

## Design

1. **Data.** Each map entry gets an optional `forbiddenZones` list. A zone is a rectangle (`x`, `y`, `w`, `h`) or a polygon (`points`) in grid cells measured from the map's top-left corner, plus an optional `note` saying what the solid area is. The file's `version` rises and the schema in `data/schema/` is extended.
2. **Scene creation.** After the encounter scene is created, a map with zones gets one Region per zone, named "Forbidden: <note or map label>", each carrying the Terrain behavior at kind `forbidden`, so the existing movement code treats it as unenterable with no new movement logic. The Region carries the module's own flag so a later pass can find and replace it. A failed Region creation is logged and the scene is kept and used as before.
3. **Validation.** The loader rejects a zone outside the map's grid, with a non-positive size or with fewer than three polygon points. A bad zone drops only itself; the reported problem names the map and the zone.
4. **Migration.** None. Encounter scenes are created fresh for each encounter; the dungeon-crawl scenes keep GM-drawn Regions as #1843 designed.
5. **Authoring.** No zone ships in this ticket. When a map's art has solid areas, adding its zones is a data edit and a test, with no code change.
6. **Left out.** Nothing is dropped by this spec.

## Testing

A good rectangle and polygon pass and each bad zone is rejected alone. A map with zones produces the right Regions, each with the Terrain behavior at kind `forbidden`; a map with none produces none. A failing Region creation keeps the scene. An AI path routes around a generated zone, using #1843's existing test setup. Every shipped map still loads and validates. After merge the ticket goes to `verification`: a test map with one authored zone, an encounter built on it, and an AI combatant routing around the zone.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
