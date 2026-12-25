# Dance of Death: auditory and mental immunity, and the incapacitation shift (#3682)

Refs #3682, #3450. Date 2026-12-25.

## What I found

- **The routine already gets incapacitation.** Dance of Death's routine row carries `traits: ["auditory","incapacitation","mental","occult"]`. `rollNpcAbilitySave` (`scripts/dungeon-combat.mjs`) turns each trait into a roll option, plus `item:trait:<t>` for action traits. The system's Check reads `incapacitation` from those options and shifts the degree against the hazard's level (16).
- **The Prelude does not.** `firePrelude` (`scripts/hazard-reaction-runtime.mjs`) calls `stat.roll({dc, origin, item, ...})` with no `extraRollOptions`. Whether the system derives `item:trait:incapacitation` from the passed item itself is not known; the plan checks it live.
- **Immunity is readable** from `actor.system.attributes.immunities` (a plain array of `{ type }`), as `isImmuneToAffliction` reads it. pf2e's immunity types include `auditory` and `mental`; there is no `incapacitation` type. Nothing in the hazard path reads immunities today; only Deafened is skipped.
- **The traits differ.** The Prelude: auditory, incapacitation, occult (no mental). The routine: auditory, incapacitation, mental, occult.

## Design (owner approved 2026-12-25)

1. **Incapacitation is the system's own rule.** The Prelude passes the item's traits as roll options (`auditory`, `incapacitation`, `occult` and their `item:trait:` forms), as `rollNpcAbilitySave` does. The routine already does. The plan's first task checks live whether the system derives the option from the item; if it does, the Prelude needs no change and the plan adds only a pinning test.
2. **Immunity is an explicit reviewed field `immuneBy`.** The Prelude entry in `data/hazard-reactions.json` has `["auditory"]`; the routine step in `data/hazard-routines.json` has `["auditory","mental"]`, each from its own traits. It lives in the reviewed row, so the hash pin is whole-or-nothing and no other hazard changes behaviour.
3. **What immunity does.**
   - Prelude: a creature immune to any `immuneBy` type is unaffected, with no save. The latch records it and a GM whisper says why (the Deafened note's pattern). The haunt still rolls initiative as for any approach.
   - Routine: the creature is dropped from the step's targets with one line on the card, so it takes neither the dancing count nor the 10d6.
   - A creature that gains the immunity while already dancing is not released; that is outside this ticket (the reporter is told).
4. **Troops:** immunity is read from the troop actor, like Deafened, because per-segment immunity data is not modelled. A troop with a Deafened segment keeps today's rule.
5. **Left out:** immunity to incapacitation as such (the system has no such type). A merely higher-level creature gets the degree shift and is not unaffected.

## Tests (live-shaped)

Immunities as the system lists them (`[{ type: "auditory" }]`, a plain array of objects, not a Set):

- A creature immune to auditory is unaffected by the Prelude and takes no routine save, count or damage.
- A creature immune to mental only is unaffected by the routine but still makes the Prelude save.
- A level 20 creature's Prelude Will save shifts one degree better (the roll options carry the trait); a level 10 creature's does not.
- A creature with no immunity behaves as before.

## Architecture impact

None beyond data and one field read in `scripts/hazard-reaction-runtime.mjs` and `scripts/hazard-routine-save.mjs`.

## Deployment impact

World reload.
