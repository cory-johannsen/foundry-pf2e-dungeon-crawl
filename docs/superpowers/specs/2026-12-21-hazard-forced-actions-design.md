# Hazard capability G: forced actions and Dance of Death (#3450)

Refs #3450, #3251, #3028, #3480, #2311. Builds on capabilities A and B (#3390). Date 2026-12-21.

## What the pack says (pf2e 8.7.2, Dance of Death, level 16)

- **Prelude (reaction):** trigger, a creature approaches within 30 feet of the orchestra. Each creature that can hear it makes a Will DC 41 save. Critical success: unaffected. Success: Off-Guard and cannot use reactions, and must spend 1 of its actions each round dancing. Failure: as success but 2 actions. Critical failure: 3 actions. Then the haunt rolls initiative. "Dancing is a move action that allows the creature to Stride up to half its Speed."
- **Routine (1 action):** each round every creature that can hear it makes a Will DC 37 save, which changes its dancing count: critical success decreases it by 1, success no change, failure increases it by 1, critical failure by 2. If that would make the creature spend more actions dancing than it can use on its turn, it takes 10d6 damage (double on a critical failure).
- **Disabling:** Frighten the Orchestra (Intimidation DC 42, three successes) and Disrupt Compulsion (Performance DC 40, twice) stay with the GM.

The hazard reaction table has `entersRoom` and a `degreeSave` resolve kind, but no positional "within 30 feet" trigger, no per-creature forced-action state and no way to spend a creature's actions for it. The module already has a hearing check (the Deafened read, with #3480's troop rule) and `markReactionUsed`.

## Design (owner approved 2026-12-21)

1. **A per-creature `dancing` record** (flag `forcedActions`: `{ source: hazardTokenId, count, kind: "stride", fraction: 0.5 }`), floor 0. New `scripts/forced-actions.mjs` owns reading, changing and clearing it.
2. **What a forced action does.**
   - **AI creature:** at the start of its turn, `count` of its actions are spent first, each a Stride of up to half its Speed toward the nearest foe (the heuristic's approach; the destination is a specifier call, since the text lets the creature choose). If `count` is more than the actions it can use that turn (3, fewer when slowed or stunned), it takes the 10d6 damage described in the routine instead.
   - **Player character:** the card shows "Dancing: N actions this round" and the GM applies it, since the module cannot spend a player's actions. The damage check still applies automatically.
3. **The Prelude** is a new `approachesWithin` hazard trigger kind (30 feet, checked when a token settles, the existing settle-debounce pattern), resolved by `degreeSave`: the count by degree, and Off-Guard plus "cannot use reactions" (`markReactionUsed`) on success or worse. Gated on hearing (Deafened, with the troop rule).
4. **The routine row.** One `save` step at `hazardArea`, Will DC 37, `degrees` setting the count change rather than a damage multiplier; afterwards any creature whose count exceeds its available actions takes 10d6 (double on a critical failure of that save), reusing capability B. Hash-pinned.
5. **The end.** The record clears when the hazard is disabled or destroyed, or at combat end. Off-Guard and "cannot use reactions" ride the same record.
6. **Disable checks stay with the GM**, recorded in the reviewer note. The Dance of Death audit row flips to modelled.

## Tests (live-shaped)

A live hazard actor (`type: "hazard"`, `isComplex`) and NPC and character tokens:

- The Prelude by degree gives 0, 1, 2 or 3 actions and Off-Guard.
- A Deafened creature is not affected.
- The routine adjusts the count by degree, with a floor of 0.
- A count above the available actions deals 10d6.
- An AI creature spends its dancing actions as half-speed Strides.
- A PC gets only the card.
- A changed text disables the row.

## Architecture impact

New `scripts/forced-actions.mjs`, imported by the AI turn code (the candidate builder in `combat-leaves*.mjs`) and `scripts/hazard-turn.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
