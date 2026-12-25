# Hazard parts: the module places and links the part tokens (#3688, #3690)

Refs #3688, #3690, #3451, #3581. Date 2026-12-25.

## What exists today

- `bindParts` (`scripts/hazard-parts.mjs`) accepts a routine only when exactly `parts.count` tokens of the anchor's actor are in the anchor's module room; anything else stays a GM card. A destroyed part stays on the map at 0 HP and is still bound.
- The generator (`populateSlotTrap`, `scripts/dungeon-scene.mjs`) spawns one hidden hazard token per trap room through `spawnCreatures`, which copies the actor per entry: calling it three times gives three different actors, so it cannot make parts that `bindParts` accepts.
- `joinHazard` (`scripts/hazard-turn.mjs`) is idempotent per token, not per actor: two part tokens that each trigger a join become two combatants, and then neither routine binds.
- The pack gives no placement rule (the Mannequins "move to their original positions" on reset). Placement is the module's call.
- `scripts/placement.mjs` already has `freeSpotInRect` for seeded, occupancy-aware placement.

## Design (owner approved 2026-12-25)

1. **`placeHazardParts(scene, anchorToken, row, { seed })`** in a new leaf `scripts/hazard-part-placement.mjs`. It creates the missing `count - existing` tokens from the anchor's own world actor (`actor.getTokenDocument` plus `scene.createEmbeddedDocuments("Token")`, as `stolen-items.mjs` builds its token), so every part shares the actor and `bindParts` accepts it as it stands. Each new token copies the anchor's size, disposition, hidden state and `dungeonSlot`/`trapHazard` flags and gets the row's name. Cells come from `freeSpotInRect` over the anchor's module room, seeded by the dungeon seed (the same dungeon places them the same way), never on an occupied or wall square.
2. **Two call sites, one function.** Generation: `populateSlotTrap` calls it after the spawn when the trap's reviewed row has `parts`. Join-time top-up: `joinHazard` calls it when the anchor's room holds fewer than `count` tokens of the actor, so a GM who dropped one token, or deleted one before the encounter, still gets the full set. Too many tokens stays a GM card (an extra token would be a guess, #3251).
3. **Every part is one combatant.** `joinHazard` returns "already" with the existing combatant's id when a sibling token of the same actor already has a hazard combatant in this combat, so a second part token never becomes a second combatant.
4. **Deletion during the encounter** keeps the GM card with a plain-words reason ("2 of 3 mannequin tokens found: place the third or delete the others"). The module does not re-create a token a GM deleted mid-fight. A destroyed part still stays at 0 HP.
5. **Home positions.** Each placed token's `home` for the stateful rows (#3581) is its placement cell, so the Mannequins' "original positions" reset has a record.
6. **#3690 (random spawn at activation).** No hazard in the hazards pack needs parts to appear at activation: both parts hazards have fixed decorations set up in the room. No activation-time spawn is built; the seeded placement above is the random placement the ticket asks about, and the same function is the one to call if a hazard turns up that needs it. This is stated on both tickets.
7. **Left out:** GM-card buttons for placing parts, and any re-creation of destroyed parts.

## Tests (live-shaped)

An unlinked Malevolent Mannequins and Telekinetic Swarm Trap token with the real pack actor:

- A room with one token gets two more, same `actor.id`; `bindParts` returns 3.
- A second run places nothing (idempotent).
- A room with 4 tokens places nothing and stays a GM card.
- Two part tokens that both trigger joins give one combatant.
- A seeded run gives the same cells twice, none occupied.

## Architecture impact

New leaf `scripts/hazard-part-placement.mjs`, imported by `scripts/dungeon-scene.mjs` and `scripts/hazard-turn.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
