# The Count of Petals' Mist Escape (#2127)

Refs #2127, stays open as the tracker.

**Builds on:** Turn to Mist as an `assumeForm` entry in `data/npc-prose-abilities.json` (#1556, #2082), the 0 HP seam (`applyDefeatIfReducedToZero`, `applyDeathReactionsAtSeam` #959, `applyOtherDropReactionsAtSeam` #1019) and the `reducedToZero` trigger in `scripts/npc-reactions.mjs`.

## Problem

The Count of Petals' Mist Escape (free action, trigger "reduced to 0 HP") uses Turn to Mist, lets him take move actions toward his coffin at 0 HP, makes him unaffected by further damage in that form, and returns him to corporeal form, Unconscious, on reaching the coffin or after 2 hours. Turn to Mist is modelled; Mist Escape and the coffin are not, so he simply falls at 0 HP.

## Approaches

1. **Reaction at the #959 seam, coffin found by name or flag (chosen).**
2. Auto-place a coffin token. Invents scene content. Rejected.
3. Flee to the nearest wall or exit with no coffin concept. Departs from the stat block. Rejected.

## Design

1. **Trigger.** Mist Escape is a `reducedToZero` reaction at the #959 seam. It cancels the defeat and plays the Count's Turn to Mist entry. He stays at 0 HP, not Unconscious and not removed from combat.
2. **Finding the coffin.** The nearest token on the scene whose name contains "coffin" (any case). A token with an explicit `coffin` flag also counts and takes precedence. With no coffin on the scene, Mist Escape is not offered and the Count falls Unconscious through the normal defeat path.
3. **Fleeing.** On each of his turns at 0 HP he takes only move actions toward the coffin. The Vapor Form already restricts attacks, spells, items and manipulate actions.
4. **Damage immunity.** While in mist form at 0 HP, further damage is ignored.
5. **Arrival.** He arrives when he ends a move on or adjacent to the coffin's square. He returns to corporeal form, Unconscious at 0 HP, and the immunity ends.
6. **Two hours.** Counted in world time. If it runs out first, he reverts to corporeal form, Unconscious, where he is.
7. **Left out.** Coffin Restoration's one-hour rest and other vampires' coffin behaviour; filed by the reporter if the owner wants them.

## Owner-review points

"Nearest coffin by name" is a convention of this spec (the stat block says only "his coffin"); so is the arrival rule (on or adjacent).

## Testing

Reduced to 0 HP with a coffin on the scene: defeat cancelled, form applied, immune to damage. No coffin: normal defeat. Move-only turns head toward the coffin; arrival reverts and makes him Unconscious; the 2-hour expiry reverts in place. Flag precedence over name. Fixtures carry the live shape of the token and effect data as well as the compendium shape.

## Architecture impact

Likely a small import addition to the reaction files; the plan refreshes `docs/architecture.md` if so.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
