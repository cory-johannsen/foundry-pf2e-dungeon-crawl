# Encounter-Map Zones, Batch 3 (#2414)

Maps: swamp-stilt-village, forest-glade, flooded-temple-ruins, swamp-plank-crossing. Recipe: Tasks 3 to 9 of `2026-12-13-encounter-map-zones-and-walls.md`. No version bump (the merge-time job numbers the release).

- [x] Red test first: batch-3 describe block appended at the end of `tests/encounter-maps-data.test.mjs`, red with no zones (`red-2414-b3.txt`)
- [x] swamp-stilt-village: solid areas and exits listed, zones written, two overlay passes
- [x] forest-glade: solid areas and exits listed, zones written, two overlay passes
- [x] flooded-temple-ruins: solid areas listed, zones written, two overlay passes
- [x] swamp-plank-crossing: solid areas and exits listed, zones written, two overlay passes
- [x] Open-walkway, path and floor tests and solid-prop tests added; each mutation-checked
- [x] Overlays committed under `docs/encounter-map-zones/`
- [x] Targeted tests (every file mentioning encounter-maps, forbiddenZones, buildZoneWallData, zone-overlay) green
- [x] Commit (no push, no PR here)
