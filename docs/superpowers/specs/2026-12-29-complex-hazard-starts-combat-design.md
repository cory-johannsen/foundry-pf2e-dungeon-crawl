# A complex hazard that fires with no combat running starts one (#4308)

Refs #4308, #4187, #2749, #2664, #2311. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

#4187's live check: with no module combat, a Party member entering Blood Drain's room rolls the save and takes the damage, but the GM only sees "rolls initiative: add it to the combat by hand" (`PF2EDC.Dungeon.Trap.Reaction.InitiativeNote`, latched in `scripts/hazard-reaction-runtime.mjs` ~103).

## Rules (GM Core, Hazards chapter, p. 98; Archives of Nethys, read by the web-fetch agent)

A complex hazard's reaction "may also cause the hazard to roll initiative, either starting a combat encounter or joining one already in progress." The Routine entry: the hazard "first performs its initial reaction", then "if the PCs are not yet in encounter mode, they should roll initiative", and it rolls initiative with its Stealth modifier; afterwards "the hazard follows its routine each round on its initiative." So triggering a complex hazard can start the encounter; the module's by-hand note is a gap, not a rule.

## Design

1. After the hazard's reaction resolves, in `handleHazardRoomEntry`, when no module combat exists for the scene the module creates one with the party's tokens on the scene and the hazard, and rolls initiative as an encounter start does; the hazard's Stealth initiative follows #2664's join. The plan reads the existing encounter-start function to reuse.
2. **Guards.** Complex hazards only (a simple hazard never starts a combat); once per hazard through the existing latch; never a second combat (an existing combat for the scene is joined, as today); only on a scene the module runs as a dungeon (a `dungeonRuns` entry), or on a held scratch `zz` scene so the verifier can check it (my call). An ordinary map the GM runs keeps the by-hand note.
3. **Combat end.** A hazard does not count as a hostile side (#2664), so a party-plus-hazard combat could end as it starts. Plan task 1 reads how combat end treats it; the combat must persist until the hazard deactivates or the GM ends it. If that cannot be done safely, the by-hand note stays and the limit is recorded on the ticket.
4. Blood Drain's one-minute auto-deactivation and one-hour reset stay with the existing reset vocabulary (#2749).

## Tests

A complex hazard with no combat starts one with the party and the hazard, once; a simple hazard does not; an existing combat is joined, not duplicated; an ordinary non-dungeon scene gets the note; a held scratch `zz` scene starts one; the combat persists with only the party and the hazard. Fixtures use the live shapes (an unlinked hazard token, a `dungeonRuns` entry).

## Architecture impact

None expected; the plan checks the import graph.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
