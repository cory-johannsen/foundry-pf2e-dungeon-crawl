# A generic Escape candidate for grabbed creatures (#2968)

Refs #2968, #2959, #2382, #1917, #1574. Builds on `executeEscapeMist` and `escapeRuneCandidates` (`scripts/area-move.mjs`), `swallowEscapeCandidates` and `executeSwallowEscape` (`scripts/combat-leaves-3.mjs`, `scripts/combat-leaves-4.mjs`), the grab store (`scripts/dungeon-strike-riders.mjs`) and #1917's release helper (`docs/superpowers/specs/2026-12-19-grab-second-creature-design.md`).

## Problem

Escape (pf2e 8.7.2): "You attempt to escape from being Grabbed, Immobilized, or Restrained. Choose one creature, object, spell effect, hazard, or other impediment imposing any of those conditions on you. Attempt a check using your unarmed attack modifier against the DC of the effect. This is typically the Athletics DC of a creature grabbing you ... You can attempt an Acrobatics or Athletics check instead of using your attack modifier if you choose (but this action still has the attack trait). Critical success: you get free and remove the grabbed, immobilized, and restrained conditions imposed by your chosen target; you can then Stride up to 5 feet. Success: you get free and remove those conditions. Critical failure: you don't get free, and you can't attempt to Escape again until your next turn."

The only AI Escape builders are mist, rune, web, swallow and the ended-by Interact. A creature Grabbed, Restrained or Immobilized by an ordinary grab is never offered Escape. `swallowEscapeCandidates` excludes any actor with a player owner (the GM adjudicates a player's Escape).

## Design

1. **A candidate per known holder.** For an AI-controlled creature that is Grabbed, Restrained or Immobilized by a recorded hold, the module offers `escapeGrab` (1 action) once per holding grabber. The DC is the hold's `escapeDc` when it has one, else the grabber's Athletics DC (`10 + modifier`, read from its actor). AI-controlled party characters get it too; an actor with a player owner gets none, as in the swallow gate. With several holders the AI picks, preferring the lowest DC.
2. **Success.** It reuses `executeEscapeMist`'s roll (the better of Athletics and Acrobatics) and its `free` callback calls #1917's release helper for that one holder, which removes the hold and, if no other grabber still holds the creature, the Grabbed or Restrained condition the grab applied. A creature held by two grabbers stays held by the other, matching "conditions imposed by your chosen target". An Immobilized that came from the Grabbed condition goes with it.
3. **Attack trait.** Escape has the attack trait, so the roll takes the creature's current multiple attack penalty and the action adds one, through the per-turn bookkeeping the Strike path uses. The older mist, rune and swallow builders do not, and are left as they are.
4. **Critical failure.** The creature cannot Escape again until its next turn: the per-turn state records it and the candidate is not offered again that turn.
5. **Which holds are covered.** Only holds with a recorded grabber. A Restrained or Immobilized from a spell or an unrecorded source has no known DC, so no Escape is offered (it fails closed); mist, rune, web, swallow and ended-by keep their own builders, and a creature with both a grab and a web gets a candidate from each. The reporter can ticket specific spell effects if wanted.
6. **Left out.** The free 5-foot Stride on a critical success (a card note) and player-owned characters. (The unarmed attack modifier and the cross-Escape critical-failure bar were left out here at first and are now in; see 8 and 9.)
7. **Display.** "<creature> tries to Escape <grabber> (<skill> vs DC <n>)" and the result.

8. **The unarmed attack modifier (dispatcher ruling, rule text as written).** Escape "attempt[s] a check using your unarmed attack modifier ... You can attempt an Acrobatics or Athletics check instead". Every Escape therefore rolls the best of the creature's best unarmed Strike, Acrobatics and Athletics, inside the shared `executeEscapeMist` so the mist, rune, web, swallow, attach and grab Escapes all use it. The unarmed Strike is chosen as pf2e 8.7.2's own `unarmedStrikeWithHighestModifier` does: for a character a `system.actions` strike whose `weaponTraits` include `unarmed`; for an npc a strike whose `item.category` is `unarmed`; the highest `totalModifier`. The live roll is the strike's `variants[0].roll`, graded against the DC (with the creature's multiple attack penalty on the grab Escape). An npc's `melee` items have no `category`, so, as in pf2e itself, they are not unarmed Strikes here.
9. **A critical failure bars every Escape (dispatcher ruling, rule text as written).** "You can't attempt to Escape again until your next turn." The bar is a Combat flag (`escape-block.mjs`), recorded by the shared `executeEscapeMist` hook (`deps.blockEscape`) for the mist, rune, web, swallow, attach and grab Escapes alike, and `computeHeldEscapeEntries` offers none of the `escape*` entries to a barred creature that round. An Interact toward an ended-by effect is not an Escape and stays offered.

## Owner-review points

None: the two rule-text differences first listed here are now implemented as written. The older Escape builders still ignore the multiple attack penalty; the grab Escape does not.

## Testing

A grabbed NPC, an AI-controlled character and a Restrained creature each get a candidate per holder; a held player-owned character, an unrecorded Immobilized and a creature with no hold get none. The DC is the entry's `escapeDc` or the grabber's Athletics DC. A success releases only the chosen holder; a creature with two holders stays held by the other; a critical success adds only the card note. The roll takes the multiple attack penalty and the action adds one; a critical failure stops further Escapes that turn. The existing builders keep their candidates. Fixtures carry the live shape of the grab record (the `targets` list, `escapeDc`) and an NPC's and a character's skills (`skills.athletics.dc`) as well as the compendium shape, for both actor types.

## Architecture impact

New modules `scripts/escape-grab.mjs`, `scripts/escape-block.mjs` and `scripts/unarmed-escape.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` changes: a world reload after the update.
