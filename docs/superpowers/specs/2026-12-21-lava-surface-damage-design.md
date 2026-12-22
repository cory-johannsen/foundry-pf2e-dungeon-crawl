# Lava damage for a creature on or in a liquid surface (#3472)

Refs #3472, #3258, #3385, #3448. Date 2026-12-21.

## What the rules say (GM Core, Environment, Lava Flows)

- "Lava emanates heat that deals minor fire damage even before it comes into contact with creatures."
- "immersion in lava deals massive fire damage each round."
- The Environmental Damage table gives ranges: Minor 1d6 to 2d6, Moderate 4d6 to 6d6, Major 8d6 to 12d6, Massive 16d6 to 24d6. The rules pick a category and leave the exact dice to the GM.
- Not stated: what counts as "contact", how near "even before contact" reaches, and whether a creature standing on a lava surface is immersed. No rule was found for those (the Archives of Nethys search was partial).
- The Water Walk spell (pack text): "The target can walk on the surface of water and other liquids without falling through." So Water Walk reaches lava. Water Stride and Water Glide are checked against their own pack text in the plan.

The module has the terrain kind `lava` (`scripts/terrain.mjs`); a land mover treats it as impassable and #3258's walkers cross water only. There is no lava damage (the Lava Flume Tube hazard, #3448, has its own room-state rule).

## Design (owner approved 2026-12-21)

1. **Who may cross lava.** A creature that stands on liquids in general: the Water Walk spell (a constant or cast entry, `isConstantWaterWalk`) and its effect, through a new `walksOnLiquid(actor)` beside `walksOnWater` in `scripts/water-walking.mjs`. Water Stride and Water Glide stay water-only unless their pack text says "liquid". A flier crosses by its flying mode and takes only the heat. A creature that only walks on water is barred from lava, as today.
2. **The heat.** A creature standing on a lava surface square (the Water Walk case) or ending its movement there takes Minor fire damage once per round, at the start of its turn (the text gives no interval; the start of turn follows the module's precedent for ongoing area damage). Dice: 2d6, the top of the Minor range. This is a specifier call, adjustable by a GM scene setting `lavaHeatDice`.
3. **Immersion.** A creature forced into lava, or whose Water Walk ends while it stands on it, is immersed and takes Massive fire damage at the start of each turn. Dice: 20d6, the middle of the Massive range, a specifier call adjustable by `lavaImmersionDice`. The text names no save, so the damage is automatic. Fire immunity and resistance apply through the normal damage path.
4. **Heat before contact.** The text gives no distance, so nothing is automated; the card for a lava region says "lava emanates minor fire heat at a distance the GM sets".
5. **The code.** New `scripts/lava-surface.mjs`: `onTurnStart` reads the terrain kind under the combatant's token and applies the right dice through the shared damage path (with the area option from #3385 if the GM marks it area). A scan guard keeps the `lava` kind from being walkable by any mover that is not `walksOnLiquid` or flying.
6. **The dice are a specifier call, not a rule.** They sit inside the printed ranges and are adjustable by the two settings; the owner approved the defaults on 2026-12-21.

## Tests (live-shaped)

A live-shaped NPC with a Water Walk spell entry (id and slug as the module reads them) and a scene with a lava region:

- A Water Walk creature may enter lava; a Water Stride creature may not.
- The Water Walk creature takes 2d6 fire at the start of its turn on lava.
- A creature forced into lava takes 20d6.
- A fire-immune creature takes none.
- A flier over lava takes only the heat.
- A turn start off lava does nothing.
- The settings change the dice.

## Architecture impact

New `scripts/lava-surface.mjs`, imported by `scripts/module.mjs`; `scripts/water-walking.mjs` gains `walksOnLiquid`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
