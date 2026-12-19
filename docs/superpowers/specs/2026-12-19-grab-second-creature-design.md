# Grabbing a second creature, and releasing the first properly (#1917)

Refs #1917, #1907, #1865, #2805, #1574. Builds on the grab store (`storeGrab`, `recordGrab`, `clearGrab`, `clearGrabsInvolving`, `settleCarry` in `scripts/dungeon-strike-riders.mjs`) and `docs/superpowers/specs/2026-12-12-multi-target-grab-and-army-haul-away-design.md` (#1865's list-of-captives store).

## Problem

Texts (glossary, pf2e 8.7.2):

- **Grab:** "Requirements: the monster's last action was a successful Strike that lists Grab in its damage entry, or the monster has a creature Grabbed or Restrained. Effect: if used after a Strike, the monster attempts to Grapple the creature using the body part it attacked with. The monster can instead use Grab and choose one creature it's grabbing or restraining with an appendage that has Grab to automatically extend that condition to the end of the monster's next turn."
- **Constrict:** "The monster deals the listed damage to any number of creatures Grabbed or Restrained by it."

Nothing says grabbing a different creature releases the first; the rules tie each hold to an appendage and Constrict assumes several captives. The store already holds a list of captives per grabber (#1865), but `single: true`, the default, replaces the record with the new creature. The old captive then keeps Grabbed with no record, so its Escape and release paths find no grabber.

## Design

1. **A hold belongs to a limb.** A Grab rider's record stores the limb (the Strike that made the grab). A Grab with a free limb adds an entry and keeps the other captives. A Grab with a limb that already holds a different creature releases that creature (one body part holds one creature). A grab from the Grapple action has no limb: those holds replace each other, one at a time, as today.
2. **A release helper.** One helper ends a hold completely: it removes the entry and settles the carry block (`settleCarry`); and it removes the condition the grab applied from the captive only if no other grabber's record still holds it. Each entry now records which condition the grab applied (`grabbed` or `restrained`, written by every `recordGrab` caller). Off-Guard and Immobilized go with the native condition.
3. **Callers.** The `single: true` replacement path uses the helper for the creature it replaces; impaled holds (#2213) are still kept, as today. `clearGrab` and `clearGrabsInvolving` also call the helper, so a defeated grabber releases its captives' conditions. This is the seam #2805 ("the condition stays on the victim when the grabber dies") needs; its spec reuses the helper.
4. **Extending a grab.** Using Grab on a creature already held refreshes that entry's round and keeps its carry block, as today.
5. **The AI.** The Grab Strike candidates say "releases <captive>" when the limb is occupied, and the AI prefers a free Grab limb so it never drops a captive by accident.
6. **Left out.** Hand counting for the Grapple action (a character with two free hands could hold two creatures): the module does not track hands. The reporter can ticket it if wanted.

## Owner-review points

One limb holds one creature (the text says a grab uses "the body part it attacked with", read as exclusive; not stated outright). Grapple-action holds stay one at a time because the module does not track free hands.

## Testing

A second grab with a free limb adds an entry and both captives stay Grabbed; a second grab with the same limb removes the old record and its condition; a captive held by another grabber keeps its condition; a Restrained captive loses Restrained; an impaled captive is never dropped by another grab; a defeated grabber releases every captive's condition; Constrict still reads the list. Tests go through the real `storeGrab` path on live-shaped records. Fixtures carry the live shape of the grab record (the `targets` list, `limb`, the new `condition`) and the actor's conditions (a `grabbed` item with its value) as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes: a world reload after the update.
