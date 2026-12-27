# Chasm outline walls and fliers (#4008)

Refs #4008, #3955, #1043. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-26-generated-terrain-corridor-chasm-walls-design.md`, whose "Named limits" say players and a flying token are stopped by chasm walls (GM's call).

## What was checked (live, read-only, Foundry 14.371)

- Movement actions: every action except `displace` has `walls: "move"`. `fly`, `climb`, `swim`, `burrow`, `jump` and `blink` are all stopped by a move-blocking wall. A wall cannot be told to ignore fliers by movement mode.
- Wall fields: `c, move, sight, light, sound, dir, door, ds, doorSound, threshold, animation, levels, flags`. `levels` is a Scene Levels binding. There is no elevation or movement-action field.
- Scene Levels: the live scene has 1 level. The v14 API pages do not say whether a wall bound to a level ignores a token whose elevation is outside that level's range, so that behavior is unverified.
- Region behaviors: the v14 list has no movement-blocking type (only `ModifyMovementCost`), and no documented way to cancel a move from a Region. The module's own `terrain` behavior (#973; `appliesToModes`, `exemptIfSpeed`) sets difficulty and passability labels and does not block.
- Detecting a flier: `movementAction` is never persisted on a token (see `scripts/mountain-stance.mjs`, `scripts/scripted-move.mjs`), so it is knowable only during a move. What persists is `elevation`. The actor's fly Speed is `system.movement.speeds.fly`. PF2e has no "flying" condition; levitation comes from effects.

## Decision (owner approved 2026-12-26)

Keep the chasm walls blocking for everyone for 1.0.

1. The Region option is dropped: it needs a move-cancelling behavior the API does not document and would lose the wall collision the generated dungeon's AI pathing relies on (#3955 chose walls for that reason).
2. The level-bound wall is the only flier-aware route and depends on the unverified rule, so it is a Plan Task 1 experiment, not a promise: on a scratch scene (it writes a wall) put one test wall on a second level and check whether a token above the level's range crosses it. If it does, the plan adds a `levels` binding to chasm walls (in `buildChasmWallData`) and the same flier test (`elevation > 0`, or a fly Speed in use for the move) to the pathfinder; if not, nothing changes.
3. Deviation from the rules as written, recorded for the owner: no PF2e text found says a chasm blocks fliers; a chasm is a fall hazard to non-fliers. Blocking fliers stays only as a named, owner-approved limit.
4. The GM override stays and is documented: a GM can move a flier across with the scripted move (`displace`), which skips walls. No AI "fly over" move is added, because it would bypass every other wall too.
5. AI interaction: the AI paths around chasm walls like any wall, so it never plans a crossing the walls forbid.

## Left out

AI-chosen flights over a chasm; fall damage for walkers (the walls make falling impossible).

## Tests

The wall data keeps `move: NORMAL` and the `generatedTerrainWall` flag; if the experiment passes, chasm walls carry the level binding and a flier test reads `elevation` and the move's action.

## Architecture impact

None.

## Deployment impact

None if no `levels` binding is added; world reload (module code under `scripts/`) if it is.
