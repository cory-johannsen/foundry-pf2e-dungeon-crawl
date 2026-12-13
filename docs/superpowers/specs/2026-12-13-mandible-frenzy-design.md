# Giant Ant Army: Mandible Frenzy (#2230)

Refs #2230, stays open as the tracker. Left out of #1865 (`docs/superpowers/specs/2026-12-12-multi-target-grab-and-army-haul-away-design.md`). Texts are from pf2e 8.7.2 (`packs/battlecry-bestiary/giant-ant-army.json`). Pairs with #2229 (Grasping Mandibles and Overwhelm).

**Builds on:** the module's basic-save damage path, the once-per-round frequency counter read in `scripts/area-move.mjs`, and the reviewed-entry pattern (Whorl in #2168 for a variable-cost ability as candidates).

## Problem

Mandible Frenzy (Giant Ant Army, 1 to 3 actions, once per round): "The army makes a savage bite attack against each enemy in a 5-foot emanation (basic Reflex DC 22, area effect). The damage dealt depends on the number of actions. 1 action: 1d8 slashing plus Grasping Mandibles. 2 actions: 2d8+6 slashing plus Grasping Mandibles. 3 actions: 2d8+11 slashing." The generic area-save overrides (`scripts/npc-ability-overrides.mjs`) carry conditions and effects but no cost-scaled damage.

## Approaches

1. **Three candidates, one per action count, each with its own damage (chosen).** The same shape as Whorl (#2168).
2. One candidate with the model choosing the action count. Makes the model reason about a damage table. Rejected.

## Design

1. **The entry.** A reviewed entry pinned by name and description hash; a changed text disables it. A small entry of its own, since no existing table takes cost-scaled damage.
2. **The cost.** The text is variable ("1 to 3"), so three candidates are offered, one per action count, with damage 1d8, 2d8+6 and 2d8+11 slashing. The 3-action candidate has no Grasping Mandibles. Only one can be used in a round.
3. **Once per round.** The item's own frequency counter, read as `area-move.mjs` does. A second use in the same round is not offered, and the card says it is available again at the start of the army's next turn.
4. **The effect.** Every enemy in a 5-foot emanation measured from the Gargantuan token's edge makes a basic Reflex save at DC 22 with the area-effect option, and takes the candidate's slashing damage by degree through the basic-save damage path. Allies are not affected.
5. **The Grasping Mandibles link.** On the 1-action and 2-action candidates the army records which creatures failed or critically failed the save on its turn state. #2229's Grasping Mandibles reads this record. The 3-action candidate leaves it empty. The record clears at the end of the army's turn.
6. **Display.** The card names the action count, the creatures hit, the damage each took and which failed the save.
7. **Left out.** Troop segment loss from damage and the other troop rules; filed by the reporter if the owner wants them.

## Owner-review points

The emanation is measured from the Gargantuan token's edge, as the pf2e emanation rule says. The failed-creature record is the only state shared with #2229; the two specs land in either order, with Grasping Mandibles not offered until the record exists.

## Testing

Three candidates are offered with the right damage; the second use in a round is not offered and the card says when it returns. Enemies in the emanation save at DC 22 and take basic-save damage (none, half, full, double); allies and creatures outside are untouched. The failure record is written for the 1- and 2-action candidates only and clears at the end of the turn. A changed text disables the entry. Fixtures carry the live shape of the frequency counter and the token footprint as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and one small table.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
