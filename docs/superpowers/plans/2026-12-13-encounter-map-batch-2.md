# Encounter-map zones, batch 2 (#2414)

Recipe: `docs/superpowers/plans/2026-12-13-encounter-map-zones-and-walls.md` (Tasks 3 to 9). Maps: druid-stone-clearing, wine-cellar, reef-shipwreck, autumn-ruined-cabin. No version bump (the merge-time job numbers the release). Refs #2414, stays open.

- [x] **Step 1: Read each map's art** at full size and in crops; list solid areas and exits with cell coordinates before drawing.
- [x] **Step 2: Failing tests first** in `tests/encounter-maps-data.test.mjs` (own describe blocks: batch-2 zones, wine-cellar outline and stair exit, cabin ring and open path); red run saved before any data.
- [x] **Step 3: Write the zones** into `data/encounter-maps.json` (druid, wine cellar, reef, cabin).
- [x] **Step 4: Loader test passes** (`npx vitest run tests/encounter-maps-data.test.mjs`).
- [x] **Step 5: Overlay pass 1** (`node tools/zone-overlay.mjs <ids>`), read back, corrected.
- [x] **Step 6: Overlay pass 2** after corrections; overlays committed under `docs/encounter-map-zones/`.
- [x] **Step 7: Mutation-check the exit tests** (a wall zone across the stair opening, and across the floor grate, each fails them; data restored).
- [x] **Step 8: Targeted tests, commit** (no push, no PR from this session).
