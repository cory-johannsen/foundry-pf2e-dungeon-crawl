# Impaling Charge carry variants (#1863)

Refs #1863, stays open as the tracker. Deferred from #1385 (carry mechanism).

**Builds on:** #1385's carry (`scripts/npc-carry.mjs`, `data/npc-carry-abilities.json`, the carry block on the grab record, `settleCarry` and `clearGrab` in `scripts/dungeon-strike-riders.mjs`) and #1862's rider block (`docs/superpowers/specs/2026-12-12-rough-rampage-carry-rider-design.md`). Texts are from pf2e 8.7.2.

## The abilities

- **Horned dragons** (Horned Dragon in young, adult and ancient forms and spellcaster variants, Horned Archdragon, Weak Xurgimoth, Ulugurnix, Zauglagaul) and **Athervox** (same wording, pronouns changed): "Requirements The dragon doesn't have a creature impaled on their horn. The dragon attempts to gore a foe. They Stride, then attempt a horn Strike. On a hit, the target becomes impaled on the dragon's horn. The creature is Grabbed while on the horn (and can attempt to Escape as normal). The dragon doesn't need to use additional actions to keep the impaled creature grabbed. If the dragon moves, they bring the grabbed creature along with them."
- **Cuetzmonquali:** the same, but "the DC to [Escape] is 40, rather than Cuetzmonquali's Athletics DC. If Cuetzmonquali critically hit the creature to impale it, that creature is Restrained for 1 round, in addition to being grabbed and impaled as per a success."
- **Pagulin, Tail Impalement:** "A creature hit by a pagulin's tail becomes impaled on one of the tail's spikes. The creature becomes Grabbed. If the pagulin moves, it brings the grabbed creature along with it... Large and larger creatures are immune."
- **Diabolic Impalement** (Diabolic Archdragon): needs a prior Grab or Restrain, an Athletics check against Fortitude DC, 7d10 piercing doubled on a critical success, and ongoing damage while impaled.
- Already handled and out of scope: the narwhal's Impaling Charge (#1038, a timed grab) and the Karkadann's persistent bleed.

## Finding

#1385's carry already brings a Grabbed creature along when the carrier moves, but an impaled creature must also stay Grabbed without the carrier's actions, with the normal Escape (or a fixed DC), and block a second impale. The carry table lists these rows as excluded "impale (#1863)".

## Approaches

1. **An `impale` block on the carry row and an `impaled` flag on the grab record (chosen).** It reuses the carry and Escape handling #1385 built on the grab record.
2. A separate impale state outside the grab record. Cleaner in the abstract, but it duplicates the carry and Escape handling. Rejected.

## Design

1. **The `impale` block.** A carry-table row gains an optional `impale` block, validated by `validateCarryTable`: `{ escapeDC: null | number, criticalRestrainedRounds: null | number }`. An impale row is an action that Strides and then makes a melee Strike with the creature's horn (or tail), reusing the existing Stride-and-Strike plan.
2. **The state.** On a hit the target becomes Grabbed and the grab record is marked `impaled`. The carry block then moves the target whenever the carrier moves, and the grab does not depend on the carrier's actions continuing.
3. **The gate.** "Doesn't have a creature impaled" is the existing grab gate plus one condition: no grab record on that carrier is marked `impaled`.
4. **Escape.** The normal Escape, using the row's fixed `escapeDC` when set (Cuetzmonquali's 40) and the carrier's Athletics DC otherwise. A critical hit also applies Restrained for `criticalRestrainedRounds` (1 round for Cuetzmonquali) on top of Grabbed and impaled.
5. **Cleanup.** An impaled grab ends through the existing hooks: Escape, defeat or release run `clearGrab` and `clearGrabsInvolving`, and `settleCarry` restores elevation and removes module-applied Encumbered.
6. **Rows modelled,** each pinned by `descriptionHash`: the horned dragon text; Athervox's text; Cuetzmonquali's text; the Pagulin's Tail Impalement (any tail hit impales; Large and larger creatures are immune, checked by size).
7. **Left out, ticketed.** Diabolic Impalement needs the #1862 damage rider plus an ongoing-damage rider: one follow-up ticket.

## Testing

The table validates with an impale block and rejects a malformed one; each row is offered only with no impaled creature; a hit makes the target Grabbed and marks the record impaled; a miss does nothing; the target moves with the carrier at its carry speed; Escape uses the fixed DC for Cuetzmonquali and the Athletics DC otherwise; a critical hit adds Restrained for 1 round; a Pagulin hit on a Large target does nothing; the impale ends on Escape, defeat and release and restores elevation; the carry-slice fixture's excluded list loses the rows now modelled. After merge the ticket goes to `verification`: a live horned dragon with a PC, one Impaling Charge, then a move.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
