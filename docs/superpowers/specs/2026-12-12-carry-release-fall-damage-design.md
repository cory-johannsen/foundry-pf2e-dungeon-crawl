# Fall damage when a carried creature is released in the air (#1868)

Refs #1868, stays open as the tracker. Deferred from #1385 (carry mechanism): #1385 restores the carried token's elevation on release but applies no fall damage.

**Builds on:** #1385's carry (`settleCarry` and `clearGrab` in `scripts/dungeon-strike-riders.mjs`) and #1104's fall helpers (`fallDamage` and the fall applier in `scripts/area-move.mjs`).

## The rule (pf2e 8.7.2, the GM screen's Falling entry)

"When you fall more than 5 feet, take bludgeoning damage equal to half the distance you fell. If you take any damage, you land Prone. If you fall into water or a soft substance, calculate damage as though the fall were 20 feet shorter, 30 if you intentionally dove in (up to the depth of the substance). Falling on a Creature: if you land on a creature, that creature must attempt a DC 15 Reflex save" (critical success no damage, success a quarter of the fall damage, failure half, critical failure the full fall damage).

## Finding

`settleCarry` restores the carried token's elevation to the stored `restoreElevation` when the grab ends (Escape, the carrier's defeat, release) and applies no damage, so a creature carried at 30 ft is moved to the ground instantly and takes nothing. `scripts/area-move.mjs` already has `fallDamage(feet)` (half the distance, Prone if any damage) and a fall applier used for forced-move drop-offs, with GM notes on failure.

## Approaches

1. **The base fall only, through the existing helpers (chosen).** The landing rules both need detection of what is below the landing square, which is separate machinery.
2. Include landing on a creature and soft landings now. More complete, but it needs that detection. Rejected for this ticket.

## Design

1. **Trigger.** `settleCarry` reads the carried token's current elevation before it restores `restoreElevation`. If the token is more than 5 ft above the restore elevation, that difference is the fall. It runs on every release path that already calls `settleCarry`: Escape, the carrier's defeat, a condition removal, and a re-grab of a different creature. It also covers the end-of-movement drop of Punishing Momentum (#1864) and the army's Haul Away (#1865), since both end through `settleCarry`.
2. **Effect.** The elevation is restored as today, then the fall is applied through `fallDamage(feet)` and the existing fall applier: half the distance as bludgeoning damage and Prone, with the GM note line those helpers already produce. There is no save for the faller. A fall of 5 ft or less, or a carrier at ground level, does nothing, as now.
3. **Order and failure.** The damage is applied after the elevation is restored, so the token is on the ground when it is hurt and Prone. Each step is isolated as `settleCarry` already is: a failure to apply the fall is logged, the GM gets a "resolve by hand" note, and the release is never undone.
4. **A defeated faller.** If the carried creature is the one that left the fight (the existing `restoreCaptive: false` case), nothing is applied.
5. **Left out, filed by the reporter.** Landing on a creature (the DC 15 Reflex save and the damage to the creature below) and soft landings in water or a soft substance (the fall treated as 20 or 30 ft shorter) are one follow-up ticket, since both need detection of what is below the landing square.

## Testing

A creature carried at 30 ft and released takes 15 bludgeoning damage and is Prone; a carry at ground level, or one at 5 ft or less, takes nothing; each release path (Escape, defeat of the carrier, condition removal, re-grab) applies the fall; the Punishing Momentum drop and the army's Haul Away end through the same path; a carried creature that left the fight takes nothing; a failing applier logs, notes and still releases; the existing carry tests still pass. After merge the ticket goes to `verification`: a live flyer carrying a PC at altitude, then the PC Escapes.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
