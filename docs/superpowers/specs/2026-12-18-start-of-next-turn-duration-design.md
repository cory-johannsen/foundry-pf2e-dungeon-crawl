# "Until the start of its next turn" in the save-override family (#2447)

Refs #2447, #1613, stays open as the tracker. Left out of #1613 batch 1 (PR #2444; plan `docs/superpowers/plans/2026-12-12-save-remainder-batch-1.md`). Texts are from pf2e 8.7.2.

**Builds on:** #915's degree engine, the expiry machinery (`endOfTargetsNextTurn` in `scripts/combat-primitives.mjs`, the `untilRoundTurn` expiry recorded in `scripts/dungeon-combat.mjs`) and the override tables.

## The gap

Override durations are a number of seconds, null, or `untilNextTurn`, which is the end of the target's next turn. `actorNextTurnStart` exists but counts from the acting creature's turn. Blinding Mane (Grisantian Lion, Fortitude DC 29, creatures within 20 feet, hash `1f242daad880bb`) says a success is Blinded "until its next turn begins", a failure is Blinded for 1 minute and a critical failure is permanent.

## Design

1. **A new named duration, `targetNextTurnStart`.** It means the moment the target's next turn begins. The expiry is the target's next turn slot, one slot earlier than `endOfTargetsNextTurn`: next round when the target has already acted this round (or is acting now), this round when its slot is still ahead. It is recorded as the same `untilRoundTurn` expiry, so the existing expiry sweep removes the condition with no new sweep.
2. **Where it is accepted.** Wherever `untilNextTurn` is accepted: the #915 degree engine's condition durations and the override tables' validation. A target not in the combat falls back to the same one-round rule as `endOfTargetsNextTurn`.
3. **Blinding Mane.** One reviewed entry pinned by `descriptionHash`: Blinded until its next turn begins on a success, 1 minute on a failure, permanent on a critical failure, against creatures within 20 feet.
4. **The same form elsewhere.** The pack has more saves with an "until the start of its next turn" outcome: Trip Snare (Takemiru, Off-Guard on a success), Trip Up (Gimmerling 2d10 and Werendegar 3d10 bludgeoning plus Off-Guard on a failure), Wing Flash (Scalliwing, Off-Guard), Web and Web (At Will) (-10-foot circumstance penalty to Speeds on a failure: Anadi Fateweaver, Anadi Lurker, Arrogant Entodemonologist, Weaver of Webs), Anguished Cry (Ghoran Manipulator, -2 circumstance to attacks against it), Arrogant Preen (Loblobi, no reactions on a success) and Disappoint Feaster (Unfulfilling Banquet). These get entries on the same duration only when the plan finds their other parts already modelled, each checked against its real text; any that depend on something unmodelled (a triggering creature, a reaction, an attack penalty against one creature) are left to #1613's remainder.
5. **Display.** The effect's label reads "until its next turn begins".
6. **Left out.** Rows with other unmodelled parts.

## Dependencies

#915 and the expiry machinery (merged).

## Owner-review points

Adding the other rows only when the plan finds them fully modelled is this spec's call.

## Testing

The expiry slot for a target before, after and at the current turn, and one outside combat (including the last slot rolling into the next round); the condition is removed when the target's turn begins and not at its end; Blinding Mane's three degrees; the existing `untilNextTurn` tests stay green. Fixtures carry the live shape of the effect and the `combat.turns` array.

## Architecture impact

None.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
