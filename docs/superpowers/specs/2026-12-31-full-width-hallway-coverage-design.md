# Full-width hallways: widen more edges by relaxing the layout-cell rule (#4570)

Refs #4570, #4357, #4351, #823, #859, #4345. Stays open as the tracker. Milestone 1.1 Narrative expansion. Owner-requested follow-up to #4357; the owner approved this design on 2026-12-31.

## Intent

#4357 ships with a strict rule: every strip cell (and the cell beyond it) stays inside the layout cell of its spine cell. Worker-2's sweep over 300 routed layouts (relayed by the dispatcher; the reporter did not re-run it) found 1142 lane edges, 763 with a seeded target width of 2 or more; only 138 (18%) get any width and 74 (10%) full width, all of width 2, none of width 3. Without the layout-cell rule it would be 493 (65%). This ticket raises coverage toward that figure without clashing with a neighbour room's margin walls.

## Finding

The layout-cell equality (`hallwaySideChecker` and `footprintFits` in `scripts/hallway-width.mjs`, with `hallwayCellId` in `dungeon-scene.mjs`) is a shortcut for "a strip must not reach across a layout-cell boundary's walls". The real checks are already per actual cell: `blockedCells` (every room cell and every other edge's cells), `touchedOther` (any other wall touching the strip cell) and `touchedCuttable` (a room's margin passage cap, allowed only on the flank line, which the room build cuts). The planning loop in `dungeon-scene.mjs` builds every room's margin walls up front (`marginWalls`), so a neighbour's margin walls are known when an edge is planned, whatever the build order.

## Design

1. **Relax that one rule.** A strip cell and its outer ring may lie in a neighbour layout cell when every cell passes the per-cell checks above. Only the layout-cell equality is dropped; every other check stays.
2. **The neighbour wins.** A relaxed strip is refused when any wall touches its cell (except a margin passage cap on the flank line), or when the cell is in a room, in a margin passage another edge uses, or in another edge's cell. The strip gives way to the neighbour; the neighbour never gives way to the strip.
3. **Fail closed, deterministic.** A strip that cannot be shown clear falls back to the strict rule, and if that fails, to one width lower at a time down to 1. The result does not depend on build order.
4. **Sweep.** The routed-seed sweep runs on relaxed plans and asserts the #823, #859 and #4345 invariants (no stacked tiles, no wall across an open joint, no corridor through a third room, no overshoot) plus: no strip cell in a neighbour's margin passage or room, and no wall crossing an open strip. The #4357 coverage numbers are the strict baseline the sweep compares against. The target (about 65% of the widenable edges) is reported by the sweep, not asserted as an exact count.
5. **Gate.** Its own constant, off until #4357's strict rule has merged and the owner has accepted the two-cell door art. It must not run in parallel with other dungeon-layout or dungeon-scene tickets.

## Approaches

- **Relax only the layout-cell rule, keep every per-cell check (chosen).** The existing checks already decide each cell; the fallback keeps it fail-closed.
- Widen anywhere that is free with no wall check: rejected (the risk the ticket names is a clash with a neighbour's margin walls).
- A global second pass that un-widens clashing edges after the build: rejected (the up-front margin walls already give the same answer without an order-dependent repair).

## Non-goals

Door-to-door edges between adjacent rooms have no lane and get no width; that is a separate question and is not folded in. No change to door width or to room margins.

## Plan's first tasks

- Re-run the 300-layout sweep on the merged #4357 code, so the coverage numbers are measured and not relayed, and report how many relaxed strips each check refuses.
- Check the live shape of the margin wall and passage cap data for the fixtures.

## Architecture impact

None expected (a rule change inside `hallway-width.mjs` and its call in `dungeon-scene.mjs`); the planner confirms.

## Deployment impact

`scripts/` only: the release job assigns a version. No restart.
