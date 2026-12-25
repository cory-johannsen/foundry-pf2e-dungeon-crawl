# Warding Shift: a single-creature forced move and a free Step (#3671)

Refs #3671, #3377, #3650. Date 2026-12-25.

## What the pack says (pf2e 8.7.2)

Warding Shift (Knight, pathfinder-npc-core/courtier/knight.json; Hellknight Field-Maralictor, hellbreakers-bestiary; identical wording), 1 action. Requirements: "The knight is adjacent to a willing ally". Effect: "The knight moves an adjacent willing ally 5 feet in any direction and can Step into the space the ally vacated." The Step is optional ("can") and happens inside the ability, so it costs no action. The Step action's own text exempts it from reactions triggered by move actions.

## What the module has

- The offer exists: `grabSaveCandidates` builds the ally pool for `cardKind: wardingShift` (`scripts/willing-card-abilities.mjs`, #3377). An NPC ally counts as willing; a PC ally needs `isWilling`. The move and the Step are a GM note.
- `scripts/area-move.mjs` has legal-cell and direction helpers (`planPush`, `scoreAreaMove`, the hazard-cell checks), but only for pushes away from a source; `pushTokenAwayWithSteps` only pushes straight away.

## Design (owner approved 2026-12-25)

1. **The AI picks the ally's destination cell.** Candidates are the 8 neighbours of the ally's square, filtered by what the module already checks: a free square, no wall between, passable terrain, not a hazard cell and not lava. From the legal cells the AI takes the best by a preference order (specifier call; the text gives none): (1) not in a hazard or damaging region (the filter); (2) the cell with the fewest foes able to reach the ally; (3) the cell nearest another ally, so the ally is not isolated; (4) the first cell in the grid's fixed order, so the result is repeatable.
2. **The Step, taken when it helps (specifier call).** The user Steps into the vacated square unless that square is a hazard cell or would put the user in reach of more foes than it stands in reach of now; otherwise it stays put. The Step moves exactly 5 ft (the vacated square is adjacent by construction) and triggers no reactions, per the Step text.
3. **The ally's move triggers nothing.** It is a forced reposition, not a move action; Reactive Strike and similar triggers are not offered for it.
4. **No legal cell means no offer.** The ability is offered only when the user is adjacent to a willing ally with at least one legal destination. The old GM-note fallback goes.
5. **One execution path, written through the module's token mover.** Both moves use the same teleport-style position write the module uses for forced moves (no wall-collision drift), and the ability posts one card: "the knight moves <ally> 5 ft <direction> and Steps".
6. **A reusable primitive.** `scripts/forced-move-single.mjs` exposes `chooseForcedCell` (the legal cells, and the pick) and `moveCreatureTo`. Windstorm's push (#3650) can reuse them later; it is not built here, and this spec names it as the next consumer.
7. **Both reviewed hashes (Knight and Field-Maralictor) execute.** The `wardingShift` rows keep their `descriptionHash` pins; a changed text turns the row back into a card.

## Tests (live-shaped)

An unlinked Knight, with an NPC ally and a PC ally, and foes around:

- It is offered only next to a willing ally with a legal cell; a PC ally who is not `isWilling` is never a target.
- The ally ends 5 ft away on a legal cell, never in a hazard, a wall or an occupied square.
- The Step puts the knight into the vacated square unless that increases the foes in reach.
- No reaction is offered for either move.
- A changed text keeps the row a card.

## Left out

Windstorm's area push (#3650) and any other forced move; they can reuse the new primitive in their own plans.

## Architecture impact

New `scripts/forced-move-single.mjs`, imported from `scripts/willing-card-abilities.mjs` and the card executor, using `scripts/area-move.mjs`' cell checks. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
