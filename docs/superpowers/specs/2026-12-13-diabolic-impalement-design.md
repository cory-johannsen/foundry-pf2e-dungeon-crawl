# Diabolic Impalement (#2213)

Refs #2213, stays open as the tracker. Left out of #1863 (`docs/superpowers/specs/2026-12-12-impaling-charge-carry-design.md`).

**Builds on:** #1385's carry (`scripts/npc-carry.mjs`, `data/npc-carry-abilities.json`, the grab record, `settleCarry`, `clearGrab`, `clearGrabsInvolving`), #1863's `impale` block and `recordGrab(..., { impaled: true })` in `scripts/dungeon-strike-riders.mjs`, and #1862's damage rider.

## Problem

Diabolic Archdragon and its spellcaster variant (level 23, 1 action; attack, unholy): "Requirements: the dragon has a creature Grabbed or Restrained in its claw and doesn't already have a creature impaled. Effect: the dragon attempts an Athletics check against the creature's Fortitude DC. On a success, the dragon drives the creature through the bony protrusion on their chest, dealing 7d10 piercing damage (doubled on a critical success). The creature is grabbed while on the protrusion and can attempt to Escape as normal. The dragon's claws become free to Grab other creatures, and the dragon doesn't need to use additional actions to keep the impaled creature grabbed. If the dragon moves, they bring the grabbed creature along with them. An impaled creature takes 2d10 spirit damage at the end of each of its turns." The existing impale triggers fire on a Strike hit; this one is an action with an Athletics check against the target's Fortitude DC, needs a prior grab, and adds ongoing damage.

## Approaches

1. **A new `athleticsCheck` trigger kind on the existing `impale` block, converting the existing grab record in place (chosen).** Reuses the carry, Escape and cleanup handling.
2. A separate impale state outside the grab record. Duplicates carry and Escape handling. Rejected.

## Design

1. **The entry.** A reviewed carry-table entry pinned by name and description hash for the Diabolic Archdragon and its spellcaster variant. The `impale` block gains the trigger kind `athleticsCheck`, validated by `validateCarryTable`.
2. **The gate.** The dragon holds a grab record on a creature that is Grabbed or Restrained, whose `limb` is a claw, and no grab record on that dragon is marked `impaled`. The AI is offered one option per qualifying held creature.
3. **The result.** An Athletics check against the target's Fortitude DC. A success deals 7d10 piercing damage, doubled on a critical success, through the existing damage-rider path (#1862). The grab record converts in place: its limb field is cleared (the claw is free), it is marked `impaled`, and the carry block moves the creature whenever the dragon moves. A failure changes nothing; a critical failure is a note only.
4. **Ongoing damage.** While a record is `impaled` the creature takes 2d10 spirit damage at the end of each of its turns, with no save. It stops when the record is cleared by Escape, defeat or release.
5. **Escape and cleanup.** The normal Escape with the dragon's Athletics DC, as the existing impale rows use; `clearGrab`, `clearGrabsInvolving` and `settleCarry` are unchanged.
6. **Left out.** A second impaled creature (the text blocks it) and the other impaling creatures, which #1863 already handles.

## Owner-review points

"In its claw" reads the grab record's limb, so a creature grabbed without a recorded limb does not qualify. The 2d10 spirit damage is a new turn-end hook; the plan checks it does not double up with other turn-end riders.

## Testing

The table validates with an `athleticsCheck` trigger and rejects a malformed one; the entry is offered only with a qualifying claw-held creature and no impaled creature; a success converts the record (claw freed, `impaled` set) and deals 7d10 piercing, doubled on a critical success; a failure changes nothing; the creature moves with the dragon; Escape and defeat clear it; the end-of-turn spirit damage applies once per turn and stops when the record clears; a changed text disables the entry. Fixtures carry the live shape of the grab record, flags and conditions as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
