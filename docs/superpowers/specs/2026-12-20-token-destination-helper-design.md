# Hooks that read `tokenDoc.x/y` at `updateToken` see the old position during a v14 move (#3178)

Refs #3178, #2586, #3177. Builds on `scripts/devoted-guardian.mjs` (#3177's `movementDestination` and `pendingArrivals`), `scripts/troop-defence.mjs`, `scripts/wall-of-fire-execute.mjs`.

## Problem

In Foundry v14, `updateToken` fires once when a move starts. The token document keeps its old position until the movement animation lands, with no later `updateToken`. The destination is only in the payload: top-level `x/y`, `_movement`, or the last `_movementHistory` waypoint. Live evidence: #2586 (Devoted Guardian) missed because the hook saw the old `x` while `changes` carried the destination. #3177 fixes the ward only. Other hooks that read `tokenDoc.x/y` at or after `updateToken` are probably exposed.

## What was checked

Wall of Fire's `updateToken` reads `tokenDoc.x/y` for the crossing's `to` and stores it in `lastSeen`; Troop Defence's adjacency check reads each token's document position. Both are exposed to the stale position by source reading. The other probable sites (`trap-combat` ~605-619, `hazard-reaction-runtime` ~337-350, `blindheim-light` ~375-392, `npc-aura-enter` ~276-330, `submerged-regions` ~150, `cover-indicator`, `bond-lifecycle` ~337-352) and the unclear ones (`flanking-indicator`, `dungeon-follow` x2, `guardian-defenses`) are NOT confirmed. The ticket forbids migrating a hook on source reading alone.

## Design

1. **A shared module `scripts/token-destination.mjs`**, extracted from #3177's code (the plan waits for #3177 to merge, then moves the code and re-points `devoted-guardian.mjs` to it). Exports:
   - `movementDestination(changes)`: pure, as #3177 wrote it.
   - `noteArrival(tokenDoc, changes)`: stores the destination in one shared pending map.
   - `positionOf(tokenDoc)`: returns `{x, y, width, height}` with the pending destination laid over the document; the entry drops once the document has caught up or the token is deleted.
   - `forgetArrival(id)`.
2. **No hook-ordering dependence.** Each migrated handler calls `noteArrival` itself, idempotently, as its first step, then reads positions through `positionOf`. A later handler (a debounced one) sees the destination too.
3. **Migration is row by row, gated live.** The plan carries a table of the sites above, each with a status. A row moves from "unconfirmed" to "confirmed" only after the ops-verifier reproduces the stale position live in the `zz` scratch scope. Only confirmed rows change; a row that does not reproduce stays untouched and is recorded as such. Order: Troop Defence and Wall of Fire first, then the rest in the ticket's order. Each confirmed row is its own plan task with its own test.
4. **Wall of Fire:** `to` comes from `positionOf`, and `lastSeen` stores the destination, not the stale document position.
5. **UI-only rows:** `cover-indicator` is a badge, so it is migrated only if its live check shows a visibly wrong badge.

## Left out

Changing the v14 animation behaviour; any row the ops-verifier cannot reproduce; a global lint for `tokenDoc.x` reads (too noisy to be a useful test).

## Owner-review points

The live-confirmation gate, kept as the ticket states: each row waits on the ops-verifier.

## Testing

The pure helper with the live v14 payload shape (document holds the old position while `changes` carries the destination; `_movement` only; `_movementHistory` only) next to a plain `{x, y}` payload. Troop Defence and Wall of Fire each get a red test where the document is stale.

## Architecture impact

A new `scripts/token-destination.mjs` imported by the migrated hooks; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` changes: a world reload after each merge.
