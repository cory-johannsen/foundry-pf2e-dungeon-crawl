# Create Opening: an offering row and the extra Reactive Strike reaction (#3609)

Refs #3609, #3599, #3356, #1688. Date 2026-12-21.

## What the pack and code say (pf2e 8.7.2; Chelaxian Fighter level 6, Weaponmaster level 8, 1 action)

- **Text:** "Requirements: The [creature]'s last action was a Strike that hit an opponent. Effect: ... create an opening in the required opponent's defenses. That opponent takes a -2 status penalty to their AC against the next Strike made against them before the start of the [creature]'s next turn. While this penalty lasts, the [creature] gains an additional reaction they can only use to make a Reactive Strike against the penalized opponent." The linked item is `Effect: Create Opening`, which #3599 gives its end-on-next-Strike lifecycle. Both creatures have a `Reactive Strike` reaction action.
- **A near twin is already modelled:** Keep Up With Me! (Drill Sergeant) in `data/npc-event-history-abilities.json`, with `requirements: [{ type: "lastActionWas", kind: "strike", success: true }]`, a linked effect UUID and a `rider` of kind `allyEffect`. Create Opening differs in the effect's target (the creature just struck) and the extra reaction.
- **Reactions are one slot per round:** combat flag `reactionUsed[combatantId] = round`; `findReactiveStrikeOpportunities` skips a reactor whose slot is used; `markReactionUsed` spends it. Nothing models an extra reaction.
- **The log supplies the target.** The creature-event log records each Strike's `targetIds` and `outcome` (#1688).

## Design (owner approved 2026-12-21)

1. **The offering row.** A `create-opening` entry in `data/npc-event-history-abilities.json`, hash-pinned to each creature's text (the two texts differ only by the creature's name): `requirements: [{ type: "lastActionWas", kind: "strike", success: true }]`, cost 1, and a new rider kind `lastStrikeTargetEffect`. It applies the linked `Effect: Create Opening` to the opponent that the creature's last Strike hit, through the #3599 creation seam that stamps `endsOnIncomingAttack`. The row leaves the self-ability audit's `strikeRider` "no family" list, with the fixture regenerated.
2. **The extra reaction has no flag of its own.** The effect item on the penalized opponent is the single record: it carries `{ sourceActorId, extraReactionSpent }`, written when applied alongside the #3599 stamp. A reactor "has an extra reaction against X" while X holds a Create Opening effect that reactor applied and `extraReactionSpent` is false. Because the text says "while this penalty lasts", the extra reaction vanishes when the effect ends (the next incoming Strike, or the start of the creature's next turn), with no timer to keep in step.
3. **Where it is honoured.** New `scripts/extra-reaction.mjs` exports `extraReactionAgainst(reactor, mover)` and `spendReactionFor(combat, reactor, mover)`. In `findReactiveStrikeOpportunities` the reaction-unused test becomes "the regular reaction is unused, or `extraReactionAgainst` is true", and the Reactive Strike executor spends through `spendReactionFor`. The extra reaction applies only to `isReactiveStrikeInScope` actions, as the text says, so no other reaction path changes.
4. **Which reaction is spent first (a specifier call).** When both are available, `spendReactionFor` spends the extra one first, so the regular reaction stays free for Shield Block. The text does not rank them, and the rule never costs the creature a reaction it would otherwise have.
5. **Interaction with #3599.** If the Reactive Strike is itself the next Strike against the opponent, it takes the -2 penalty and the effect ends after it, so the extra reaction cannot be used twice.
6. **Scope.** NPC-controlled creatures only (the `agentControlled` gate already in the finder); a player-driven creature's extra reaction is the GM's call, noted on the card.

## Tests (live-shaped)

A Chelaxian Weaponmaster (with its real `Reactive Strike` reaction item) and an opponent, with the event-log shape the module writes:

- The ability is offered after a hit and not after a miss or a non-Strike action.
- The effect lands on the struck opponent, stamped with the creature as source.
- With the regular reaction used, the opponent moving through reach still gives a Reactive Strike; a different opponent does not.
- The extra reaction is spent first, and a second Reactive Strike against that opponent needs the regular one.
- After the effect ends, no extra reaction remains.
- A changed pack text disables the row.

## Architecture impact

New `scripts/extra-reaction.mjs`, imported by `scripts/combat-leaves-3.mjs`; the new rider kind in the event-history executor. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
