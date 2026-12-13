# Asp Stance and Irabel's Flurry of Blows (#2272)

Refs #2272, stays open as the tracker. Left out of #1590 (`docs/superpowers/specs/2026-12-12-close-ranks-and-chant-of-dominance-design.md`). Texts are from pf2e 8.7.2 (`the-dead-gods-hand-bestiary/adventuring-companions/irabel-of-eiseth.json`).

**Builds on:** the player-side Flurry of Blows (`scripts/flurry-of-blows.mjs` #1718 and `scripts/flurry-of-blows-logic.mjs`: `combineHits`, `buildCombinedDamageRoll`), the module's stance path, the explicit-penalty multi-Strike family (#978), and the item frequency counter.

## Problem

Asp Stance (Irabel of Eiseth, level 3, 1 action, stance): "Irabel enters a stance wherein she adopts a fluid, sinuous set of motions that mimic the striking of a venomous serpent. Her fist Strikes deal piercing damage while she's in Asp Stance, and she gains a +1 circumstance bonus to AC. When she targets the same creature with two Strikes from her Flurry of Blows, if both Strikes hit, the target becomes Sickened 1 from the pain." Her Flurry of Blows (1 action, once per round): "Irabel makes two fist Strikes. If both hit the same creature, combine the damage for the purpose of resistances and weaknesses. Apply her multiple attack penalty to the Strikes normally." Only the player-side Flurry of Blows is modelled; no table or script handles an NPC's, so the Sickened rider has nothing to attach to. (The Monk feat Asp Stance is a character feat with different wording and is not part of this ticket.)

## Approaches

1. **Model the stance and her Flurry of Blows together, the rider on the Flurry (chosen).**
2. Only the stance's AC and damage type. The Sickened rider would sit unused. Rejected.
3. Leave Irabel out. A named NPC with a clear stat block. Rejected.

## Design

1. **Who.** Irabel of Eiseth, the only creature with Asp Stance.
2. **Asp Stance.** A reviewed stance entry pinned by name and description hash; a changed text disables it. The cost is read from `system.actions.value`. While active, her fist Strikes deal piercing damage instead of bludgeoning and she has +1 circumstance AC. Entering it replaces any other stance; it ends when the combat ends or she leaves it. It is applied through the module's stance path.
3. **Irabel's Flurry of Blows.** A reviewed two-Strike entry pinned by name and description hash, once per round through the item's own frequency counter. Two fist Strikes with her multiple attack penalty applied normally. When both hit the same creature their damage is combined into one instance per damage type, for resistances and weaknesses, through the player-side combine helpers.
4. **The rider.** When both Strikes of that Flurry hit the same creature while Asp Stance is active, the creature becomes Sickened 1. A miss on either Strike or two different targets applies nothing.
5. **Piercing.** The damage type change applies to both Strikes of the Flurry and to any fist Strike while the stance lasts, through the system's own strike adjustment (a damage-type alteration on the stance effect) so the damage the module rolls reads it.
6. **Display.** The card names the stance entered, each Strike's result and the Sickened result.
7. **Left out.** The Monk feat Asp Stance's poison resistance and critical-hit Sickened.

## Owner-review points

The combined damage uses the player-side helpers, so the plan checks they work with an NPC's strike data. The damage type change is read by the module's strike damage only if the system carries it on the strike; the plan confirms that.

## Testing

The stance is offered and entered, replaces another stance, gives +1 circumstance AC and piercing fist damage, and ends with the combat. Her Flurry is offered once per round; both hits on one creature combine damage and, in the stance, apply Sickened 1; a miss or two different targets does not. A changed text disables each entry. Fixtures carry the live shape of NPC fist strikes, effects and the frequency counter as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and table entries.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
