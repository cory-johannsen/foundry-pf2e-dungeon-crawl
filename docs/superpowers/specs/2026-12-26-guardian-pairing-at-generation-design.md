# Generated encounters pair a guardian with a host or ward (#2012)

Refs #2012, #1673, #2011, #2359, #2360. Date 2026-12-26.

## What exists today

#2011 (`scripts/bond-lifecycle.mjs`) ships the guardians' own Bond with Host and Bond with Ward actions (Chakanaj, Tattoo Guardian, Thorn Guardian). They are offered to the AI for any adjacent willing ally, and for a player character only when the GM sets the `guardianWard` flag. Interpose (#1673) needs the bond record (`scripts/bond.mjs`: `{ hostTokenId, state }`). So a generated guardian can bond in play, but nothing pairs it at generation:

- it starts with no bond record, so Interpose is not offered until the guardian happens to be adjacent to an ally on its turn and spends an action to bond;
- a guardian generated with no ally nearby is never paired.

The rules text says nothing about encounter generation, so the pairing is a module design call (flagged below).

## Design

1. **Pair at spawn, in a new leaf `scripts/guardian-pairing.mjs`.** When a generated encounter places a Chakanaj, Tattoo Guardian or Thorn Guardian (matched by the reviewed bond table, `bondEntryFor`), the leaf picks a host or ward and starts the guardian bonded to it. A guardian that already has a bond record is left alone.
2. **The choice:** the nearest placed creature of the same generated group that is an ally of the guardian, is not itself a bonded guardian and is not a player character. Ties go to the higher level, then the name. A player character is never chosen, since the GM-marked `guardianWard` flag is the only way a PC becomes a host. If nothing qualifies the guardian stays unbonded and the GM-set record keeps working.
3. **The pairing goes through the existing `performBond`**, the code path a combat use takes, with no action spent: the guardian is hidden on the host's square, Share Life is stashed and the record is written. Interpose, Peel Away and Fly Free are then offered by the existing rules; no second way to build the record is added.
4. **My call (flagged for the owner):** the guardian starts bonded rather than "free next to its ward". A free record would block Bond with Ward (`if (bond) return []`), and Chakanaj's Interpose needs the bonded state anyway.
5. **A chat line** for the GM: "Tattoo Guardian starts bonded to Goblin Warrior."
6. **XP and the encounter budget are unaffected**: the guardian is still rolled and counted as its own creature.

## Plan Task 1

Find where a generated roster becomes placed tokens, and confirm `performBond` runs with no combat yet (it may need an injected combat-free `deps` form).

## Left out

Pairing for a hand-built encounter (the GM already sets the record) and pairing with a player character.

## Tests (live-shaped)

An unlinked Tattoo Guardian placed with two allies and a player character:

- it pairs with the nearest ally, not the PC;
- a tie goes to the higher level;
- a lone guardian stays unbonded;
- a guardian that already has a record is untouched;
- the record, hidden token and Share Life state match a combat Bond;
- Interpose is offered afterward.

## Architecture impact

New leaf `scripts/guardian-pairing.mjs` with one call-through from the encounter placement code. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
