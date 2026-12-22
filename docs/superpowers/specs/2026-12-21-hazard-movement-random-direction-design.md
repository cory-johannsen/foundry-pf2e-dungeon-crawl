# Hazard capability D: hazard movement and a random direction (#3447)

Refs #3447, #3251, #3028, #3451. Builds on capabilities A and B (#3390). Date 2026-12-21.

## What the pack says (pf2e 8.7.2)

- **Spinning Blade Pillar** (level 4, speed 10 ft, 3 actions): first a spinning blade Strike against each adjacent creature; second "move straight in a random direction (roll 1d4)"; third another Strike against each adjacent creature. No multiple attack penalty.
- **Flensing Blades** (level 12, 3 actions): moves up to 30 feet with each action, dealing (2d10+10) slashing damage; each creature in its path attempts a Reflex DC 33 (unaffected / half / full plus 1d10 bleed / double plus 1d10 bleed and Wounded 1). Each disable success reduces its movement by 30 feet; the fourth disables it.
- **Telekinetic Swarm Trap** (level 12, 9 actions): three decorations each move a cloud of objects up to 200 feet, Strike and add 1d12 of damage. That needs several actors in one hazard, capability H (#3451); D does not unlock it.
- The "1d4 #Direction" has no mapping to compass points in the text; any fixed mapping of four numbers to four directions is equally random.

`runRoutine` runs `strike` and `save` steps at `allCreatures`, `adjacentCreatures`, `oneRandomCreature` and `hazardArea`. There is no step that moves the hazard and no rolled direction.

## Design (owner approved 2026-12-21)

1. **A `move` routine step** in `scripts/hazard-turn.mjs`, validated in the style of `validateSaveStep`: `{ action: "move", feet, direction: "randomCardinal" | "towardNearest", saveOnPath? }`.
2. **New `scripts/hazard-move.mjs`.** A pure `planHazardMove(scene, token, { direction, feet })` walks square by square, stops before a wall (the module's existing forbidden-cell checker) and before a square held by a creature or another hazard, and returns the squares crossed, the final square and the creatures whose squares the path crosses. The apply step moves the token with `teleport: true`, the module's pattern against wall-collision drift.
3. **`randomCardinal`.** The module rolls 1d4 and maps 1 to 4 onto north, east, south, west in that order; the card shows the roll and the direction. The mapping is a specifier call, since the text gives none.
4. **`towardNearest`** (Flensing Blades, whose text names no direction): the hazard heads for the nearest creature, a specifier call. The GM can redirect it from the card, through the existing hazard GM-card path.
5. **The path save.** Flensing Blades' move step carries a `saveOnPath` using capability B's `degrees` table (damage multiplier, the 1d10 bleed, Wounded 1), applied once per move action to each creature the path crosses; a creature crossed by two actions saves twice.
6. **Rows.** Two reviewed rows in `data/hazard-routines.json`, hash-pinned: Spinning Blade Pillar (Strike adjacent, move random, Strike adjacent) and Flensing Blades (three moves, each with the path save). Rising Pillar, Whirling Blades (reactions) and Flensing Blades' disable-success movement reduction stay with the GM, recorded in the reviewer notes. Telekinetic Swarm Trap stays a GM card until H.
7. **The audit** rows for those two hazards flip to modelled; the Telekinetic row's reason is rewritten to name H.

## Tests (live-shaped)

A live hazard actor (`type: "hazard"`, `isComplex`, the routine HTML) and a scene with walls:

- A 10-foot straight move stops at a wall and stops before a creature.
- The 1d4 mapping covers the four directions.
- Flensing Blades' path saves hit only crossed creatures, once per move action.
- A hazard with no room or no scene stays a GM card.
- A changed text disables the row.

## Architecture impact

New `scripts/hazard-move.mjs`, imported by `scripts/hazard-turn.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
