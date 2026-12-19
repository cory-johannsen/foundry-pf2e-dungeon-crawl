# Spray Pollen and Bore into Brain (#2764)

Refs #2764, #2381, #1613, #1574. Builds on `scripts/afflictions.mjs` and `data/npc-afflictions.json` (#1103), #2381's compulsion seam (`compelledCandidates`), `bestConeFacing` (`scripts/prose-zones.mjs`, #1702) and the #1817 immunity flag.

## Problem

Group D of #2381 left the Spray Pollen family and Bore into Brain (pf2e 8.7.2). Each is a reviewed entry pinned by `descriptionHash` and action cost.

## Design

1. **Snapdrake Spray Pollen** (Snapdrake DC 25 basic Reflex, Marshy Snapdrake DC 25 not basic, Elite Mutant Cryptid Snapdrake DC 28 basic; 2 actions). A 40-foot cone; a creature that fails the Reflex save is exposed to the snapdrake's pollen; the snapdrake can't use it again for 1d6 rounds. No text lists damage, so "basic" changes nothing: a failure or critical failure exposes, a success or critical success does not. Two new reviewed affliction entries, Snapdrake Pollen and Marshy Snapdrake Pollen (Fortitude DC 25, maximum duration 8 rounds): stage 1, 1d6 poison and Dazzled 1 for 1 round; stage 2, 1d6 poison, Dazzled 1 and Sickened 1 for 2 rounds; stage 3, 2d6 poison, Confused and Sickened 1 for 2 rounds. The Elite Mutant Cryptid Snapdrake's own affliction text is read at plan time and an entry added if its DC differs. The AI uses `bestConeFacing` and waits out the recharge.
2. **Yellow Musk Creeper Spray Pollen** (Will DC 20, 2 actions). A 30-foot line or a 15-foot cone, whichever the AI finds catches more enemies. A creature that succeeds at any save is immune for 24 hours (#1817). A failure makes it Fascinated: it spends each action moving toward the creeper as expediently as possible while avoiding obvious dangers (the compulsion seam), staying still and not acting if adjacent; a hostile action against it or its allies ends the effect; at the end of each of its turns it may save again and a success ends it. A critical failure is the same, but a hostile action does not end it.
3. **Bore into Brain** (Yellow Musk Creeper, 3 actions, Fortitude DC 18). Requires a Small, Medium or Large humanoid within the creeper's reach that is Unconscious, willing, or Fascinated by Spray Pollen. A failure gives Stupefied 1 (Stupefied 2 on a critical failure); further failed saves increase the stupefied value; at Stupefied 5 the creature becomes a yellow musk thrall (a card note and a GM whisper; the module cannot replace a creature). It does not end the fascination.
4. **Left out.** Other pollen-style abilities and Fascinated sources.
5. **Display.** The cards name the cone or line, the save, the affliction stage or the fascination and the thrall note.

## Owner-review points

Reading a "basic" Reflex save with no damage as pass or fail is this spec's call. Turning a creature into a thrall is a GM note, not an automated change.

## Testing

Snapdrake: a failure or critical failure exposes and a success does not; the recharge holds; the affliction stages follow the text's damage, conditions and durations. Creeper: line or cone chosen; a success grants 24-hour immunity; a failure compels movement toward the creeper and an adjacent creature does not act; a hostile action ends it on a failure but not on a critical failure; the end-of-turn save ends it on a success. Bore into Brain: the requirement and size rules; Stupefied rises by failures; fascination is not ended; Stupefied 5 posts the thrall note. A changed text disables its entry. Fixtures carry the live shape of the affliction marker, effect items and targets as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
