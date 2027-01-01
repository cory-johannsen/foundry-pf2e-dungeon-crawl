# Full-width hallways: a hallway keeps its 1-3 cell width door to door, with a wide door (#4357)

Refs #4357, #4351, #555, #823, #859, #4345, #427. Stays open as the tracker. Milestone 1.1 Narrative expansion. Owner decisions (2026-12-31): one wide door per hallway, at most 2 cells; if the hallway is wider, the door spans only part of it.

## Intent

#4351 shipped swelling hallways (1-3 cells wide in the middle of a straight run of four or more cells, one-cell ends, one-cell doors, `scripts/hallway-width.mjs`). This ticket makes the hallway keep its width from door to door and widens the door to match, up to two cells.

## Finding

`DOOR_WIDTH = 1` and `CORRIDOR_LEN = 1` are constants that `scripts/dungeon-layout.mjs` threads through exit and entry points, door slots (`clampDoorStart`), the lane crossing points (#427) and the turn segments (about 40 uses). `dungeon-scene.mjs` builds one wall opening per `doorSpan`, and the room enclosure walls already take a list of door spans per face (`doorSpansByFace`), so a two-cell opening needs no wall-builder redesign. `targetWidth(seed, edgeId)` already draws a seeded width 1 to 3 and a seeded `side`.

## Design

1. **Width, door to door.** `targetWidth` becomes the hallway's width on every cell, ends included, with no one-cell necks. It stays a ceiling, not a guarantee: the actual width is the smaller of the target and what fits along the whole route (free cells, every bend, junction and transit crossing, and flanking walls), falling back one width at a time down to 1. The #4351 swelling rule (straight runs of four or more cells) is retired while full-width is on.
2. **The door.** One wall opening of width `min(hallway width, 2)`: a 1-wide hallway keeps its 1-cell door; a 2-wide hallway has a 2-cell door; a 3-wide hallway has a 2-cell door and the third cell is closed by the room's wall. Which two cells of a 3-wide hallway the door takes follows the seeded `side` draw (my call).
3. **Door geometry.** `DOOR_WIDTH` becomes a per-connection `doorWidth` (1 or 2), threaded through exit and entry points, door slots, the lane crossing points and the turn segments; the default is 1, so 1-wide hallways do not change. A room face too short for a 2-cell door keeps a 1-cell door.
4. **Router lanes.** The router reserves the full hallway width: a placed lane carries its width and the path search blocks the whole footprint; a lane that cannot fit falls back to a narrower width.
5. **Invariants.** Every corridor invariant of #823, #859 and #4345 keeps running (no stacked tiles, no wall across an open joint, no corridor through a third room, no overshoot). The routed-seed sweep adds: a floor tile in front of every door cell; a wall behind the closed third cell of a 3-wide hallway; the door never wider than 2 or than the hallway. The #4351 `newWide` pin moves to the measured count.
6. **Doors, locks and traps.** A wide door is still one door with one lock and one trap trigger (#4375, #4376); its stamps centre on the span. The door-sound hook keys on the wall and is unchanged; the game-clock corridor length keeps using run length.
7. **Art.** The floor pieces `fill` and `edge` already exist. The two-cell door art is new and comes from the art pipeline. As in #4351, the widening stays off behind a constant until the owner accepts the art.
8. **Placement.** Trap and encounter candidates in a wide hallway may use any cell of the strip (the #4351 rule); cover, pathing and forced movement read walls and cells and need no change.

## Approaches

- **One wide door, at most 2 cells (chosen, owner's pick).** One opening, one lock, one trap trigger, one set of door art.
- Several one-cell doors side by side: rejected (two or three doors to open, lock and trap for one doorway).

## Non-goals

No door wider than 2 cells. No hallway wider than 3. No change to room sizes.

## Plan's first tasks

- Measure over the routed seeds how often each width and door size appears.
- Check the live shape of the door walls and door art tiles with a read-only query and give the fixtures that shape next to the on-disk shape.

## Architecture impact

`hallway-width.mjs` changes role, and `dungeon-layout.mjs`/`dungeon-scene.mjs` gain a per-edge `doorWidth`. `docs/architecture.md` prose and the GROUPS list are refreshed in the same merge.

## Deployment impact

`scripts/` and art assets are installed module code: the release job assigns a version. No restart.
