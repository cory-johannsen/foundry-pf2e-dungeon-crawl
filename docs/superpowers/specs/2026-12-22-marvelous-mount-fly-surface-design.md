# Marvelous Mount 5th rank: the mount must end its owner's turn on a surface (#3614)

Refs #3614, #3471, #3256, #983. Date 2026-12-22.

## What the pack and code say (pf2e 8.7.2)

- **5th rank:** "The mount has a Speed of 60 feet and can walk on water. It also has a fly Speed of 60 feet, but it must end its turn on a surface or fall."
- **6th rank:** "The mount has a Speed and fly Speed of 80 feet." No end-of-turn clause. (The 6th entry also omits "can walk on water", which the module keeps for ranks 3 to 6; that existing behaviour is left alone.)
- A minion acts only through its owner's actions (#983), so "its turn" ends when its owner's turn ends.
- `scripts/mount-sink.mjs` (#3471) is on `main`, with `sinkMountsAtEndOfTurn` hooked into `pf2e.endTurn` for the owner at `module.mjs:1984`.
- **Why `flyer-fall.mjs` does not cover it.** `flyerFallAtEndOfTurn` (#3256) acts only on the ending combatant's own token, and a Phantom Mount never takes its own turn. Its rule also differs: the Fly action says "if you're airborne at the end of your turn and didn't use a Fly action this round, you fall". The mount's text is stricter: it must end its turn on a surface even if it flew this turn, so the `flewTurn` record cannot be reused. The fall itself is already built there: one fly height (10 ft), so a fall is 5 bludgeoning and Prone, landing on a creature below goes through `carry-landing`, and cat and water reductions apply.

## Design (owner approved 2026-12-22)

1. **Record the clause from the text.** `speedsForRank(5)` gains `endsOnSurface: true`; ranks 4 and 6 get none, because their text has no clause. A new actor flag `flyEndsOnSurface` is written beside `walkOnWater` when the mount is summoned (the same path as `walkOnWaterEndsOnGround`).
2. **The owner's end-of-turn check.** New `scripts/mount-fall.mjs` with `groundMountsAtEndOfTurn(combat, ownerCombatant, core)`, hooked in the same `pf2e.endTurn` handler as `sinkMountsAtEndOfTurn`. For each live minion of the owner with `flyEndsOnSurface`, if its token elevation is above 0 it falls, whether or not it flew this turn.
3. **No duplicated fall code.** The fall block inside `flyerFallAtEndOfTurn` is extracted to an exported `dropFlyer(combat, combatant, core, { why })` in `scripts/flyer-fall.mjs`, and both callers use it. The mount's card reads "did not end its owner's turn on a surface".
4. **A fall does not remove the fly Speed.** A fallen mount is on the ground and can be ordered to Fly again next turn: the text says only "or fall", and a sunken walk-on-water mount (#3471) is a different loss. The mount is destroyed only by more than 10 damage at once, so a 5-damage fall never ends the spell.
5. **A player-controlled owner is handled the same way (a specifier call).** `flyer-fall.mjs` only whispers for a player-controlled flyer because the module cannot see a player's Fly actions. Here the rule does not depend on that: it reads the token's elevation, so the fall is automatic for any owner.
6. **The rider.** What happens to the rider is the GM's call, as in #3471's card.
7. **Out of scope.** The owner's AI landing the mount before its turn ends is a separate behaviour; the reporter is asked to ticket it if the owner wants it.

## Tests (live-shaped)

A live-shaped summoned mount (minion flag, `flyEndsOnSurface`, token `elevation: 10`) and its owner's combatant:

- A rank-5 mount airborne when the owner's turn ends falls: elevation 0, 5 bludgeoning, Prone, one card, even with a `flewTurn` record.
- A rank-5 mount on the ground is untouched.
- A rank-4 or rank-6 mount airborne is untouched.
- A mount that is not a minion of the ending combatant is untouched.
- A dead mount is skipped.
- Landing on a creature below runs the DC 15 Reflex landing.
- `flyerFallAtEndOfTurn` behaves as before after the extraction (its existing tests).

## Architecture impact

New `scripts/mount-fall.mjs`, imported by `scripts/module.mjs` and importing `scripts/flyer-fall.mjs`; `scripts/flyer-fall.mjs` gains the extracted `dropFlyer`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
