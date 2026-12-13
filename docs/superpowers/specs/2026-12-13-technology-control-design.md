# Technology Control (#2340)

Refs #2340, #1966, #1762, stays open as the tracker. Left out of #1966 (`docs/superpowers/specs/2026-12-12-catchy-slogan-design.md`). Text is from pf2e 8.7.2 (Synthetic Khismar 5-6 and 7-8; free action, concentrate, frequency once per turn, range 100 feet).

**Builds on:** `scripts/trap-combat.mjs` (`triggerTrap`), the agent candidate and target code, the reviewed-entry tables pinned by `descriptionHash`, and #2664 (hazards rolling initiative; not required).

## Problem

"Synthetic Khismar chooses the target of one technological construct or hazard; if this would cause the technological construct or hazard to attack a creature it would not normally attack, it takes a -2 circumstance penalty to its attack rolls and DCs against that creature." Hazards take no turns here: `triggerTrap(hazardActor, target)` fires when a token moves onto the trap and hits the triggerer. Nothing lets a creature choose a construct's or hazard's target. The pack's `Effect: Technology Control` is a blanket -2 circumstance penalty to all rolls until the start of the creature's next turn, wider than the text ("against that creature").

## Approaches

1. **Constructs and the next trigger of a hazard, with the -2 against the chosen creature only (chosen).** The whole text without waiting on #2664: the hazard half fires only on a trigger.
2. Constructs only. Half the ability. Rejected.
3. Use the pack effect as shipped. Penalizes everything the target rolls. Rejected.

## Design

1. **Two reviewed entries**, one per level, pinned by `descriptionHash`. Offered when Khismar is a combatant and a technological construct or hazard (the `technological` trait read from the actor) is within 100 feet. A free action, once per turn, so it never costs an action.
2. **The choice.** The action carries a target pair: the construct or hazard and the creature to pick. The AI picks a construct or hazard hostile to Khismar, and as the chosen creature an opponent of Khismar within its reach, which is one of the construct's own side, so it is made to attack a creature it would not normally attack and the -2 applies. (The first version of this spec paired it with a creature on Khismar's side, which the construct attacks anyway; corrected after the plan found it.)
3. **A marker, not the pack effect.** The module records the pick as a marker on the construct or hazard actor: the chosen creature, the round and the source. The pack effect is not used.
4. **Constructs.** On its next turn the construct's agent targets the chosen creature with its attacks and DC abilities, if it is in reach, in place of its own choice. When the chosen creature is one the construct would not have picked unprompted (the agent's own choice), or one its side treats as an ally, the construct takes -2 circumstance to attack rolls and DCs against that creature only. If the creature is out of reach or gone, the marker is dropped and nothing changes. A construct already hostile to the creature that would have chosen it anyway takes no penalty (owner-review point).
5. **Hazards.** The pick holds for 1 round. The next time the hazard fires in that round, `triggerTrap` targets the chosen creature instead of the triggerer, with the same -2 when that is a different creature. A hazard that does not fire in that round behaves normally. Hazards still take no turns (#2664).
6. **The penalty.** Applied only against the chosen creature, through the attack and DC computation using the marker, as a circumstance penalty so it does not stack with other circumstance penalties.
7. **Display.** The card names Khismar, the construct or hazard, the chosen creature and the -2, and says when the choice ends.
8. **Left out.** Choosing a target for a routine a hazard performs on its own initiative, which waits for #2664.

## Owner-review points

The AI pairing rule in point 2 (corrected as above) and the "would not normally attack" test in point 4 are this spec's calls. The plan's proxy for that test is "the chosen creature is not among the construct's own opponents". Reading "no penalty when the construct would already have chosen that creature" is for the owner to confirm.

## Testing

Khismar is offered the action with a technological construct in range and not with none, and once per turn. The construct targets the chosen creature on its next turn with -2 against it only; an ally pick gets the penalty and an already-hostile pick does not; an out-of-reach pick drops the marker. A hazard fires at the chosen creature on its next trigger in the round with the -2 when it differs from the triggerer, and normally after the round. The circumstance penalty does not stack. A changed text disables the entry. Fixtures carry the live shape of the traits (Set or Array) and of the marker as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
