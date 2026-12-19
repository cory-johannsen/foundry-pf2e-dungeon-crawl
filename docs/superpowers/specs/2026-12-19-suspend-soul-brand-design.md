# Suspend Soul and Brand of the Impenitent (#2766)

Refs #2766, #2381, #1613, #1574. Builds on `scripts/until-healed.mjs` and `scripts/fated-duel-guards.mjs` (stashed-HP guard pattern), the `applyDamage` wrapper (`scripts/reaction-intercept.mjs`), `scripts/iwr-adjustments.mjs` and the #1817 actor flag.

## Problem

Group D of #2381 left Suspend Soul, Generate Sphere and Brand of the Impenitent (pf2e 8.7.2). Each modelled ability is a reviewed entry pinned by `descriptionHash` and action cost.

## Design

1. **Suspend Soul** (Quintessivore, 1 action). It suspends the life processes of a dying creature within 15 feet: for 10 minutes the creature can't decrease or increase its HP or dying value. The creature rolls Will DC 29 to avoid it. If it receives magical healing it rolls a new save; a success ends the effect and the healing applies normally. The effect ends if the quintessivore uses Suspend Soul again.
   - A module-managed effect on the target holds the source, the end (10 minutes of world time) and the frozen HP and dying values. A `preUpdateActor` guard reverts any change to HP or dying while it exists (blocking damage, recovery checks and rest), in the stashed-HP pattern.
   - The `applyDamage` wrapper recognises magical healing from the roll's traits (an arcane, divine, occult or primal tradition trait, or the magical trait) and rolls the new Will save before the healing applies; a failure blocks that healing.
   - The target must be dying when the ability is used; otherwise it is not offered.
2. **Brand of the Impenitent** (Balisse, 2 actions, once per day). The target is a creature within the balisse's confessor's aura (20 feet) that the balisse has touched, after a failed attempt to convince it to repent (a GM toggle on the card; the module does not play social attempts). The target rolls Will DC 26: critical success unaffected, success 1 round, failure 1 day, critical failure unlimited. The effect is the pack's `Effect: Brand of the Impenitent` (-1 status penalty to AC and saves, weakness 2 to holy) with that duration, plus the text's reduction of all its resistances by 2 through the IWR adjustments machinery for the effect's lifetime. Once per day is tracked on the #1817 actor flag.
3. **Left out.** Generate Sphere (Pleroma): the spheres exist to be moved by Propel Sphere and exploded or destroyed, and the module has no mobile marker model, so modelling only the Generate Sphere action would leave a sphere with no use. The reporter is asked for one ticket for the whole sphere cluster.
4. **The AI.** Suspend Soul is offered against a dying creature in range that is not already suspended; Brand only with the repent toggle set and a target not already branded.
5. **Display.** The cards name the save, the duration, the effect and the 10-minute end.

## Owner-review points

Magical healing is recognised by tradition or magical traits on the roll. The repent attempt is a GM toggle. Generate Sphere is left out.

## Testing

Suspend Soul: a failed save freezes HP and dying for 10 minutes, blocking damage, recovery and healing; a magical heal triggers a new save and a success lifts the effect and heals normally; reuse ends it; a non-magical heal never triggers the save; a non-dying target is not offered. Brand: each degree gives the right duration; the -1 and the holy weakness apply; all resistances fall by 2 while it lasts; once per day holds; unavailable without the toggle. A changed text disables its entry. Fixtures carry the live shape of the effect item, the actor's HP and dying value and the IWR data as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
