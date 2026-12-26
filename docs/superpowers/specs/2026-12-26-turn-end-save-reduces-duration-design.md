# A turn-end save that shortens an ongoing effect (#3799)

Refs #3799, #3685, #2764, #2765. Date 2026-12-26.

## Rules text

Paralyze (`spells/spells/rank-3/paralyze.json`), Critical Failure: "The target is Paralyzed for 4 rounds. At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration by 1 round, or end it entirely on a critical success." Failure: Paralyzed for 1 round. Success: Stunned 1.

## What exists today

- `resolveTurnEndSave` (`scripts/ongoing-schedule.mjs`, `turnEndSave: true`) ends the effect on any success. `resolveEndTurnSave` (`endTurnSave`, #2765) ends it only on a critical success. Neither can shorten a duration.
- A record carries `expiresAt` (world seconds), `save { stat, dc }`, `grantedItemIds` and `grants`. The granted conditions also have entries in the condition-expiry store (`dropExpiry`).
- #3685's `castSpellDegreeRow` applies Paralyzed for 4 rounds but ships the recurring save as a GM whisper line.

## Design

1. **New record field `turnEndReduceSeconds`** (a positive number). On a `turnEndSave` record that carries it, the end-of-turn save works so: a critical success ends the effect (`endOngoing`); a success subtracts the field from `record.expiresAt` and from the matching condition-expiry entries, and if 0 or less remains the effect ends through `endOngoing`; a failure or critical failure changes nothing. Records without the field behave exactly as before (Spray Pollen "success ends", False Foe "critical success only").
2. **The #3685 degree row** for Paralyze gains `turnEndSave: { stat: "will", reduceRounds: 1 }` on the critical-failure degree. `castSpellDegreeRow` writes the record through a small shared writer in `scripts/spell-degree-cast.mjs`: `turnEndSave: true`, `save { stat, dc }` with the caster's spell DC at cast time, `expiresAt` four rounds out in seconds, `turnEndReduceSeconds: 6`, and the granted condition ids.
3. **Player-character targets** get the existing GM whisper, reworded to say a success shortens by 1 round and a critical success ends it. The record stays.
4. **One post line per save**, for example "Goblin succeeds the Will DC 22 save: Paralyze shortens to 2 rounds."

## Left out

Other spells with the same turn-end shape (add a field to their row when one needs it); Paralyze's Stunned 1 success result stays with #3685's row.

## Plan Task 1

Confirm the condition-expiry store (`recordNpcAbilityExpiry` and its sweep) supports shortening an entry by seconds, and what #3685's plan does with the Paralyze whisper line.

## Tests (live-shaped)

An unlinked target with the real Paralyzed effect:

- A success shortens `expiresAt` and the expiry entry by 6 s.
- A critical success ends the effect.
- A failure and a critical failure change nothing.
- A success with one round left ends it.
- Records without the field are unchanged (Spray Pollen, False Foe).
- A player-character target gets the whisper and the record stays.
- The DC is the caster's spell DC at cast time.

## Architecture impact

`ongoing-schedule.mjs` gains a branch and `spell-degree-cast.mjs` gains the record writer. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
