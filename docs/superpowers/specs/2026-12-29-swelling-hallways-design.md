# Swelling hallways: widths of 1 to 3 cells with one-cell ends (#4351)

Refs #4351, #555, #823, #859, #4345. Stays open as the tracker.

## Request (owner)

"Dungeon hallways should have varying width between 1 and 3 cells." Owner decision (2026-12-29): a **swelling hallway
with one-cell ends**. A full-width hallway with wide doors is a separate ticket in the 1.1 release milestone (not here).

## What the code does today

- Every door is one cell (`DOOR_WIDTH = 1`). The gap between room cells is one cell (`CORRIDOR_LEN = 1`); a hallway
  crosses free space only through transit cells (empty grid cells, 12 squares across) and the margin beside a small room
  (6 squares in a 12-square cell).
- `corridorTilesForSegments(segments, { fullWidth })` (`dungeon-scene.mjs`) already tiles a segment's whole `gw`/`gh` for
  layoutVersion >= 3 (#555). The layout never produces such segments in routed v3, so the joins sweep counts 0 wide.
- Flanking walls come from `flankSegment` (`dungeon-layout.mjs`, one-cell strips). Piece art comes from openings
  (`corridor-pieces.mjs`); `mid` draws walls on both sides, and 3 or 4 openings fall back to `mid`.

## Design

1. **Width.** A new leaf `scripts/hallway-width.mjs` picks a target width 1, 2 or 3 per hallway from its own seeded stream
   keyed on the edge id, so existing seeds and layouts do not move.
2. **Where it widens.** Only a straight run of at least four cells, excluding its first and last cell and every bend,
   junction and transit crossing cell, which stay one cell. Doors stay one cell. (Owner: swelling with one-cell ends.)
3. **Fit check.** Actual width = the smaller of the target and what fits: the widened footprint stays out of every room
   rect and every other corridor's cells, and its flanking walls have free space. A run that does not fit falls back one
   width at a time, down to 1. (My call: the target is a ceiling, never a guarantee, because most gaps are one cell.)
4. **Geometry.** The wide cross-section reuses `corridorTilesForSegments`. The flanking walls of that run move to the
   strip's edges (replacing the one-cell `flankSegment` for the run only). The game-clock corridor length
   (`corridorLengthFeetFromSegments`, #785) keeps using run length, not tile count.
5. **Art.** Two new floor pieces: `fill` (plain floor, four sides open) and `edge` (floor, one wall side, rotations as the
   existing pieces). `corridorPieceForOpenings` picks them from the openings. The art comes from the existing art pipeline.
   **Until the art exists the widening stays off** (a constant the plan flips when the art lands).
6. **Placement.** Trap and encounter candidates in a wide run may use any cell of the strip (corridor traps are forced 1x1
   today, `corridorTrapCandidateCells`); cover, pathing and forced-move read walls and cells and need no change.
7. **Sweep.** A routed-seed sweep over wide hallways asserts: no stacked tiles, no wall across an open joint, no corridor
   through a third room (#4345), no overshoot (#859), one-cell necks at both ends of every wide run, and a floor tile in
   front of every door cell. The joins sweep's `newWide` pin moves from 0 to the measured count.

## Plan's first tasks

- Measure, over the routed seeds, how many corridors have a run of at least four cells that fits width 2 and width 3, so
  the owner can see how often a wide hallway appears.
- Check the live shape of the corridor tile flags (`dungeonCorridorEdge`, transit-cell marker) on a reseeded run with a
  read-only query, and give the fixtures that shape next to the compendium/on-disk shape.

## Non-goals

Full-width hallways with 2- or 3-cell doors (separate 1.1 ticket); changes to the router lanes (#427) or to door sites.

## Architecture impact

New leaf `scripts/hallway-width.mjs`, imported by the scene and layout builders: refresh `docs/architecture.md` prose and
the GROUPS list in the same merge.

## Deployment impact

None (module code and art assets only).
