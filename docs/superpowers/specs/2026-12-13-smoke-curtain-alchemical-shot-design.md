# Smoke Curtain and Alchemical Shot (#2285)

Refs #2285, stays open as the tracker. Left out of #1879 (`docs/superpowers/specs/2026-12-12-gunslinger-shot-modifier-feats-design.md`). Texts are from pf2e 8.7.2 (Gunslinger feats).

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: `GUNSLINGER_FEATS`, `firearmFacts`) with the owner-pinned misfire rule (`MISFIRE_RULE`, `misfireOutcome`: a misfire jams the firearm, the attack is an automatic critical failure, and an Interact clears the jam), and the module's prose zones (`scripts/prose-zones.mjs`).

## Problem

**Smoke Curtain** (Gunslinger, level 8, 2 actions; requires a loaded firearm and a dose of black powder worn or held): "You load an extra dose of powder into your shot, causing it to belch a cloud of smoke. You make a Strike with your firearm and create a cloud of smoke in a 20-foot emanation centered on your location. Creatures are Concealed while within the smoke, and creatures outside the area are concealed to creatures within the smoke. The smoke dissipates at the start of your next turn. If your Strike is a critical failure, your firearm misfires."

**Alchemical Shot** (Gunslinger, level 4, 2 actions; requires an alchemical bomb worn or in one hand, and a firearm or crossbow): "You Interact to retrieve the bomb (if it's not already in your hand) and pour its contents onto your ammunition, consuming the bomb, then resume your grip on the required weapon. Next, Strike with your firearm. The Strike deals damage of the same type as the bomb, and it deals an additional 1d6 persistent damage of the same type as the bomb. If the Strike is a failure, you take 1d6 damage of the same type as the bomb you used, and the firearm misfires. The persistent damage increases to 2d6 if the bomb is 11th level or higher, or 3d6 if it's 17th level or higher."

The module has no emanation of concealment and no consumed bomb in a Strike.

## Approaches

1. **Smoke as a prose zone with Concealed inside, the outside half as a card note (chosen).**
2. Concealment as a blanket condition on everyone in the zone including the outside half. Conceals creatures to everyone, which is wrong. Rejected.
3. Alchemical Shot only. Half the ticket. Rejected.

## Design

1. **The entries.** Reviewed entries in `GUNSLINGER_FEATS`, text-pinned with `verifiedText`; a changed text disables each. Costs are read from `system.actions.value` (2 each). Both are offered only while the misfire rule is pinned.
2. **Smoke Curtain.** Requires a loaded firearm and a dose of black powder worn or held, read from the actor's inventory. A firearm Strike through the existing executor, and a 20-foot prose zone of smoke at the Gunslinger's position that does not follow it. Creatures inside gain Concealed while they stand in it. The outside half (creatures outside are concealed to creatures within) is per-observer and the module cannot model it, so a card note tells the GM to apply a flat check to attacks from inside the smoke against creatures outside. The zone is removed at the start of the Gunslinger's next turn. A critical failure on the Strike misfires through `misfireOutcome`. The black powder is not consumed, since the text names it only as a requirement; the card says so.
3. **Alchemical Shot.** Requires an alchemical bomb worn or in one hand and a firearm or crossbow. The Gunslinger takes the bomb if it is not in hand, consuming it (its quantity drops by one), then Strikes. The Strike deals damage of the bomb's type, read from the bomb item, plus persistent damage of the same type: 1d6, 2d6 at bomb level 11 or higher, 3d6 at level 17 or higher. On a failure (not only a critical failure) the Gunslinger takes 1d6 damage of that type and the firearm misfires through `misfireOutcome`. The Interact is part of the action and costs no extra action.
4. **Display.** The card names the Strike's result, the smoke or the bomb consumed, and any misfire.
5. **Left out.** A directional concealment model for the outside half of the smoke and bomb selection beyond the first alchemical bomb the Gunslinger holds; filed by the reporter if the owner wants them.

## Owner-review points

Black powder is a requirement that is not consumed, which is this spec's reading of the text. The outside-concealment half of the smoke is a card note only.

## Testing

Smoke Curtain is offered with a loaded firearm and black powder, creates a 20-foot zone at the Gunslinger's position that gives Concealed to creatures inside, removes it at the start of the Gunslinger's next turn, and misfires on a critical failure only; black powder is not consumed. Alchemical Shot is offered with a bomb in hand or worn and a firearm or crossbow, consumes the bomb, deals the bomb's damage type plus persistent damage at 1d6 / 2d6 / 3d6 by bomb level, and on a failure deals 1d6 to the Gunslinger and misfires. Neither is offered while the misfire rule is unpinned. A changed text disables each entry. Fixtures carry the live shape of bomb items, zones and effects as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
