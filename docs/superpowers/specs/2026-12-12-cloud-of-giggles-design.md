# AI NPC forms: Cloud of Giggles (#1972)

Refs #1972, stays open as the tracker. Left out of #1554 by the completeness rule. Tracker: #1590.

**Builds on:** #1554's form entry (`docs/superpowers/specs/2026-12-10-prose-immunity-rule-and-sand-form-design.md`: resistance 20 to physical damage, precision immunity, the attack and spell restrictions, tiny-crack squeeze handling), #1077's `assumeForm` (`scripts/form-state.mjs`, `scripts/npc-prose-execute.mjs`, `data/npc-prose-abilities.json`) and #1931's form speeds (`docs/superpowers/specs/2026-12-11-form-swaps-strikes-and-speeds-design.md`). Texts are from pf2e 8.7.2.

## The ability

Cloud of Giggles (Ancient Delight Dragon, Will DC 41; Delight Archdragon, Will DC 45; 2 actions, once per day): "transforms into a Huge sparkling cloud of gas for 10 minutes. During this time, the dragon gains resistance 20 to physical damage and is immune to precision damage, but they can't cast spells, activate items, or use Strikes or actions that have the attack or manipulate trait. They can only use their fly Speed, can slip through tiny cracks, and occupy the same space as other creatures. If the dragon ends their turn sharing the same space as other creatures, each of those creatures must attempt a Will save or be Off-Guard from a fit of giggles until the end of the dragon's next turn. The dragon can Dismiss this action as long as it has space to take its original size."

## Approaches

One sensible way: three added rules on the form #1554 already creates. A bespoke transformation model would duplicate #1077.

## Design

1. **Two reviewed entries**, one per distinct text (four rows), pinned by `descriptionHash`, each carrying its Will DC and adding the three rules below to #1554's form.
2. **Fly only.** The form restricts the dragon to its fly Speed. The movement planner reads a form flag `onlyFly` and plans every move in fly mode; land and other Speeds are not offered while the form lasts.
3. **Occupying other creatures' spaces.** A form flag `shareSpaces` makes the dragon's own movement, and only its movement, skip the occupancy check for creature squares, while still respecting walls. The plan inventories each place that checks occupancy so a shared space is not rejected somewhere (**owner-review point**: the module has no shared-space model today). Other creatures' movement is unchanged.
4. **End-of-turn giggles.** At the end of the dragon's turn, every creature whose footprint overlaps the dragon's makes a Will save at the entry's DC. A failure applies a timed Off-Guard effect until the end of the dragon's next turn, the module's own timed effect as other saves apply them. The save and the effect are rolled once per creature per turn, and nothing is rolled if no creature shares the space.
5. **Dismiss needs room.** Dismissing the cloud is offered only if the dragon's original-size footprint at its position is not blocked by a wall or another creature. The original size is read from the form record. With no room, Dismiss is not offered and the cloud lasts out its 10 minutes.
6. **Left out.** Nothing is dropped by this spec.

## Testing

Each entry pins its DC and a changed text disables it. Only fly-mode moves are planned while the form lasts. The dragon's path may end in an occupied square and another creature's may not. Creatures sharing the space save at the entry's DC and a failure applies Off-Guard until the end of the dragon's next turn; with none sharing, nothing is rolled. Dismiss is offered with room and refused without. The four audit rows move to offered. After merge the ticket goes to `verification`: a live Ancient Delight Dragon becoming a cloud, flying through a party's squares, and the end-of-turn giggles save.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
