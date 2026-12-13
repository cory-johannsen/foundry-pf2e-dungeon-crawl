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
- [x] Owner ruling (corner/edge tree trunks are walls): red test first (`red-2414-b3-trunks.txt`), forest-glade 4 corner trunks, temple 2, plank-crossing 4, stilt-village none missing
- [x] Trunk-core overlays re-rendered, two passes per changed map; trunk tests mutation-checked

- [x] Owner ruling (wall the conifers; interior plank-crossing dead trees): red test first (`red-2414-b3-conifers.txt`), forest-glade +5 (4 conifers/edge trees + E conifer), swamp-plank-crossing +2 interior dead-tree cores
- [x] Overlays re-rendered (forest-glade, swamp-plank-crossing), two passes each; new zones mutation-checked (remove, move onto path/bridge)
