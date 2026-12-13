# A Strike that carries a save on a hit (#2379)

Refs #2379, #1613, stays open as the tracker. Left out of #1613 (`docs/superpowers/specs/2026-12-12-save-remainder-umbrella-design.md`, appendix class B). Texts are from pf2e 8.7.2.

**Builds on:** #1345's `postHitSave` (`scripts/npc-move-parse.mjs`, `scripts/npc-move-trailing.mjs` `applyPostHitSave`), the Strike-rider seams, the `ownStrikeHit` reaction trigger (`scripts/npc-reactions.mjs`), the turn state's Strike records (#978) and the save path (the system applies the incapacitation trait when it is passed).

## Problem

Class B of #1613 is 16 abilities whose Strike is followed by a save on a hit with a listed outcome. Only #1345's Daeodon-shaped rule exists; each other text is unmodelled.

## Approaches

One executor driven by a reviewed table, each entry holding the Strike, the trigger, an optional size cap and attack bonus, the save, the outcome by degree and optional extras (chosen). One spec per shape was rejected: each would restate the same save-after-hit executor. Four abilities with special outcomes are left to a follow-up.

## Design

1. **Scope.** 12 of the 16 abilities, with all their creature variants. Each is a reviewed entry in one new table, pinned by `descriptionHash` per distinct text, so each DC variant is its own entry. A changed text disables its entry.
2. **One executor.** An entry holds the Strike (limb or weapon), when the save applies (on a hit, on damage dealt, or on both of two Strikes hitting), an optional size cap, an optional circumstance bonus to the attack, the save and DC, an outcome by degree (conditions with values and durations), an optional bonus damage, an optional immunity and an optional trailing move. It extends #1345's `postHitSave` and the Strike-rider seams. The save runs through the existing save path with the incapacitation trait passed, so the system applies it.
3. **A Strike, then a save with a plain condition** (7). Calculated Blow (melee Strike, +1d8 precision on a hit, Fortitude DC 23 or Clumsy 2 for 1 minute). Concussive Blow (beak Strike, Fortitude DC 30: Stunned 1, Stunned 2 on a critical failure, then it can Fly up to half its Fly Speed through the trailing-move seam). Create Boulder (ranged rock Strike, Reflex DC 26 or Prone). Shadowed Blade (melee Strike, Fortitude DC 19 or Blinded until the end of its next turn). Frightful Strike (the Hamatula's reaction when it hits with a barb Strike, Will DC 27: Frightened 2, Frightened 3 on a critical failure, and 24-hour immunity whatever the result, on the existing `ownStrikeHit` trigger). Exquisite Pain (passive: each melee Strike hit, Fortitude DC 40: Stunned 2, Stunned 4 on a critical failure, 24-hour immunity on a critical success). Stunning Strike (requires a hit on that foe earlier this turn with a weapon Strike, read from the turn's Strike records; a weapon Strike, and on a hit Fortitude DC 34, or 41 for Ulressia, Stunned 1 or Stunned 2 on a critical failure).
4. **Charges** (3 abilities with variants). Daeodon Charge (Stride twice, +2 circumstance to the attack if it moved at least 20 feet, Medium or smaller struck, Reflex or Prone; already modelled by #1345, so it gains only the entries for the DC variants). Ramming Speed (Swim twice, +1 circumstance if it moved at least 20 feet, Large or smaller hit, Fortitude DC 14, 16 or 17 or Slowed 1 for 1 round). Thundering Charge (Stride twice, antler Strike, Medium or smaller damaged, Fortitude DC 17 or 18 or Stunned 1). The move parser's post-hit rule is generalised from Prone to a condition list and from "struck" to "hit" or "damaged" as the text says.
5. **Stunning Flurry** (once per round; two Strikes). Two fist or unarmed Strikes; if both hit the same creature their damage is combined for resistances and weaknesses and the target rolls Fortitude DC 19, 22, 23, 29 or 39 (by variant): Stunned 1, Stunned 3 on a critical failure, with the incapacitation trait. Abbot Tsujon's text differs (unarmed or crying temple bell Strikes; either Strike hitting and dealing damage triggers the save), so it is its own entry.
6. **Aging Strikes** (the Bythos). Two fist Strikes against one target; if both hit, Fortitude DC 37. Success unaffected. Failure: Clumsy 1, Drained 1 and Enfeebled 1, or each raised by 1, cumulatively up to 4. Critical failure: the same by 2. A creature at Clumsy 4, Drained 4 and Enfeebled 4 from it dies of old age. Creatures that do not age are immune, a GM call noted on the card.
7. **The AI.** Each active entry is a candidate when its requirement is met (a charge needs room to move, Stunning Strike needs an earlier hit this turn). Passive and reaction entries run as riders and have no candidate.
8. **Display.** Each card names the Strike, the save, the outcome and any immunity applied.
9. **Left out, filed by the reporter.** Spectral Corruption (a Will save with a Stupefied or spectral thrall outcome), Isolating Lash (Invisible and imperceptible on a failed Will), Shadow Chain (60-foot reach, teleport on a failed Will) and Hat Toss (a chosen effect with a duration roll).

## Owner-review points

Generalising #1345's post-hit rule changes its parser, so the Daeodon tests must keep passing. Reading Stunning Strike's "earlier this turn" from the turn's Strike records, and the Bythos's no-age immunity as a GM note, are this spec's calls.

## Testing

Each entry is offered or runs only when its requirement is met and a changed text disables it. The save applies only on a hit (or on both hits, or on damage, as each text says), the size cap is honoured and the attack bonus applies only after a 20-foot move. Outcomes by degree: the listed conditions and durations, Stunned 2 and Stunned 4 for Exquisite Pain, the 24-hour immunities, Frightful Strike's immunity regardless of result. Aging Strikes accumulates to 4 and kills at 4 of each. Stunning Flurry combines damage and carries incapacitation. The Daeodon tests still pass. The audit rows move to offered. Fixtures carry the live shape of Strike outcomes and conditions as well as the compendium shape.

## Architecture impact

A new data table and a small executor file: the plan updates the architecture docs.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
