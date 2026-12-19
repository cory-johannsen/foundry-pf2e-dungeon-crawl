# Requirements gates for Hydraulic Asphyxiation, Smother and Extract Memory (#1350)

Refs #1350, #987, #2944, #1684, #1574. Builds on #2944's `helplessTargetInReach` gate (`scripts/npc-helpless-target.mjs`, `npcSelfRequirementHolds` in `scripts/combat-leaves-3.mjs`), #2371's Smothering Grasp entries (`data/npc-grab-save-abilities.json`, `scripts/smothering-grasp.mjs`, `requires: "heldGrabbedOrRestrained"`), the submerged Regions (`scripts/submerged-regions.mjs`, #1201) and the Remaining Air counter (#1095).

## Problem

Three abilities are never offered because of a Requirements gate (pf2e 8.7.2):

- **Smother** (Omox, 1 action): "Requirements: the omox has a creature Grabbed or Restrained. The creature must succeed at a Fortitude save (DC 32) or it becomes Blinded and must hold its breath or begin suffocating. These effects last as long as the omox has the creature grabbed or restrained."
- **Hydraulic Asphyxiation** (Merfolk Wavecaller, 1 action): "Requirements: the target is fully submerged in water, within 30 feet of the merfolk wavecaller, and holding its breath. The target must succeed at a Fortitude save (DC 18) or become Immobilized for 1 round and immediately lose 1d4 rounds' worth of air (or twice that on a critical failure)."
- **Extract Memory** (Nymolus, 3 actions): "Requirements: the target creature must be Grabbed, Paralyzed, Restrained, Unconscious, or willing. The nymolus extracts up to 10 minutes of an adjacent creature's memory. The target rolls Will DC 27. Critical success: unaffected. Success: it loses the memory. Failure: it loses the memory and is Confused for 1 minute. Critical failure: as failure, but the creature can only roll to end this condition if it takes damage from the nymolus themself or if counteracted by an effect of at least 13th level or 7th rank."

## Design

1. **Smother.** The same mechanism as #2371's Smothering Grasp (Fortitude, Blinded, hold breath, ending when the hold ends): one more reviewed entry in the grab-save table pinned by its own `descriptionHash`, `requires: "heldGrabbedOrRestrained"`, DC 32. No new gate case; offered only against a creature this omox holds, narrower than #2944's "any helpless opponent in reach".
2. **Extract Memory.** The gate is #2944's `helplessTargetInReach` with the target adjacent. A willing creature is not supported (the data has no willing signal), so a willing ally or party member is withheld. The reviewed entry rolls Will DC 27: success, the memory loss is a card note (the module cannot remove memories); failure, Confused for 1 minute plus the note; critical failure, as failure, with the restriction on rolling to end the condition as a card note (the module's Confused has no roll to end).
3. **Hydraulic Asphyxiation.** A new gate case `submergedBreathHolderInRange`: an opponent within 30 feet that is in a submerged Region (`submergedAt`, at the token's centre) and holding its breath (it carries the `Remaining Air` effect). Fortitude DC 18; a failure makes it Immobilized for 1 round and reduces its Remaining Air by 1d4 rounds, rolled when used (doubled on a critical failure). If that takes the air to 0 the existing #1201 suffocation rules apply.
4. **Mapping.** Each ability gets a hash-pinned entry naming its gate case, so the Requirements text is mapped by review and never guessed; a changed text disables it.
5. **The AI.** Each entry is offered when its gate holds, preferring a target not already Immobilized or Confused by the same ability.
6. **Display.** The cards name the save, the effect and the air lost or the memory note.
7. **Left out.** Willing creatures for Extract Memory; any other Requirements-gated ability.

## Owner-review points

Willing creatures for Extract Memory are left out (recommended: a willing ally is not a tactical target for an AI nymolus and a willing player character is a GM call); supporting them needs a willing signal in the data, a separate ticket. The memory loss and the critical-failure restriction are card notes, not modelled.

## Testing

Smother offered only against a creature this omox holds Grabbed or Restrained; a Fortitude failure applies Blinded and the held breath while the hold lasts. Extract Memory offered only against an adjacent Grabbed, Paralyzed, Restrained or Unconscious opponent and not a willing ally; failure applies Confused for 1 minute. Hydraulic Asphyxiation offered only against a submerged target within 30 ft with Remaining Air; a failure applies Immobilized for 1 round and reduces the air by 1d4 rounds, doubled on a critical failure; a target not holding its breath is never offered. A changed text disables its entry. Fixtures carry the live shape of the Region terrain zones, the Remaining Air effect and the grab record as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
