# Compel Condemned, Luring Cry and False Foe (#2765)

Refs #2765, #2381, #1613, #1574. Builds on #2381's compulsion seam (`compelledCandidates`) and group C extension machinery (`docs/superpowers/specs/2026-12-13-ongoing-effects-design.md`), the #1817 immunity flag and the creature event log (`scripts/creature-events.mjs`, `usedAbilityRecently`).

## Problem

Group D of #2381 left three compulsion abilities (pf2e 8.7.2). Each is a reviewed entry pinned by `descriptionHash` and action cost.

## Design

1. **Compel Condemned** (Catrina DC 22, Yianyin DC 25; 1 action; a creature within 30 ft, telepathic). Success: unaffected and immune for 24 hours. Failure: the creature spends each action moving as close to the caster as it can while avoiding obvious dangers, and stays still and does not act when adjacent; it lasts 1 round and a reuse on a later round extends it by 1 round for every affected creature (the group C extension). Any damage ends it and grants the 24-hour immunity. A critical failure is the same but damage does not end it.
2. **Sound Mimicry** (Leucrotta and Graul, 1 action), the requirement behind Luring Cry. The creature rolls Deception against each listener's Will DC; a listener whose DC is beaten is deceived. The Leucrotta's +4 (listened to the creature for 10 minutes in the last 24 hours) is a GM toggle on the card, as the module does not track listening. The deceived creatures are stored as a short-lived record (caster, round, list) read only by Luring Cry and ended by the caster's next action. Voice-based abilities and spells cannot be duplicated; language limits are a card note.
3. **Luring Cry** (Leucrotta, 2 actions, 60 ft emanation). Requires that the Leucrotta's last action was Sound Mimicry (event log). Each creature in the emanation that was deceived rolls Will DC 19, with a -2 circumstance penalty if the Leucrotta speaks its name (a card toggle). A failure makes it Fascinated and Off-Guard and compelled to move toward the Leucrotta's voice on its turn (the seam). If the Leucrotta attacks, the fascination ends only for the creature attacked. A success grants 24-hour immunity.
4. **False Foe** (Japalisura, 1 action, once per round, one adjacent creature). The Japalisura rolls Deception against the target's Perception DC. Critical success: for 1 minute the target believes a creature of the Japalisura's choice is its mortal foe and spends all its actions to reach and attack it; at the end of each of its turns it may roll Will DC 32 to end the effect. Success: as a critical success but it ends at the end of the creature's first turn with no save. Failure: the target is immune to False Foe for 1 day. A critical failure has no listed effect and applies none. The module picks the chosen creature (the target's best enemy that is not the Japalisura). The seam gains an attack-this-creature variant for this ability: the target moves to reach the chosen creature and attacks it with its best Strike. A player character's turn is a GM whisper, as in #2381.
5. **The AI.** Each entry is offered when its requirement is met, preferring a target not already compelled or immune; Luring Cry only straight after a Sound Mimicry that deceived at least one creature.
6. **Display.** The cards name the save or check, the effect, the end time and the immunity.
7. **Left out.** Other compulsions and charm effects.

## Owner-review points

The module picks the False Foe's chosen creature and, as a card toggle, whether the Leucrotta speaks a name. The 10-minute listening bonus is a GM toggle. A False Foe critical failure applies nothing because the text lists none.

## Testing

Compel Condemned: a failure compels movement, an adjacent creature does not act, a reuse extends by 1 round, damage ends it and grants immunity unless the save was a critical failure, a success grants immunity. Sound Mimicry: deceived listeners recorded, an unbeaten DC not. Luring Cry: offered only after a Sound Mimicry that deceived someone; only deceived creatures roll; a failure applies Fascinated and Off-Guard and compels movement; an attack ends the fascination for the attacked creature only. False Foe: a critical success lasts 1 minute with an end-of-turn Will DC 32 save, a success ends at the end of the first turn, a failure grants 1 day immunity, a critical failure does nothing. A changed text disables its entry. Fixtures carry the live shape of the effect items, the deceived record and the event log as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
