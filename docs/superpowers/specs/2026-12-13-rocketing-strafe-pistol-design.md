# Rocketing Strafe slide-pistol option (#2317)

Refs #2317, stays open as the tracker. Left out of #1898 (`docs/superpowers/specs/2026-12-12-move-multi-strike-riders-design.md`). Text is from pf2e 8.7.2 (Rocketeer, Pathfinder NPC Core, level 6; the slide pistol is `capacity-5`, concussive, `fatal-d10`).

**Builds on:** #1898's Rocketing Strafe melee option (#1408's `strideStrikes` plan with the `bonusDamage` field), the firearm state (`scripts/firearm-state.mjs`: `loadedRounds`, `ammoCapacity`) and the Strike executor.

## Problem

Rocketing Strafe (2 actions): "The rocketeer Flies and makes two melee Strikes at any point during that movement. Each Strike must target a different creature. The rocketeer can forgo the melee Strikes to instead make one slide pistol Strike at any point during that movement and Interact to select the next loaded chamber of their slide pistol; they can do these in either order. Any Strike made as part of a Rocketing Strafe deals an additional 2d6 damage and takes the normal multiple attack penalty." #1898 models the melee option first.

## Approaches

One sensible way: a second candidate from the same entry that replaces the two melee Strikes. The module's firearm state counts loaded rounds against `capacity`, not individual chambers, so the chamber Interact needs no state.

## Design

1. **Dependency.** This spec depends on #1898's plan landing first (the entry, `strideStrikes` and `bonusDamage`).
2. **The option.** A second candidate from the same Rocketing Strafe entry, pinned by the same description hash, that forgoes the two melee Strikes. The rocketeer Flies and makes one slide pistol Strike against one creature, at the point in the movement where it is best placed, with the extra 2d6 damage through `bonusDamage` and the normal multiple attack penalty as the first attack of the action.
3. **The chamber.** The Strike spends one loaded round through the existing firearm state, as any firearm Strike does. "Interact to select the next loaded chamber" is part of the same action and changes no count, so it is a card note; the order relative to the Strike does not matter. The option is offered only when the pistol holds at least one loaded round.
4. **When the AI uses it.** When the rocketeer has a loaded pistol and a target in range that the melee option cannot reach with two different targets; otherwise the melee option, which gives two Strikes, is preferred. With no loaded round only the melee option is offered.
5. **The Strike.** A ranged Strike with the slide pistol through the existing Strike executor, so misfire and the fatal d10 trait are handled as today.
6. **Display.** The card names the flight, the target, the Strike result, the extra damage and the round spent, and the Interact as a note.
7. **Left out.** Tracking which chamber is selected, which the module has no model for, and reloading the pistol, which stays the separate Reload action.

## Owner-review points

The "either order" Interact is a no-op by design because the module counts rounds, not chambers. The preference between the two options in point 4 is this spec's call.

## Testing

The pistol option is offered with at least one loaded round and not with none; the rocketeer Flies and makes one pistol Strike with +2d6 damage and the normal multiple attack penalty; one round is spent; the melee option is still offered. A changed text disables the entry. The AI prefers melee when it has two reachable targets. Fixtures carry the live shape of the pistol's ammo and loaded rounds as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
