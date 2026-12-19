# Death Grip and Devour Life (#2763)

Refs #2763, #2381, #1613, #1574. Builds on #2381's ongoing-effect record (`docs/superpowers/specs/2026-12-13-ongoing-effects-design.md`), #2367's `scripts/until-healed.mjs`, the grab record (`scripts/dungeon-strike-riders.mjs`) and the `applyDamage` wrapper (`scripts/reaction-intercept.mjs`).

## Problem

Group D of #2381 left Death Grip and Devour Life, each with its own mechanism (pf2e 8.7.2). Each is a reviewed entry pinned by `descriptionHash` and action cost.

## Design

1. **Death Grip, Unrisen family** (Unrisen DC 30, The Mistake DC 32, Unrisen Slithermaw DC 40; 1 action; requires a living creature Grabbed or Restrained by it). Fortitude; a failure makes the creature Doomed 1 under a curse: while it lasts the creature regains only half as many HP from effects with both the healing and vitality traits (the Slithermaw text reads "vitality healing effects"); if it dies, raising it returns it as an unrisen; the curse ends automatically if the doomed value falls to 0.
   - **Halving.** The `applyDamage` wrapper halves a healing application on a creature carrying the curse, only when the damage roll's traits (read from the chat card's roll) match the text: healing and vitality for the first two, vitality for the Slithermaw. A source whose traits cannot be read is not halved and the card says so.
   - **Raised as unrisen.** A GM note on death; raising is not modelled.
2. **Death Grip, Opkherab** (passive, Fortitude DC 17). When Opkherab Grabs a living creature, including a Grab to extend the effect on a grabbed creature, it gains 3 temporary HP and the creature rolls the save or becomes Drained 1, raising an existing Drained by 1 to a maximum of 4. It triggers when the grab record is written, so a re-grab triggers it again.
3. **Devour Life, Baykok** (1 action, Fortitude DC 26; requires adjacency to a Paralyzed, Restrained or Unconscious living humanoid). A failure afflicts the target with the wasting curse and Drained 1; if it was not already under the curse the baykok gains 20 temporary HP for 1 hour. Curse: each full night's rest the target rolls Fortitude DC 26 or its drained value increases instead of decreasing; it ends when the creature recovers from drained; the target dies if it would reach Drained 5. The rest is read from the system's rest-for-the-night hook; an AI-controlled target rolls automatically and a player's roll is a GM whisper, as in #2381.
4. **Left out.** Devour Life of Sarvel Ever-Hunger (60 void damage, basic Fortitude; the text gives no DC, so the entry cannot be pinned), Death Grip of Exthenios (Disarm attempts one degree lower; the module has no Disarm intercept) and Death Grip of Locus of Death (a haunt reaction). One reporter ticket each if wanted.
5. **The AI.** Each active entry is offered when its requirement is met and prefers a target not already carrying the curse.
6. **Display.** The cards name the save, the Doomed or Drained value, the temporary HP and the curse.

## Owner-review points

Halving healing is done in the `applyDamage` wrapper reading the roll's traits. Raising as an unrisen is a GM note. Sarvel, Exthenios and Locus of Death stay out.

## Testing

Unrisen family: a failed save applies Doomed 1 and the curse; healing with both traits is halved, a heal with one trait is not (the Slithermaw halves any vitality heal); the curse ends at Doomed 0. Opkherab: a grab and a re-grab each give 3 temporary HP and roll the save; Drained rises by 1 to 4. Baykok: the requirement is met only against a Paralyzed, Restrained or Unconscious living humanoid; the temporary HP once per curse; a full night's rest rolls Fortitude; a failure raises Drained and Drained 5 kills; recovery ends the curse. A changed text disables its entry. Fixtures carry the live shape of the effect item, the damage roll's traits and the actor's HP as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
