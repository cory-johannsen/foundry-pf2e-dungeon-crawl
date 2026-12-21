# Troop Movement: the other segments follow (#3512)

Refs #3512, #3495, #2530. Date 2026-12-21.

## Problem

After #3495 a troop is one combatant. The AI driver moves and attacks from `combatant.token` (pf2e's getter: the first segment), so the other segments stay behind and the troop comes apart. Before #3495 each segment moved itself as its own combatant.

## Real text (pf2e `TroopMovement`, NPC Core pg 231)

"Whenever a troop moves, you move one of its segments and the other segments follow behind it. At the end of the movement, you can group the other segments adjacent to the one you moved as you see fit, provided none of them moves farther than the moving segment. If you choose not to move the troop any distance, you can instead reshape the position of all the segments as long as one stays in place." Troop Defenses: segments are 10 ft squares and must stay contiguous (5 ft of shared edge; diagonal adjacency does not count).

## Design (owner approved 2026-12-21)

1. **`scripts/troop-movement.mjs` (new).**
   - `planFollow({ segments, moverId, from, to, blocked })`, pure. Every other segment gets the mover's displacement, so the formation translates. That meets RAW's end state by construction: contiguity is preserved and no segment moves farther than the mover.
   - If a translated cell is blocked (wall, occupied, off-map), a search re-seats that segment: a free cell, edge-adjacent to a placed segment, no farther than the mover's distance, minimising total movement, keeping the whole troop contiguous. If no legal layout exists nothing moves and the GM gets a whisper.
   - `isContiguous(cells)`: 4-neighbour edge sharing only.
2. **One trigger for every driver.** An active-GM `updateToken` handler registered in `module.mjs`: when a troop segment's x or y changes during this module's combat, the others follow. The AI Stride, a player's drag and a GM drag all arrive the same way (one segment token moved). Followers move with `teleport: true` (the #141 lesson: ordinary updates are wall-collision constrained) and an `fromTroopFollow` option so the hook never re-enters.
3. **Reshape.** A GM-only token HUD toggle, "Reshape troop (no follow)", disables the follow for that troop so the GM can place segments freely while the troop does not move (RAW: one segment stays put; the GM checks that). It clears at turn end so it cannot stick. This is the specifier's call: the module cannot tell a reshape from a move by the drag alone.
4. **Reuse.** The segment set comes from `troopTokens`/`segmentViews` (`scripts/troop-segments.mjs`, #2530); the blocked-cell test is the checker the AI stride planner already uses. Nothing goes in `scripts/dungeon-combat.mjs`.
5. **Limits, recorded.** Followers trigger no reactions and pay no terrain cost, because the text says neither. Out of combat there is no follow, matching pf2e.

## Tests (live-shaped)

Unlinked tokens with synthetic actors, `flags.pf2e.troop` an object `{ id, linked }`, a token-less combatant (#3511). Cases: a 4-segment troop moving 3 squares east translates intact; a blocked cell is re-seated and the layout is contiguous; no legal layout leaves the troop and whispers; the reshape toggle suppresses the follow; a diagonal-only layout is rejected; a follower's own update does not re-trigger.

## Architecture impact

New `scripts/troop-movement.mjs`, imported by `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
