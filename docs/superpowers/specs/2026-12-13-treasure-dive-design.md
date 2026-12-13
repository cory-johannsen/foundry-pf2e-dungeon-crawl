# Treasure Dive (#2217)

Refs #2217, stays open as the tracker. Left out of #1864 (`docs/superpowers/specs/2026-12-12-punishing-momentum-and-shield-wall-design.md`).

**Builds on:** #1935's Scene Marker Region behavior and the `inMarker` requirement predicate with its adjacent form (`scripts/scene-marker-region-behavior.mjs`, `scripts/npc-own-state.mjs`), `regainSpontaneousSlot` (`scripts/npc-reactions-spells.mjs`), and #1388's path-damage move plans (`plan.pathDamage`).

## Problem

Treasure Dive (Distracted Zaluraak and the Fortune Dragons: young, adult, ancient, and the Fortune Archdragon; 2 actions): "Requirements: the dragon's body isn't covered in riches and the dragon is adjacent to their hoard. Effect: the dragon Strides or Burrows through their hoard using their land Speed. They coat themself in coins, magic items, and other treasures. This contact with magical items revitalizes the dragon, causing them to regain one expended spontaneous spell slot. The dragon can move through other creatures while moving in this way. Creatures in the dragon's path, or above it if the dragon Burrows, must succeed at a Reflex save (DC 24, 27, 33, 38 or 43 by variant) or be pushed 10 feet (or pushed 20 feet and knocked Prone on a critical failure)." The text never says when the dragon stops being covered in riches.

## Approaches

1. **The hoard is a Scene Marker Region labelled `hoard`; covered in riches lasts until the combat ends (chosen).**
2. Covered ends when the dragon moves out of the hoard's area. An invented rule that lets the dive repeat every round. Rejected.
3. Covered ends at the start of the dragon's next turn. Ties the state to a rule the text does not state. Rejected.

## Design

1. **Who and when.** The nine stat blocks sharing five distinct texts. A reviewed entry per text pinned by name and description hash, with the Reflex DC read from each. The cost (2 actions) comes from `system.actions.value`.
2. **The hoard.** "Adjacent to their hoard" uses #1935's `inMarker` predicate (adjacent form). The GM draws a Region on the hoard and labels it `hoard`. A scene with no `hoard` Region never offers the ability.
3. **Covered in riches.** A flag on the dragon, set when the dive completes and cleared when its combat ends, so each dragon dives at most once per combat. A covered dragon is not offered the ability.
4. **The movement.** A Stride or Burrow through the hoard using its land Speed, planned as a move entry like #1388's path-damage plans. The dragon can move through other creatures. Creatures in its path (or above it if it Burrows) make a Reflex save at the text's DC; a failure pushes 10 feet, a critical failure pushes 20 feet and knocks Prone. Pushes use the module's existing push helper, never into walls or off the map.
5. **The slot.** On completion the dragon regains one expended spontaneous spell slot through `regainSpontaneousSlot`; with none expended nothing is regained and the card says so.
6. **Display.** The card names the hoard, the creatures pushed and the slot regained.
7. **Left out.** A hoard concept beyond the labelled Region (treasure items in a scene are not a hoard by themselves) and a Burrow route that shows its tunnel; filed by the reporter if the owner wants them.

## Owner-review points

"Covered in riches" lasting the combat is this spec's reading, since the text gives no end. The GM must draw and label the `hoard` Region for the ability to fire.

## Testing

Offered only adjacent to a `hoard` Region and not covered; not offered with no Region or while covered. Completing the dive sets the flag and regains a slot (or notes none expended); the flag clears at combat end. Creatures in the path save at the right DC: failure pushed 10 feet, critical failure pushed 20 and Prone, success unmoved; pushes stop at walls. A Burrow dive affects creatures above the path. A changed text disables the entry. Fixtures carry the live shape of Regions, flags and spell slots as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and table entries.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
