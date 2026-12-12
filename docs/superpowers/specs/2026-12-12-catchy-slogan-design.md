# AI NPC abilities that buff hazards: Catchy Slogan, with Technology Control reported (#1966)

Refs #1966, stays open as the tracker. Split from #1762. Tracker: #1590.

**Builds on:** #1762's zone and area machinery (`docs/superpowers/specs/2026-12-10-npc-zone-and-area-abilities-design.md`), #1758's area application and reviewed table, and the trap code in `scripts/trap-combat.mjs` (`classifyTrap`, `handleTrapTokenMove`, `triggerTrap`). Texts are from pf2e 8.7.2.

## The abilities

- **Catchy Slogan** (Violent, Unruly, Rowdy and Murderous Crowd; 1 action; one shared text): "All the hazards in a 30-foot emanation gain a +1 status bonus to attack rolls and damage rolls for 1 round." The pack has "Effect: Catchy Slogan".
- **Technology Control** (Synthetic Khismar 5-6 and 7-8; a free action, once per turn, 100 feet): "chooses the target of one technological construct or hazard; if this would cause the technological construct or hazard to attack a creature it would not normally attack, it takes a -2 circumstance penalty to its attack rolls and DCs against that creature."

## Finding

Hazards do not take turns in this module. A trap is an inert hazard actor that `scripts/trap-combat.mjs` fires when a token moves onto it (`triggerTrap(hazardActor, target)`), so its target is whoever triggered it. No seam lets a creature choose a trap's or a construct's target.

## Approaches

1. **Model Catchy Slogan; ticket Technology Control (chosen).**
2. Model both by building a target-override seam. Rejected: roughly doubles the ticket and touches the AI's target selection.

## Design

1. **Catchy Slogan.** One reviewed entry pinned by `descriptionHash` that matches all four crowd stat blocks. It targets every hazard actor within a 30-foot emanation of the crowd and applies the pack's own "Effect: Catchy Slogan" to each, so the +1 status bonus to attack and damage rolls comes from the system's effect and is never typed by hand. The effect lasts 1 round as a timed effect expiring on world time, since hazard actors have no turns.
2. **What counts as a hazard.** A hazard actor on the scene, found by the test `scripts/trap-combat.mjs` uses (`classifyTrap`). A trap that has already fired is skipped. Distance is measured with the area helper #1758 uses.
3. **Effect on a trap.** A trap triggered while the effect is on it rolls its attack and damage with the +1 status bonus through the system's own roll; the effect ends after the round whether or not the trap fired. The plan confirms the bonus applies to the roll `triggerTrap` makes (**owner-review point**); if the roll bypasses actor modifiers, the entry stays off and the audit says why.
4. **When it is used.** The AI offers it only when at least one unfired hazard is in the emanation and an enemy is close enough to trigger it, so it never spends the action on a scene with no hazards.
5. **Left out, filed by the reporter.** Technology Control (both stat blocks): it needs a seam to choose the target of a triggered trap or a construct's attack, with the -2 circumstance penalty against a creature it would not normally attack, and no such seam exists.

## Testing

One entry matches all four crowds and a changed text disables it. The pack's effect is applied to every unfired hazard within 30 feet and not to one outside it, and it expires after 1 round. Nothing is offered when no unfired hazard is in the emanation. A trap triggered during the window rolls with the +1 bonus. The audit rows move to offered. After merge the ticket goes to `verification`: a live crowd using Catchy Slogan next to a trap, and the trap firing with the bonus.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
