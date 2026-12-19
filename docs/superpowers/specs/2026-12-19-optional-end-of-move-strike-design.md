# Optional end-of-move Strike in `planNpcMove` (#2809)

Refs #2809, #2380, #1574. Builds on `planNpcMove` (`scripts/combat-leaves-4.mjs`), `CONDITIONAL_STRIKE_SENTENCE` and the reviewed rider texts (`scripts/npc-move-parse.mjs`, #1898) and `executeNpcMoveStrike` (`scripts/dungeon-combat.mjs`).

## Problem

Texts (pf2e 8.7.2):

- **Wailing Dive** (Kongamato, Tamikan; 2 actions): "The kongamato Flies while emitting a terrifying screech. Each creature the kongamato flies over must succeed at a Will save (DC 30; 37 for the Tamikan) or become Frightened 1 (Frightened 2 on a critical failure). After attempting their saves, the creatures are temporarily immune for 1 hour. At the end of their movement, the kongamato can make a beak Strike."
- **Water Sprint** (Bog Strider; 3 actions): "Strides up to three times in a straight line across smooth water. They can make a single Strike against a creature at the end of this movement."

`planNpcMove` plans a `plan.strike` with `timing: "end"` only when a ready Strike and a target in reach exist at the last step; otherwise it returns `out-of-reach` or `no-ready-strike`. That is right for the approach moves built on `CONDITIONAL_STRIKE_SENTENCE` (Sudden Charge and about two dozen others). Wailing Dive and Water Sprint are movement abilities with value of their own, so #2380 ships Wailing Dive as a plain move with a GM note and the AI never takes the optional Strike.

## Design

1. **Flag.** `plan.strike` gains `optional: true` (same `limbs`, `timing: "end"`), set only by the new reviewed sentences. The existing conditional sentence keeps its required Strike.
2. **Planning.** For an optional end Strike `planNpcMove` plans the move as usual, then looks for a Strike from the last step. With a ready Strike and a target in reach it returns the existing `kind: "strike"` plan. Otherwise it returns the plain move plan with `strikeSkipped: true` instead of failing, so the movement and its effects still happen.
3. **Reviewed sentences.** Two forms added to the parser, each pinned by `descriptionHash` and action cost: "At the end of their movement, the <subject> can make a <limb> Strike." (Wailing Dive, both DCs) and "They can make a single Strike against a creature at the end of this movement." (Water Sprint). A changed or unlisted text stays unparsed.
4. **Wailing Dive.** The fly-over Will save, Frightened 1 and 2 and the 1-hour immunity are already modelled by #2380; the optional beak Strike is added through the flag. Water Sprint's straight-line smooth-water movement uses the planner's existing `straightLine`.
5. **Execution.** `executeNpcMoveStrike` runs unchanged for the Strike case; for `strikeSkipped` the plain move runs and the card says "no Strike: no target in reach".
6. **Other abilities.** Wailing Dive (Kongamato, Tamikan) and Water Sprint (Bog Strider). Left out: Rolling Charge (Living Boulder; its Strike also gains Knockdown, a separate rider) and Aquatic Dash (Merfolk Warrior; two alternative patterns). The reporter can file them if wanted.
7. **Display.** The card names the move, the effects on creatures flown over, and either the Strike or the skip.

## Owner-review points

The Strike is taken whenever a target is in reach (the module has no reason to decline a free attack) and skipped otherwise. Rolling Charge and Aquatic Dash stay out.

## Testing

With a target in reach at the last step the plan is `kind: "strike"` with the right limb; with none in reach, or no ready Strike, it returns the plain move with `strikeSkipped` (Wailing Dive and Water Sprint); the required Strike of Sudden Charge still fails with `out-of-reach` when nothing is in reach; a changed text is not parsed. Fixtures carry the live shape of the move descriptor and token cells as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
