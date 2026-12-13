# Encounter map zones, batch 4 of 7 (#2414)

Recipe: Tasks 3 to 9 of `2026-12-13-encounter-map-zones-and-walls.md`. Maps: haunted-bog, farmyard, coastal-cliff-road, crossroads-wagon. Refs #2414, stays open. No version bump (the merge-time job numbers it).

- [x] Step 1: read each map's art (full size and four zoomed quadrants with a cell grid); list solid areas, trees and exits with coordinates
- [x] Step 2: write the batch-4 tests first (loader block, open-road and exit probes, walled-prop probes, trunk-core tests); run red and save the output; discard any data written before the red run
- [x] Step 3: haunted-bog zones; loader test; overlay pass 1 and pass 2
- [x] Step 4: farmyard zones; loader test; overlay pass 1 and pass 2
- [x] Step 5: coastal-cliff-road zones; loader test; overlay pass 1 and pass 2
- [x] Step 6: crossroads-wagon zones; loader test; overlay pass 1 and pass 2
- [x] Step 7: mutation-check each exit, open-road and trunk test (add a wall zone across the open thing, remove a trunk zone; the test fails; restore from a saved copy)
- [x] Step 8: run every test file mentioning encounter-maps, forbiddenZones, encounter-map, buildZoneWallData or zone-overlay, plus module-manifests, pf2e-data-dir-tools and scripts-parse, through the flock
- [x] Step 9: commit (no push, no PR)
