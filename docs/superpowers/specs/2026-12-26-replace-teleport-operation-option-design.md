# Replacing the deprecated `teleport` operation option (#3820)

Refs #3820, #141, #87, #3581, #631, #3492. Date 2026-12-26.

## Problem

`DatabaseUpdateOperation#teleport` is deprecated since Foundry 13 and removed in 15. The module reads it in two places (`scripts/tracker-scripted-moves.mjs:30` `isScriptedMove`, `scripts/wall-of-fire-execute.mjs:257` `runWallCrossing`) and writes `{ teleport: true }` in about 25 scripted placements (the ticket lists them; re-run the grep in the plan). A plain `token.update({ x })` prints two warnings today and passing `{ teleport: true }` adds a third from Foundry. The module is Foundry 14 only, so nothing breaks yet; this is forward compatibility and console noise.

## What the v14.371 API docs say

(Read-only fetch of foundryvtt.com/api/v14.)

- `moveToken(document, movement, operation, user)` fires after the update on every connected client. `movement` has no action, teleport or displace field; `method` is one of `api`, `config`, `hud`, `dragging`, `keyboard`, `paste`, `undo`.
- `TokenDocument#_onUpdateMovement(movement, operation, user)` is protected; the docs say only "Post-process an update operation of a movement."
- `teleport` and `walls` are fields of an action descriptor in `CONFIG.Token.movement.actions`, used through `token.move()`.
- The docs name no replacement for `{ teleport: true }` passed to `update()`, and do not document what `updateToken` carries after a displace move.

## Design

1. **Detection stays on `updateToken` and the module marks its own moves.** The tracker guard (`guardTrackerMoveHooks`) wraps the tracker's `updateToken` entries and must return before the tracker's handler. `moveToken` and `_onUpdateMovement` run after the update, carry no action, and the second means wrapping a document class, so neither fits. The ticket's live evidence (#3492) is that a displace move reaches `updateToken` with no movement history, so the marker is the module's own operation option `pf2edcScripted: true`, broadcast to every client as `teleport` was. `isScriptedMove` checks it first, keeps the history-action fallback, and stops reading `options.teleport`. `runWallCrossing` takes the same predicate.
2. **One write helper in a new leaf `scripts/scripted-move.mjs`.** `placeToken(token, changes, options)` calls `token.move({ ...changes, action: "displace" }, { pf2edcScripted: true, ...options })`, the #631 form. A `movementAction` is never written through `update()` (it persists on the document, see `dungeon-follow.mjs:142-150`). An elevation-only change is not a move and uses `update(changes, { pf2edcScripted: true })`.
3. **Migration.** Every live call site in the ticket's list moves onto the helper, in batches. The `else` fallbacks after `if (typeof token.move === "function")` (`bond-lifecycle`, `mount`, `pleroma-spheres`, `forced-move-single`, `dungeon-combat.mjs:10283` and `:12636`) are deleted, since the module is Foundry 14 only. `troop-movement.mjs:339` passes `fromTroopFollow` as an extra option. `dungeon-combat.mjs` is frozen (#2388): its three sites become one-line call-throughs.
4. **A whole-scripts scan guard** fails on any `teleport: true` write or `.teleport` read in `scripts/`, with a small allow-list for the NPC-ability "teleport" entries (`npc-move-parse.mjs`, `npc-timed-self-state.mjs`, `exit-stage*.mjs` and similar), which are the game ability and not the update option.

## Plan Task 1: live probe (read-only, 14.371)

- Do custom operation options passed through `token.move()` reach `updateToken` on every client?
- Does a displace move still skip walls?
- Does the deprecation warning go away?
- If the options do not arrive, the fallback is `moveToken` with a module-side registry of token id and destination set just before the move. It is built only if the probe fails.

## Left out

Operation options read by other modules or by pf2e.

## Tests (live-shaped)

`isScriptedMove` with the marker, with the history action, and with a plain drag; the helper for a move, an elevation-only change and a token without `move`; one migrated site per batch; the scan guard.

## Architecture impact

New leaf `scripts/scripted-move.mjs` imported by about 20 modules. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload (module code under `scripts/`).
