# Landing after timed flight: read the prepared fly Speed (#3696)

Refs #3696, #3694, #1743. Date 2026-12-25.

## What I found

- **The read.** `landAfterTimedFlight` (`scripts/combat-leaves.mjs`, ~3641) reads `actor._source.system.attributes.speed.otherSpeeds`, which is innate fly only. The prepared actor has `system.movement.speeds.fly.value`, which includes every granted fly Speed: the live shape #3694 and `terrain-modes.mjs` already read.
- **Ride the Moonbeams' own fly.** The pack effect carries one rule, `BaseSpeed fly 25`, and ends at turn end.
- **The order that matters.** The only caller, `settleTimedSelfState` (`scripts/combat-leaves-2.mjs`), deletes the effect before calling `landAfterTimedFlight`, and after a natural expiry the effect is already gone. At the landing check the prepared fly Speed therefore no longer includes the effect's own 25, so a prepared read answers "does the creature have its own fly Speed" with no subtraction.
- **The other `_source` reads.** `form-strikes.mjs:61` (`actorSpeedsOf`) already prefers the prepared `movement.speeds[type].base` and falls back to source, and asks a different question (base Speeds for forms). `npc-summon.mjs` and `called-shot.mjs` write source data, which is correct. `lava-surface.mjs` and `terrain-modes.mjs` read prepared values. `landAfterTimedFlight` is the only read with the limit.

## Design (owner approved 2026-12-25): read the prepared fly Speed after the effect is gone

1. **A one-line shared reader** `hasFlySpeed(actor)` in a new tiny leaf `scripts/fly-speed.mjs`: `Number(actor.system.movement.speeds.fly?.value) > 0`. `landAfterTimedFlight` uses it. `lava-surface.mjs` and `terrain-modes.mjs` can later share it; that move is left to the planner because #3695 is open on `lava-surface.mjs`.
2. **Fallback for a non-prepared shape:** if `system.movement.speeds` is absent (a compendium-shaped actor in a test), the reader falls back to `_source.system.attributes.speed.otherSpeeds`, so the old behaviour holds there.
3. **The order is pinned, not assumed.** A test runs `settleTimedSelfState` end to end on an actor carrying the real effect and asserts the effect is gone before the landing check reads. The plan's first task confirms live that, right after `effect.delete()`, the prepared fly Speed no longer includes the effect's 25; if it still does (re-preparation lag), the plan adds a defensive subtraction that ignores the effect being settled, by id.
4. **Left out:** changing `actorSpeedsOf` (a different question) and consolidating the three prepared-fly reads.

## Tests (live-shaped)

Actors with the prepared `system.movement.speeds` shape and no `otherSpeeds`:

- A creature with innate fly stays at its elevation.
- A creature whose fly comes from another effect (a `BaseSpeed fly` rule on a second effect) is no longer dropped (the bug).
- A creature with no other fly is landed once the Moonbeams effect is gone.
- The effect still present during the check does not count as "own".
- A compendium-shaped actor with `otherSpeeds` still counts.

## Architecture impact

New leaf `scripts/fly-speed.mjs`, imported by `scripts/combat-leaves.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
