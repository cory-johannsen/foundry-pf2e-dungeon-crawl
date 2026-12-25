# Lava surfaces: heat before contact, area option, elevation, footprint (#3668, #3669)

Refs #3668, #3669, #3472, #3385, #3256. Date 2026-12-25.

## What GM Core and the module say

- GM Core, Lava Flows: lava "emanates heat that deals minor fire damage even before it comes into contact with creatures"; "immersion in lava deals massive fire damage each round". No distance, save or interval is given.
- `scripts/lava-surface.mjs` (#3472) applies heat (2d6, `lavaHeatDice`) or immersion (20d6, `lavaImmersionDice`) at the start of a creature's turn from the terrain under the token's centre (`centreOf`); `hasFlySpeed(actor)` decides who is a flier; a creature that walks on liquid takes heat.

## Design (owner approved 2026-12-25), one spec for #3668 and #3669

1. **Heat before contact (specifier call).** The text gives no distance, so a new world setting `lavaHeatFeet` defaults to 5 ft (one square beyond the lava's edge); 0 turns the reach off. Any creature whose footprint is within that distance of a lava square, but not on one, takes Minor heat (`lavaHeatDice`) at the start of its turn. It reaches every creature; fire immunity and resistance still apply; a creature already on lava takes its own damage and no extra. A per-region distance is left out.
2. **The area-damage option is passed for heat only (specifier call).** Heat "emanates", an area effect, so it carries `areaDamageOptionsFor({ area: "emanation" })` (#3385, `scripts/area-damage-option.mjs`). Immersion is contact with the terrain and carries none. GM Core does not say; the module follows pf2e's rule that the option marks damage from an area.
3. **A flier is detected by token elevation, not by its fly Speed.** A creature is airborne when its token elevation is above 0 (the elevation the flyer code, #3256, writes) and takes only heat. A creature with a fly Speed standing at elevation 0 on lava is on it and takes immersion unless it walks on liquid; a creature airborne by other means (Levitate) is airborne too.
4. **Large tokens use the whole footprint (specifier call).** The module counts the lava squares among the token's footprint squares. Half or more in lava means immersed (a liquid-walker or an airborne creature still takes only heat). Some but fewer than half means in contact: Minor heat, the text's "comes into contact" step. None means point 1's proximity rule applies.
5. **Entry is not tracked, by decision.** The text charges "each round" for being immersed, however the creature got there. The module reads the state at turn start (where the creature is and whether it walks on liquid), so a push, a fall or an ended Water Walk need not be told apart. The card names what applied.

## Tests (live-shaped)

An unlinked NPC with and without a fly Speed on a scene with a 3x3 lava region, and a Large (2x2) token:

- A flier at elevation 0 on lava takes immersion; the same flier at elevation 10 takes only heat.
- A 2x2 token with 3 of 4 squares on lava takes immersion, one with 1 of 4 takes heat, one with none takes nothing.
- A creature 5 ft from lava takes heat, one 10 ft away takes none, and `lavaHeatFeet` set to 10 reaches it.
- Fire immunity prevents the damage; heat carries the area option and immersion does not; a creature already on lava takes its own damage once.

## Architecture impact

`scripts/lava-surface.mjs` gains the footprint, elevation and proximity reads (imports `scripts/terrain.mjs`, the elevation helper of `scripts/flyer-fall.mjs` and the `scripts/area-damage-option.mjs` leaf); `scripts/module.mjs` registers the new setting. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
