# A corridor never runs through a third room (#4345)

Refs #4345, #859, #585, #427, #4138. Stays open as the tracker.

## Problem

After #859's overshoot fix (PR #4344), `tests/dungeon-walled-sweep.test.mjs` still counts corridor tiles inside rooms
and worker-3 found a corridor through a third room (seed `sweep-119`) plus about 2,600 unclassified in-room tiles.

## What the measurement shows (500 sweep seeds, read-only, 2026-12-29)

A tile is a 100x100 tile flagged `dungeonCorridorEdge` whose cell lies in a room rect. "Third room" means the room is
not one of the two rooms named by the tile's edge id.

| Scene | In a room rect | Endpoint room | Third room |
|---|---|---|---|
| Dead edges built (the pre-#585 scene the test calls "shipped") | 3,922 | 1,291 | 2,631 |
| Dead edges walled (what a new run builds) | 1,099 | 970 | 129 |

- **2,631** = the straight-line fallback corridors of dead edges. #585 walls or stubs them, so no new run has them. Record
  only; no fix.
- **129** = one long edge into a `merge` or `rest` room in each of 4 seeds (119, 137, 447, 462), crossing one to three
  rooms. A routed run (`topologyRouting: true`, the default for new runs) gives the same four seeds, so the shipped path
  has them.
- The endpoint-room tiles are #859's overshoot (PR #4344): out of scope.
- Router or layout: the layout. The router finds no free path, and the scene draws the null-path fallback line through
  other rooms. `needsPassage` (`dungeon-layout.mjs`) names this case; `planPassageLanes` is pure code and is not wired
  into the scene, so nothing serves these edges. (To confirm in the plan: all four edges are null-path edges.)

## Approaches

1. **Reject the layout (chosen; owner approved 2026-12-29).** The reseed treats a third-room crossing as a worse
   candidate and tries the next seed.
2. Wire the passage lanes into the scene: fixes the edge, but ships the unfinished #427 phase 4. Its own ticket.
3. Test and ratchet only: players keep the crossing.

## Design

- `evaluateLayout` / `planRunLayoutStubs` verdict `{ goal, unreachable }` gains `crossings`: the number of corridor edges
  with a tile in a third room's rect, counted on the final scratch scene (`buildScratchScene`, after the walls).
- `selectSeed`: a candidate is accepted when `goal` is true and `crossings` is 0. `better` orders by `goal`, then fewer
  `crossings`, then fewer `unreachable`. If no candidate is clean, the best is kept as today (about 0.8% of candidates
  cross, so 21 tries all failing is vanishingly rare) and `warn` names the remaining crossings. `goalReachable` and
  `exhausted` keep their meaning (goal only).
- New pure helper `corridorThirdRoomCrossings(layout, scene)` (leaf module, e.g. `scripts/corridor-crossings.mjs`), one
  call-through from `dungeon-reseed.mjs`. No change to `dungeon-combat.mjs`.
- Test: `tests/dungeon-corridor-third-room-sweep.test.mjs`, 500 seeds, routed layouts, built from the test-side oracle in
  `tests/helpers` (no shared code with the helper). It fails on any corridor tile in a room that is not an endpoint of its
  edge. It first pins the measurement for raw `computeRunLayout` + stubs (129 tiles in 4 seeds), then asserts 0 after
  `chooseRunLayout`. A unit test builds a small layout with a known crossing and checks the helper and `selectSeed`.
- Re-pin `tests/dungeon-walled-sweep.test.mjs` only if its numbers move (they should not: it measures the pre-reseed plan).

## Non-goals

- Legacy runs created before #585 keep their fallback lines.
- No change to the router, the passage-lane planner, or #859's overshoot.

## Live shape

The scene is built from the same layout the product builds; the tile flag `dungeonCorridorEdge` is the real field
(`dungeon-scene.mjs`). The plan checks one reseeded run live with a read-only query that no tile of a corridor lies in a
third room.

## Architecture impact

New leaf `scripts/corridor-crossings.mjs`, imported by `dungeon-reseed.mjs`: refresh `docs/architecture.md` prose and the
GROUPS list in the same merge.

## Deployment impact

None (module code only, no container or host).
