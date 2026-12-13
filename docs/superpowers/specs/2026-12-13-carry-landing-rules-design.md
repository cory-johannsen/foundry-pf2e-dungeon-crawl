# Landing rules for a released carried creature (#2220)

Refs #2220, stays open as the tracker. Left out of #1868 (`docs/superpowers/specs/2026-12-12-carry-release-fall-damage-design.md`). Rules source: pf2e 8.7.2, the GM screen's Falling entry.

**Builds on:** #1868's fall in `settleCarry` (`scripts/dungeon-strike-riders.mjs`), `fallDamage` and the fall applier in `scripts/area-move.mjs`, and the Terrain kinds in `scripts/terrain.mjs` (`water` is one).

## Problem

#1868 applies base fall damage (half the distance, Prone) when a carried creature is released in the air. Two landing rules are not covered: "if you fall into water or a soft substance, calculate damage as though the fall were 20 feet shorter, 30 if you intentionally dove in (up to the depth of the substance)", and "if you land on a creature, that creature must attempt a DC 15 Reflex save" (critical success no damage, success a quarter of the fall damage, failure half, critical failure the full amount). Both need detection of what is below the landing square.

## Approaches

1. **Water-only soft landings with a 20-foot reduction, plus landing on a creature (chosen).**
2. Water plus a new `soft` Terrain kind. More complete but adds a kind and GM setup for a rare case. Rejected.
3. Landing on a creature only. Skips half the ticket. Rejected.

## Design

1. **Builds on #1868.** The base fall in `settleCarry` is unchanged; these rules apply inside the same step.
2. **Soft landing.** If the landing square carries a `water` Terrain Region (read through `scripts/terrain.mjs`), the fall is computed as though it were 20 feet shorter, down to no fall. The module has no water depth, so water counts as at least 20 feet deep. The 30-foot intentional-dive reading never applies, since a released creature does not dive. The GM note says a soft landing was applied.
3. **Landing on a creature.** If another creature's token occupies the landing square, that creature makes a DC 15 Reflex save and takes bludgeoning damage by degree from the carried creature's fall damage: critical success none, success a quarter, failure half, critical failure the full amount. The save runs through the module's usual NPC or player save path; a missing result falls back to a GM note. The faller's own fall damage and Prone still apply.
4. **Order.** Elevation is restored as #1868 does; then the soft-landing reduction applies to the fall distance; then the fall damage is applied to the faller; then the landing-on-a-creature damage. Each step is isolated as `settleCarry` already is: a failure is logged, the GM gets a "resolve by hand" note, and the release is never undone.
5. **Left out.** Soft substances other than water (mud, hay), which have no Terrain kind, and a depth model for water; filed by the reporter if the owner wants them.
6. **Verification.** After merge a live check: release a carried creature over a water Region and over another creature; the ticket goes to `verification`.

## Owner-review points

"At least 20 feet deep" is an assumption for every water Region, so a GM-drawn shallow pool would still soften a fall.

## Testing

A fall over a water Region is 20 feet shorter (a 15 ft drop does nothing, a 30 ft drop takes the 10 ft figure); a non-water landing is unchanged; a creature on the landing square saves at DC 15 and takes none, a quarter, a half or the full fall damage by degree; the faller's own damage and Prone still apply; a missing save result falls back to a GM note; a failing step logs and never undoes the release. Fixtures carry the live shape of Regions, tokens and save results as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
