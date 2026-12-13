# Crystal Cavern Stream, batch 1b (#2414)

Redo of crystal-cavern-stream after the owner's review. Refs #2414, stays open.

- [x] **Step 1:** Read the art; list every exit with cell coordinates.
- [x] **Step 2:** Tests first (red): `ships zones`, `walls the void`, plus the exit test, in `tests/encounter-maps-data.test.mjs`.
- [x] **Step 3:** Author the zones in `data/encounter-maps.json`: keep the owner-approved zones, drop the chasm, add the outline ring as separate polygons with a gap at every exit.
- [x] **Step 4:** Overlay pass 1 (`node tools/zone-overlay.mjs crystal-cavern-stream`), view, correct.
- [x] **Step 5:** Overlay pass 2, view, correct.
- [x] **Step 6:** Targeted tests green; commit.
