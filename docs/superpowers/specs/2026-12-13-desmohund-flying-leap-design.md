# Desmohund Flying Leap, Glide and staying aloft (#2316)

Refs #2316, stays open as the tracker. Left out of #1898 (`docs/superpowers/specs/2026-12-12-move-multi-strike-riders-design.md`). Texts are from pf2e 8.7.2 (Desmohund, Shades of Blood bestiary, book 1, level 1).

**Builds on:** the module's Leap movement (`planLeapMove` and `walkLeapMove` in `scripts/dungeon-combat.mjs`), the fall code (`fallDamage` and `resolveForcedMoveHazards` in `scripts/area-move.mjs`) and the `deps.fallReduction(target)` seam that #2592's plan adds (`docs/superpowers/specs/2026-12-13-cat-fall-design.md`).

## Problem

- **Flying Leap** (2 actions): "The desmohund Leaps 10 feet into the air and then Glides." It shares a name with the Wereant Disciple's Flying Leap, which is a different ability.
- **Glide** (1 action, move): "The desmohund glides through the air, moving 5 feet toward the ground and up to 30 feet forward. Provided the desmohund spends at least 1 action Gliding each round, they remain in the air at the end of each turn. When determining damage from falls, a desmohund always treats falls as if they were 20 feet shorter."

The module has Leap movement and a token `elevation`, but no Glide, no stay-aloft rule, and falls only for forced moves and carry drops.

## Approaches

1. **Flying Leap together with Glide, the stay-aloft rule and the 20-foot fall reduction (chosen).**
2. Flying Leap as a plain Leap. The token would end on the ground and the ability would have no effect on the board. Rejected.
3. Model all flight generally. A much larger piece of work affecting every flier. Rejected.

## Design

1. **The entries.** Flying Leap and Glide are reviewed entries pinned by name and description hash; a changed text disables each. Costs are read from `system.actions.value`. Flying Leap's hash tells it apart from the Wereant Disciple's, whose entry is untouched.
2. **Flying Leap.** The token rises 10 feet (elevation +10), then Glides, as one 2-action candidate, using the Leap movement for the first part and the Glide step for the second.
3. **Glide.** A 1-action move candidate: up to 30 feet forward and 5 feet closer to the ground (elevation minus 5, never below 0) through the existing movement code. Also offered on its own, since it is the desmohund's own ability. The forward cell is chosen toward the nearest enemy, as other move candidates do, stopping short of anything blocking.
4. **Staying aloft.** A per-turn flag records that the desmohund glided this turn. At the end of its turn, if its elevation is above ground and it did not glide that turn, it falls to the ground; a creature that glided keeps its elevation.
5. **The fall.** The fall uses `fallDamage` through the `deps.fallReduction(target)` seam. The desmohund's own text, "treats falls as if they were 20 feet shorter", is a second source of reduction read from the Glide entry, added in the same place as Cat Fall's. At a 5 to 10 foot elevation that means no damage and no Prone. This spec depends on #2592 landing first.
6. **When the AI uses them.** Flying Leap to cross difficult terrain or close with an enemy more than a Stride away; Glide as the cheap way to stay aloft and close, its 5-foot descent lowering the elevation each use; neither is offered while Immobilized or with no forward cell.
7. **Display.** The card names the leap height, the glide distance, the elevation reached, and any fall at the end of the turn with its reduction.
8. **Left out.** General flight for other creatures, aerial combat modifiers, and the effect of elevation on reach or line of sight.

## Owner-review points

The end-of-turn fall depends on a turn-end hook that sees the per-turn glide flag, which the plan confirms. The AI's choice rule in point 6 is this spec's call.

## Testing

Flying Leap raises the token 10 feet and glides up to 30 feet forward, ending 5 feet lower than the peak; Glide alone moves up to 30 feet and lowers the elevation by 5 and never below 0. A desmohund that did not glide and is above ground at the end of its turn falls, with the 20-foot reduction leaving no damage from 5 to 10 feet; one that glided stays up. The Wereant Disciple's Flying Leap is unaffected. A changed text disables each entry. Fixtures carry the live shape of token elevation, the per-turn flag and the fall dependencies as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
