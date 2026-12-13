# Toss for the Long-horned Bison and the Beheaded Bison (#2312)

Refs #2312, stays open as the tracker. Left out of #1893 (`docs/superpowers/specs/2026-12-12-skill-check-trigger-reactions-design.md`). Texts are from pf2e 8.7.2 (Quest for the Frozen Flame bestiary, book 2: Long-horned Bison, level 6; Long-horned Bison Beheaded, level 2).

**Builds on:** the reaction framework (`scripts/npc-reactions.mjs`: the `proximityEndTurn` trigger Slink uses and the `ownStrikeHit` trigger), the maneuver executor (`executeManeuverCandidate` in `scripts/dungeon-combat.mjs`) and the forced-move code (`scripts/area-move.mjs`).

## Problem

- **Long-horned Bison, Toss** (reaction): "Trigger: a creature ends its movement within reach of the bison's horn Strike. Effect: the bison attempts to Shove the triggering creature with its horns. The bison can't Stride after the triggering creature on a success or critical success."
- **Long-horned Bison Beheaded, Toss** (reaction): "Requirements: the beheaded's previous action was a horn Strike that dealt damage to its target. Effect: the beheaded tosses its head, attempting to move the target creature into another space within reach of its horns. It rolls an Athletics check against the target's Fortitude DC. On a failure, the target remains in place."

The two texts differ, and neither is in the reaction table.

## Approaches

One sensible way: two reviewed reactions on triggers the framework already has. A new trigger would duplicate them.

## Design

1. **The entries.** Two reviewed reactions matched by name and pinned by description hash, one per creature; a changed text disables each. Both are named Toss, so the hash tells them apart.
2. **Long-horned Bison Toss.** On the existing `proximityEndTurn` trigger (a creature ends its movement within reach of the horn Strike). The bison attempts to Shove the triggering creature through the maneuver executor with the `shove` slug and the horn's Athletics modifier. The text's "can't Stride after" is a card note, since the reaction grants no Stride. The reaction is spent once per round.
3. **Beheaded Bison Toss.** On the existing `ownStrikeHit` trigger, offered after the bison's own horn Strike that dealt damage. The bison rolls Athletics against the target's Fortitude DC. On a success the target is moved into another space within reach of the horns; on a failure it stays.
4. **Choosing the space.** A free cell within the horn's reach, preferring one where the target is flanked by the bison's allies, else any free cell within reach; never a cell occupied or blocked by a wall or impassable terrain, and never one that takes the target out of the bison's reach. The move is a forced move through the module's forced-move code, so a drop-off or hazard in the new space applies as it does for other forced moves.
5. **The decision.** The AI decides each reaction for itself; a player is never the reactor, since both are monsters.
6. **Display.** The card names the bison, the target, the Shove or Athletics result and the space the target is moved to, or says it stays.
7. **Left out.** Anything beyond the card note for the Stride limit, and choosing the space by the party's formation beyond the flanking preference.

## Owner-review points

The space-choice rule in point 4 is this spec's call, since the text says only "another space within reach". The plan confirms the maneuver executor can be called from a reaction.

## Testing

The Long-horned Toss is offered when a creature ends its movement within reach of the horn and not otherwise, rolls the Shove and applies its degree, and is spent once per round. The Beheaded Toss is offered only after its own horn Strike that dealt damage, rolls Athletics against Fortitude, moves the target to a free cell within reach on a success and leaves it on a failure; a blocked or occupied cell is never chosen. A changed text disables each entry. Fixtures carry the live shape of the reaction triggers, the Strike result and the token cells as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
