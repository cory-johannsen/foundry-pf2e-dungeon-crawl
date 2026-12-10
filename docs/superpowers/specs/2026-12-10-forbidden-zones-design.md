# Disallowed zones on battle maps (#1843)

Refs #1843, stays open as the tracker.

## Problem

A map whose solid areas exist only in the art, with no Foundry walls drawn over them, looks open to the pathfinder, so AI-controlled combatants can step into them. The request: let a battle map define disallowed zones so the AI never moves into walls and solid areas.

## Findings

The module already has zones: a scene Region with this module's Terrain behavior carries a `kind`, and `MODE_RULES` in `scripts/terrain-modes.mjs` turns kinds into per-mode passability, with `Infinity` meaning the mode cannot enter. `findPath` (`scripts/pathfinding.mjs`) takes that cost through `cellCost`.

## Approaches

1. **A new Terrain kind `forbidden` on the existing Region behavior (chosen).** No new UI or storage; Regions are per scene and exported with it.
2. A module flag or painted-cell UI. Needs a new editor and a migration path, and duplicates Regions. Rejected.

## Design

1. **Kind.** `forbidden` is added to `TERRAIN_KINDS` (`scripts/terrain.mjs`), the behavior's kind choices and the lang strings. `MODE_RULES` lists it in `blockedBy` for land, climb, fly, swim and burrow. Swim still requires water; `forbidden` overrides it inside a water Region.
2. **Drawing.** The GM draws a normal Foundry Region over the solid area and gives it the Terrain behavior with kind `forbidden`.
3. **AI movement.** The existing `cellCost` path in `scripts/dungeon-combat.mjs` makes every AI move treat a forbidden cell as unenterable; `findPath` needs no change.
4. **Module placements.** Teleport destinations, push and other forced movement, carry-adjacent squares (#1385) and summon squares skip forbidden cells; a forced move stops at the last allowed cell as it does at a wall. The builder inventories each placement site and records the list in the plan.
5. **Players.** Unchanged: no restriction and no warning on player drags.
6. **Starting inside.** A combatant starting inside a forbidden zone may leave it: the cells of the zone it starts in are passable for that move; every other forbidden cell stays barred.
7. **No route.** If the only route to a target crosses a zone, no path exists and the AI takes its normal no-route fallback. The AI log notes the target was unreachable because of a forbidden zone.
8. **Display.** No module overlay. Foundry's Regions layer shows zones to the GM, and the Region visibility setting controls players.

## Testing

`MODE_RULES` gives `Infinity` for `forbidden` in every mode; a path routes around a zone; a path exists from a start inside a zone; the no-route fallback and the log line; a teleport, push, carry and summon each skip a forbidden cell.

## Not included (ticketed)

Default zones for generated templates and migration: #1928. A module overlay and player warnings are declined.

## Architecture impact

None.

## Deployment impact

None.
