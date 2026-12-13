# Commanding Shout and Raise Defenses (#2270)

Refs #2270, stays open as the tracker. Left out of #1590 (`docs/superpowers/specs/2026-12-12-close-ranks-and-chant-of-dominance-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** the ally-effect tables (`data/npc-ally-single-effects.json` for one chosen ally, #1759; `data/npc-ally-area-effects.json`), the item frequency counter, and #2468's rule that prose entries match creatures by compendium source.

## Problem

Three abilities act on a creature other than the actor, each with a different target model:

- **Commanding Shout** (Vofnir, level 12, 1 action, auditory): "Vofnir commands the Gorumite infantry to fight for the glory of Gorum as long as the troop is within earshot. Until the start of Vofnir's next turn, the Gorumite infantry's save DCs for their Fire Crossbows! and Raise Swords! actions increase to DC 33 and they gain a +2 status bonus to their saving throws."
- **Raise Defenses** (Clockwork Infantry, level 11, 1 action, once per round): "The clockwork soldiers extend external plates on mechanical actuators to defend the troop or an adjacent creature. The creature gains a +2 circumstance bonus to AC until the start of the infantry's next turn, or until it is no longer adjacent to the infantry, whichever comes first."
- **Raise Defenses** (Splinter Officer, level 19, 2 actions; concentrate, divine): "For 1 round, each undead that shares the officer's splintered soul gains a +1 circumstance bonus to AC."

## Approaches

1. **Commanding Shout and the Clockwork Infantry's Raise Defenses; the Splinter Officer's left out (chosen).**
2. Model all three with a GM flag naming the undead. The soul-sharing is a story relationship the module cannot read. Rejected.
3. Raise Defenses only. Leaves the troop's save DC raise unmodelled for no reason. Rejected.

## Design

1. **Commanding Shout.** A reviewed entry on the ally-effect machinery pinned by name and description hash; a changed text disables it. The cost is read from `system.actions.value`. Until the start of Vofnir's next turn, every Gorumite infantry on the scene gains a +2 status bonus to saving throws and its save DCs for Fire Crossbows! and Raise Swords! become DC 33. The infantry are matched by compendium source, not by name.
2. **Earshot.** The text gives no distance. Any Gorumite infantry on the scene that is not Deafened is affected, and the effect ends for one that becomes Deafened. A card note says earshot was not measured.
3. **The DC change.** The effect holds a flag that the infantry's two actions read to use DC 33 while it is active. The plan checks how those abilities pick their DC today so the override has a seam to hook; the audit records it if there is none.
4. **Raise Defenses (Clockwork Infantry).** A reviewed entry on the single-ally table: the target is the infantry itself or an adjacent creature. The target gains +2 circumstance AC until the start of the infantry's next turn, or until it is no longer adjacent to the infantry, whichever comes first. The once-per-round limit is the item's own frequency counter.
5. **The adjacency end condition.** The one new piece: an effect that records its source and ends when the two tokens are no longer adjacent, checked at turn boundaries and after any move of either token, using the module's existing adjacency test.
6. **Left out.** The Splinter Officer's Raise Defenses: the module has no record of which undead share its splintered soul and modelling it would mean inventing the set; filed by the reporter if the owner wants it.
7. **Display.** The card names the creatures affected and the effect's end.

## Owner-review points

Earshot is "not Deafened" with no distance, a call the text does not make. The DC override needs a seam in the infantry's own abilities, which the plan confirms.

## Testing

Commanding Shout affects every Gorumite infantry on the scene that is not Deafened, for the +2 status bonus to saves and DC 33 on both actions, ending at the start of Vofnir's next turn, and ends for one that becomes Deafened. Raise Defenses is offered once per round, targets the infantry or an adjacent creature, and the AC bonus ends at the start of the infantry's next turn or when the pair stops being adjacent. A changed text disables each entry. Fixtures carry the live shape of effects, compendium source and tokens as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and table entries.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
