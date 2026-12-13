# Hazard reactions fired by a check, an attack or a room entry (#2311)

Refs #2311, stays open as the tracker. Left out of #1893 (`docs/superpowers/specs/2026-12-12-skill-check-trigger-reactions-design.md`). Texts are from pf2e 8.7.2 (the hazards named below; the Granite Ox's hazard is By the Horns and its reaction is called Toss).

**Builds on:** the trap and hazard machinery (`scripts/trap-combat.mjs` `triggerTrap`, `scripts/trap-mechanics.mjs` trigger overlap, #755's secret Perception check against a hazard's Stealth DC, the disable attempt, the basic-save-plus-damage parser #839).

## Problem

These are hazard reactions, not creature reactions, so they belong to the trap machinery. Each has a trigger the module has no way to fire:

- **Steam Jet** (Steaming Fields 5-6, level 7, DC 24; 7-8, level 9, DC 27): trigger, a creature fails a skill check to navigate through the steaming field; jets of pressurized steam deal 2d6+6 bludgeoning plus 2d6+6 fire (3d6+10 of each at the higher level) to creatures within 30 feet of the ground, basic Reflex.
- **Topple**, three hazards with one name: the Apple Turnover (level 3; a PC passes by the cart without succeeding on the Perception check against its Stealth DC; those caught make their choice of Reflex or Fortitude, DC 19, and on a failure are Clumsy 1 for the rest of the adventure); the Viper Urn (level 1; pulling the trip wire makes the urn Strike the creature in the doorway and releases a Viper); the Toppling Shelves (level 4; the shelf is attacked or touched forcefully, and any attack that fails to destroy it triggers it; 10-by-10-foot area, 4d8+10 bludgeoning, basic Reflex DC 25, Prone on a critical failure, difficult terrain afterwards; a shelf crashing into another shelf's space triggers its Topple).
- **Spew Toxins** (Toxic Furnace, level 6): a visible living creature enters the room, or a Stealthy creature fails to remain Hidden from the furnace with a Stealth DC 25 check; a vent aims at the triggering creature and spews boiling toxin, then the furnace rolls initiative.
- **Toss** (Granite Ox, hazard By the Horns, level 10): a creature reaches the Ox's head or attempts a skill check to disable the hazard; Fortitude DC 29 against 2d12+13 bludgeoning (half on a success, Prone on a failure, double plus 1d12 persistent bleed on a critical failure); the hazard rolls initiative.

## Approaches

1. **All six reactions, each on one event the module already observes (chosen).**
2. Steam Jet and the Toppling Shelves only. Leaves four ticketed. Rejected.
3. The whole group deferred. None could fire. Rejected.

## Design

1. **The entries.** Six reviewed hazard reactions matched by hazard and reaction name and pinned by description hash; a changed text disables an entry and whispers the GM, as `triggerTrap` does for an unparsed hazard. They live with the trap machinery.
2. **Triggers**, each from an event already reported:
   - Steam Jet: a failed skill check by a creature standing in the hazard's footprint. The module cannot tell "to navigate" from another skill, so any failed skill check in the field triggers it, with a card note for the GM to discard an unrelated one.
   - Apple Turnover Topple: the secret Perception check against the hazard's Stealth DC fails for a passing party token.
   - Viper Urn Topple: the trip wire is pulled, the existing trap-trigger overlap.
   - Toppling Shelves Topple: an attack against the hazard that does not destroy it; a touch or Shove is a card note.
   - Spew Toxins: a visible living creature entering the room, or a Stealthy creature that fails the Stealth DC 25 check while Hidden from the furnace.
   - Toss: a skill check to disable the hazard, from the existing disable attempt; "reaches its head" is a card note.
3. **Resolution.** Each resolves through `triggerTrap`: Steam Jet as a basic Reflex save within 30 feet; the Apple Turnover as Reflex or Fortitude (the creature's choice), DC 19, with Clumsy 1 on a failure as a persistent effect; the Toppling Shelves as basic Reflex DC 25 over a 10-by-10-foot area, Prone on a critical failure, the area difficult terrain; Spew Toxins aimed at the triggering creature with the furnace's own toxin as the pack gives it; Toss as Fortitude DC 29 by the degrees above.
4. **Initiative.** Spew Toxins and Toss end with the hazard rolling initiative, which the existing trap combat code does for hazards that join a fight; the plan confirms it fires.
5. **Chains.** A Toppling Shelf that crashes into another shelf's space triggers its Topple through the same trigger.
6. **The Viper Urn's viper.** The urn Strike runs through `triggerTrap`; the released Viper is a card note, since spawning a creature from a hazard is separate work the reporter files if the owner wants it.
7. **Left out.** The Viper Urn's spawn, the "to navigate" distinction, a touch or Shove on the shelf, and the Apple Turnover's 1 AP accrual for the party, a story-progress counter the module does not have.

## Owner-review points

Steam Jet over-triggers on any failed skill check in the field, the cost of the module not knowing a check's purpose. The plan confirms how each trigger event is reported.

## Testing

Each hazard fires from its trigger event and not from others: a failed skill check in the Steam Jet field fires it and a success does not; the Apple Turnover fires on a failed Perception check against Stealth DC 10 and not on a success; the Viper Urn fires on the trip wire; the Shelves fire on an attack that does not destroy them and chain into a neighbouring shelf; Spew Toxins fires on a visible living creature entering and on a failed Stealth check; Toss fires on a disable skill check. Saves, damage, Prone, Clumsy 1 and difficult terrain follow the degrees above. A changed text disables its entry. Fixtures carry the live shape of hazard actors, footprints and check events as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
