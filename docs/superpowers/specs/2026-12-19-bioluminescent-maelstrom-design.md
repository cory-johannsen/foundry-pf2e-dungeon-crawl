# Bioluminescent Maelstrom aura (#2545)

Refs #2545, #2266, #1574. Builds on #2145 (`scripts/npc-aura-save.mjs`), #1078 (`auraCenterOf`), #1817 (`npcAbilityImmunity` actor flag), #933 (`whileCondition` expiry), #1784 (`sourceFamily`/`sourceActorId`).

## Problem

The Warden of Oceans and Rivers (level 22, howl-of-the-wild-bestiary) has a 30 ft aura: Will DC 45 (`area-effect`, `inflicts:dazzled`), difficult terrain, a save on entering, 24-hour immunity on a success, Dazzled for 1 round plus a first-action pull toward the warden on a failure, and on a critical failure Dazzled while in the aura, a pull at each turn start in the aura and a new save at the end of the turn. Nothing in the module models it.

## Design

1. **Reviewed row.** A new table `data/npc-aura-enter-table.json`, matched by item name and `descriptionHash` (a changed text disables the entry; duplicate name+hash forbidden). The row holds DC 45, radius 30, the immunity window, and per-degree effects. The validator rejects a row whose DC or radius disagrees with the item's own text. It is a sibling of the #2145 end-of-turn table and reuses its creature filter, radius test, displaced aura centre and save roll.
2. **Radius.** 30 ft plus any area bonus stored on the warden's effect by #2266 (All Are One); 0 when absent.
3. **Triggers.** (a) A creature's token newly inside the radius after a move (its own, or the warden moving onto it), judged against the position before the move; one save per entry. (b) Start of the turn of a creature inside the aura with a critical failure in force, which re-applies the pull. GM client, module combats only. Never throws.
4. **Immunity.** A success or critical success grants 24-hour immunity to that warden's aura via the #1817 flag keyed by the warden's token UUID; an immune creature skips the aura, including at turn start.
5. **Failure.** Dazzled until the end of its next turn; a "must use its first action to move as close to the warden as possible" marker and card line. The module does not force the move.
6. **Critical failure.** Dazzled while in the aura (`whileCondition`, removed on leaving); the pull marker at each turn start in the aura; a new save at the end of its turn, a success ending the effect and granting the 24-hour immunity.
7. **Difficult terrain.** A card note only (no aura terrain layer; the system handles movement cost).
8. **Flagging.** Dazzled carries `sourceFamily` and `sourceActorId`.
9. **Left out.** Forcing the move; other enter-trigger auras (reporter ticket if wanted).

## Owner-review points

The pull is a marker and card line, not an automatic move. "Enters" is judged by position after each move, so a creature crossing the aura mid-move without stopping inside is not caught.

## Testing

Entry rolls once and not again while inside; radius includes the #2266 bonus; success grants the window and an immune creature skips; failure and critical failure apply their own conditions and markers; critical failure is removed on leaving and re-pulled at turn start; the end-of-turn re-save ends the effect. The bearer, a defeated bearer and a non-module combat run nothing. Fixtures carry the live shape of tokens, condition items and flags as well as the compendium shape.

## Architecture impact

One new script and one data table; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
