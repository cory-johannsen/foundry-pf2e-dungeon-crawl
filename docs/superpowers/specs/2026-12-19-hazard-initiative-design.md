# Complex hazards join the combat and act on their turn (#2664)

Refs #2664, #2311, #1574. Builds on the trap machinery (`scripts/trap-combat.mjs` `triggerTrap`, `scripts/trap-mechanics.mjs`), #2311's hazard reactions (`docs/superpowers/specs/2026-12-13-hazard-skill-check-reactions-design.md`, `scripts/hazard-reaction-runtime.mjs`) and the turn dispatcher in `scripts/dungeon-combat.mjs`.

## Problem

In pf2e 8.7.2 `HazardPF2e` gives only a complex hazard (`system.details.isComplex`) an initiative, `{ statistic: "stealth" }`, so it can roll Stealth initiative like a creature; a simple hazard has none and acts only through its reaction. Of the 53 hazards in the pack, 16 are complex and 15 of those carry a `routine` text (Wheel Of Misery: "On its initiative, the trap uses its first action to spin ... its second action replicates the spell listed for that segment"; Poisoned Dart Gallery: "The trap launches one dart against every creature in the gallery as 1 action ... can also use the Continuous Barrage free action"). Nothing in the module adds a hazard to a combat, so #2311's Spew Toxins and Toss post only a GM note "the hazard rolls initiative", and no routine is automated.

## Design

1. **Joining the combat.** When a complex hazard is triggered during a module combat (`triggerTrap`), the module creates a combatant for the hazard's token and rolls its initiative with the system's own Stealth initiative. A simple hazard is never added. With no module combat running the existing GM note stays. #2311's reaction entries that say "rolls initiative" (Spew Toxins, Toss) call the same join helper after they fire, replacing their GM note. A hazard joins once however many times it triggers.
2. **Bookkeeping.** A hazard combatant does not count as a hostile side, so the combat can end with it alive; it is removed from the tracker at combat end and the token stays on the map. It is never targeted as a creature and gives no XP through the encounter's rules (the system's XP for hazards is a separate topic). A hazard the module's disable attempt disables or destroys leaves the tracker at once.
3. **The hazard's turn.** The turn dispatcher gets a hazard branch before the agent branch. A reviewed routine runs and then ends the turn; the table `data/hazard-routines.json` is pinned by hazard name and routine-text hash, whole-or-nothing, each entry a fixed sequence of the hazard's own actions that the trap machinery can already run (for example one dart against every creature in the area); a changed text disables the entry. With no reviewed routine the module posts a GM card with the routine text and the hazard's actions and leaves the turn for the GM to end (RAW the GM runs a routine the module does not model); with no GM present (offline play) the card is posted and the turn ends automatically.
4. **The first table.** The plan inventories the 15 routine texts and enters those that reduce to the hazard's own modelled actions, naming each in the PR. Every other routine falls back to the GM card; the reporter is asked for a ticket for the rest. No routine that needs a per-hazard parser is entered here.
5. **Interaction with #2311.** The reaction entries keep firing on their triggers as written; the only change is point 1. A hazard in the combat uses its reaction the same way (each entry's own frequency text, nothing new).
6. **Display.** The tracker shows the hazard with its initiative; the cards say "the <hazard> acts".

## Owner-review points

On a hazard's turn the module runs reviewed routines and otherwise hands the turn to the GM (the alternative is to leave all routines to the GM for now). Hazards stay out of the fight's win condition and XP.

## Testing

A complex hazard triggered in a module combat becomes a combatant with a Stealth initiative and a simple hazard does not; the join happens once; with no combat the note stays. The combat ends with a hazard alive; a disabled hazard leaves the tracker; the combatant is removed at combat end. A reviewed routine runs and ends the turn; an unreviewed one posts the GM card and waits (or ends with no GM); a changed routine text disables its entry. Spew Toxins and Toss call the join helper. Fixtures carry the live shape of a hazard token and actor (`system.details.isComplex`, `system.initiative`) as well as the compendium shape.

## Architecture impact

A new module for hazard turns; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
