# Marvelous Mount: the end-of-turn condition on walking on water (#3471)

Refs #3471, #3258, #3463, #983. Date 2026-12-21.

## What the pack says (Marvelous Mount, 2nd rank, pf2e 8.7.2)

- **Heightened (3rd):** "The mount can walk on water, but it must end its turn on solid ground or sink."
- **Heightened (4th):** "The mount has a Speed of 60 feet and can walk on water." No end-of-turn clause.
- **Heightened (5th):** 60-foot Speed, can walk on water, and a fly Speed of 60 feet "but it must end its turn on a surface or fall". That clause is about flying, not water.
- **Heightened (6th):** Speed and fly Speed 80 feet.
- The mount is the target's minion. A minion acts only through its owner's actions (`commandMinion`; a summoned minion never takes its own turn, #983), so "its turn" ends when its owner's turn ends.

`scripts/summon-derive.mjs` already returns `walkOnWater: true` for ranks 3 to 6 and `scripts/npc-summon.mjs` writes the flag; `walksOnWater` honours it. The walk-on-water is therefore already on; the missing piece is the end-of-turn condition. The ticket says the heightened mode "stays off": the plan's first task is a read-only live check that a rank-3 Phantom Mount currently carries `walkOnWater: true`.

## Design (owner approved 2026-12-21)

1. **Record the condition from the text.** `summon-derive.mjs` gains `endsOnGround: true` for rank 3 only, written as the actor flag `walkOnWaterEndsOnGround` beside `walkOnWater`. Ranks 4 to 6 carry no condition, because the pack text has none.
2. **The end-of-turn check.** New `scripts/mount-sink.mjs`, run on `pf2e.endTurn` for the owner's combatant. For each of its live minions with `walkOnWaterEndsOnGround`, it reads the mount's square through the module's terrain context. If the square is water with no solid terrain (a bridge or floor over water counts as solid ground), the mount sinks.
3. **What "sinks" does.** The module clears `walkOnWater` on that mount and posts one card. The mount is then an ordinary creature standing in water, so the existing rules apply: the submerged-regions seam (#1201) gives it Remaining Air if it breathes and the water is deep, and normal swimming and terrain rules govern its moves. The spell text states no further consequence, so what happens to a rider on a sinking mount stays the GM's call; the card says so. This is a specifier call, since the text says only "sink".
4. **Out of scope.** The 5th-rank "fly, must end its turn on a surface or fall" is a flying condition; the plan checks whether it is modelled and reports it through the reporter if not.
5. **Docs.** The `water-walking.mjs` header comment ("stays off") is corrected.

## Tests (live-shaped)

A live-shaped summoned mount (minion flag, walk-on-water flags, an unlinked token) on a scene with a water terrain region:

- A rank-3 mount ending its owner's turn on water sinks: the flag is cleared, one card posts, and it holds its breath in deep water.
- A rank-3 mount on solid ground, or on a bridge over water, does not sink.
- A rank-4 mount on water does not sink.
- A mount that is not a minion of the ending combatant is untouched.
- A dead mount is skipped.

## Architecture impact

New `scripts/mount-sink.mjs`, imported by `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
