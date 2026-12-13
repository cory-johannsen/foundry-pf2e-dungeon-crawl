# A model of spells in play and who controls them (#2346)

Refs #2346, #1978, #1591, stays open as the tracker. Left out of #1978 (`docs/superpowers/specs/2026-12-12-manipulate-flames-design.md`). Text is from pf2e 8.7.2 (Manipulate Flames, Red Dragon Ancient: "the original caster loses control ... control is transferred to the dragon, and the dragon counts as having Sustained the Spell").

**Builds on:** #1078's fire sources (`scripts/fire-sources.mjs`: `spellFireRegionSources`, `registerSpellFire`, `extinguish`, and #1978's `fireControllerOf`, `setFireController`, `clearFireController`), #1102's sustain machinery (`scripts/sustained-effects.mjs`, which covers only an AI creature's own save-ability effects) and #1978's Manipulate Flames entry.

## Problem

#1978 records a `controllerTokenId` on a fire source with a GM note and no per-turn behaviour, because nothing models a spell in play. A spell placed by a player or the scene has a controller, may be sustained, and lapses if its controller does not Sustain it. The system holds a spell's duration as text and a `sustained` flag; the module reads neither for a spell in play.

## Approaches

1. **A small general record with the controller, sustain status and a per-turn Sustain action; moving or reshaping left out (chosen).** Models the one general rule the ticket needs without a per-spell behaviour table.
2. Fire sources only. Smaller, but the ticket asks for spells created by a player or the scene in general. Rejected.
3. A full model with per-spell actions. Most faithful but needs a reviewed table of spell texts for what control permits. Rejected.

## Design

1. **The record.** One per spell in play, held on the scene: a spell Region PF2e places (`flags.pf2e.origin.type === "spell"`) or a hand-registered spell fire. It holds the source id (Region id or #1078's spell-fire id), spell name and rank, controller token id and actor UUID, whether it is sustained, the maximum duration, the round it began and the round it was last sustained. Sustained and duration are read from the spell item (`system.duration`), never typed by hand. #1978's `fireControllers` flag folds into it; `fireControllerOf`, `setFireController` and `clearFireController` keep their signatures and read the record.
2. **Creating a record.** When the module first needs to know about the spell: when a creature takes control of it, and on a lookup of a spell Region, from the Region's own origin (caster as the first controller). Not created for every Region up front.
3. **Control transfer.** `transferControl(scene, sourceId, newController)` is the one entry point. The original caster loses control, the new controller is recorded, and the record is marked sustained for the current round ("counts as having Sustained the Spell"). Manipulate Flames and any later ability that takes control call it.
4. **Each turn.** When the controller is an AI combatant and the spell is sustained, its turn offers a 1-action Sustain candidate through the existing sustain machinery's card and display; taking it marks the record sustained for the round. If the controller reaches the end of its turn without having sustained, the spell ends: the source is extinguished through `extinguish` and a Region is removed. A controller that dies or leaves combat ends the spell at once.
5. **Spells that are not sustained** run on their own duration; the module does nothing new.
6. **Player-controlled spells.** The module cannot see a player sustain, so a record whose controller is a player character is never ended automatically. Only a spell an AI creature controls can lapse. The card says which.
7. **The AI's choice.** Sustain is offered only when the spell is worth keeping: an enemy of the controller is in its area or within reach, or it is a fire the controller took from an enemy. Otherwise the controller lets it lapse.
8. **Display.** The card names the spell, the controller and what happened, with a GM note when a spell ends from not being sustained.
9. **Left out.** Moving or reshaping a controlled spell, and any per-spell use of control: spell-specific text no code reads.

## Owner-review points

Keeping player-controlled spells out of automatic lapse is this spec's call, because the module cannot see a player's Sustain. The choice rule in point 7 is also this spec's call.

## Testing

Taking control records the controller and marks the round sustained; the original caster loses it. An AI controller of a sustained spell is offered Sustain and the spell stays; without it the spell ends at the end of that turn through `extinguish` or Region removal; a dead controller ends it at once. A player-controlled record never lapses. A spell that is not sustained is untouched. `fireControllerOf` and its siblings keep their signatures. Fixtures carry the live shape of the Region's origin flags and the spell item's duration as well as the compendium shape.

## Architecture impact

Likely a new `scripts/` module for the record (imports from `fire-sources.mjs` and `sustained-effects.mjs`), so `docs/architecture.md` is refreshed in the same merge.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
