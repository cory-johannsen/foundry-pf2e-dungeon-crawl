# A player's burst spell: cover on an AI-controlled target's save (#4297)

Refs #4297, #4268, #4259, #4291. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

The AI target's save for a player's spell rolls when the cast card is created, but a burst's Region (`flags.pf2e.messageId` = the cast card id, `areaShape` burst) exists only after the player places it, so the save carries no cover (named limit of PR #4291).

## Rules (read: Effect: Cover, pf2e pack)

"Standard cover gives you a +2 circumstance bonus to AC, to Reflex saves against area effects, and to Stealth checks ... greater cover ... +4 ... lesser cover ... +1 circumstance bonus to AC." So a Reflex save against a burst needs cover from the burst's origin. The module's `withSaveCover` already applies it for an AI caster. (Whether lesser cover from a creature gives a Reflex bonus follows the module's existing behaviour; the plan reads it.)

## Design: delay the save, with a timeout

1. For a burst spell with an AI target, the handler waits for the Region tied to that cast card: it checks Regions that already exist, then listens for `createRegion`.
2. When the Region appears the save rolls with cover from the burst's centre, as an AI caster's burst does.
3. After 30 seconds (my call) with no Region, it rolls without cover and posts a GM-only whisper "no area was placed; the save was rolled without cover". Nothing hangs in a GM-less run.
4. The wait is per card and non-blocking; the once-per-card mark (`aiSavesRolled`) still prevents a double roll.
5. #4268's damage handler waits for that card's pending saves, up to the same timeout, when the player's damage roll arrives first.
6. Cones, lines and emanations are unchanged: they take cover from the caster's cell.

## Tests

A save waits for the Region and then carries cover; an existing Region rolls at once; a timeout rolls without cover and whispers; one roll per card; the damage handler waits. Fixtures use the live Region document shape (shapes, `flags.pf2e.messageId`).

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
