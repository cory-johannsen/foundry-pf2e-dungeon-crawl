# Imprison Foe: the full rules (#1855)

Refs #1855, stays open as the tracker. Follow-up from #1118 (owner decision recorded there: Imprison Foe approved as an approximate entry). Each approximation is a gap to close; source of truth is the feat text in pf2e 8.7.2 (Archfiend archetype, level 18, 1 action, mythic and teleportation traits).

**Builds on:** #1118's `IMPRISON_FOE_PARAMS` (`scripts/feat-action-overrides.mjs`), its marker effect (`sequenceApproximateDeps`, `handleRemovedFromPlayMarkerDeleted`, `restoreFromPlay` in `scripts/dungeon-combat.mjs`), #1688's event log (`scripts/creature-events.mjs`, `docs/superpowers/specs/2026-12-10-creature-event-log-design.md`) and the sequence executor (`scripts/feat-action-sequences.mjs`).

## The three approximations, and what the text says

1. No repeat Will save. The text: "At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration it is imprisoned by 1 round or end it entirely on a critical success."
2. The imprisoned creature's turns are not skipped. The creature stays in the initiative order and its turns still come up, but it "is unable to leave or damage the cell", so its actions have no effect on the scene.
3. "Last action dealt damage" counts only a damaging Strike. The text: "Your last action dealt damage to a creature" (any action). The return rule is also unmodeled: "the target returns to the space it occupied when it was imprisoned, or to the nearest space if the original is now filled".

## Approaches

1. **Skip the turn automatically and run the end-of-turn save in its place (chosen).**
2. Leave the turns to the GM and post a reminder card with the save. Keeps the table in control, but it is the gap the ticket asks to close, and a forgotten skip lets an imprisoned creature act. Rejected.

## Design

1. **Requirement.** `lastActionDealtDamage` reads the event log: the user's last action, of any kind (Strike, spell, ability), damaged the chosen target. A log that is missing or unreadable fails closed.
2. **The marker.** The "removed from play" marker effect also stores the Will DC (the higher of class DC and spell DC, resolved when the feat is used) and the imprisoner's id, besides the token UUID it already stores. A failure or critical failure applies the 1-minute marker as today.
3. **The turn.** When an imprisoned combatant's turn comes up, the module does not wait for a player or the AI. It runs the end-of-turn Will save with the existing save executor and the stored DC (so PC and NPC targets alike), posts one chat card with the roll and result, applies the outcome to the marker and advances the turn. Success reduces the marker's remaining duration by 6 seconds (one round), and the marker ends at zero or less. Critical success deletes the marker, so the token returns. Failure changes nothing. The GM can delete the marker by hand at any time.
4. **The return.** When the marker ends (duration, a successful save, or deletion) the token returns to the space it occupied when it was imprisoned, or to the nearest free space if another creature now stands there, using the module's existing free-square placement. A target with no recorded space returns in place with a GM note.
5. **The critical failure.** "Stunned for the first round it is imprisoned" has no observable effect: the creature's turns are skipped and it returns unstunned. This is a deliberate no-op recorded here, not a gap, and the GM note says so.
6. **What stays.** The Mythic Point spend and refund, the 24-hour immunity whatever the result, and the existing degrees (critical success unaffected, success Stunned 2). `verifiedText` is extended with the sentence about the end-of-turn save so a changed feat text disables the entry.

## Testing

A damaging spell or ability counts as the last action and a non-damaging one does not; the target must be one the action damaged; a save success shortens the marker by 6 seconds, a critical success ends it and a failure changes nothing, using the DC stored on the marker; an imprisoned combatant's turn is skipped and the card is posted once per turn; the token returns to its space or the nearest free space when occupied, and a GM-deleted marker also returns it; the extended text pin passes and a changed text disables the entry; the audit fixture.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
