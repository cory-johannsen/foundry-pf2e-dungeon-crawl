# Removing flag keys that Foundry's merge would keep (#2137)

Refs #2137, #1672, #1574. Builds on `forcesWriteValue` (`scripts/force-hostility.mjs`), the grab store (`scripts/dungeon-strike-riders.mjs`), `scripts/inhabit-body.mjs` and `scripts/afflictions.mjs`.

## Problem

From #1672: Foundry's `setFlag` and a flag `update` merge objects, so a key dropped from the object you send stays stored; a removal needs a `-=key` marker. `forcesWriteValue` already builds those markers by comparing the previous and next values. Each site flagged by the ticket, and the scan around it, checked against the code:

1. **`clearGrab`** (`scripts/dungeon-strike-riders.mjs`): safe. `writeGrabs` passes through `forcesWriteValue(readGrabs(combat), next)`, which emits `-=grabberId`. No change.
2. **`huskRecord`** (`scripts/inhabit-body.mjs`): a real bug. It drops `inhabitedBy` by object rest and the result goes to `token.setFlag(MODULE_ID, "corpse", ...)`, so `inhabitedBy` stays stored and the husk is still marked inhabited.
3. **The affliction marker** (`scripts/afflictions.mjs`): a real bug the ticket did not list. `enterStage` does `delete record.onsetUntil`, `delete record.onsetStage` and `delete record.lockedCondition`, and `writeMarker` then calls `marker.update({ "flags.<module>.affliction": record })`, which merges. The stale `onsetUntil` stays and the turn loop (`record.onsetUntil != null && now >= record.onsetUntil`, line 410) would re-enter `onsetStage` on later turns; a stale `lockedCondition` would keep #1663's lock after the stage moves on.
4. **Safe:** the applied-conditions write in `scripts/combat-leaves.mjs` (through `forcesWriteValue`), the swallow record (`{ unset: true }`), the `dungeonRuns` world setting in `scripts/dungeon-runner.mjs` (a setting replaces its value) and `scripts/form-strikes.mjs` (reads only). The force-table edits in `scripts/force-hostility.mjs` are re-checked by the plan.

## Design

1. **A shared removal helper.** The `-=key` logic moves from `force-hostility.mjs` into a small neutral module `scripts/flag-write.mjs` as `withRemovalMarkers(prev, next)`; `forcesWriteValue` calls it, so forces behave as before. The husk write and `writeMarker` use it with their previous and next values.
2. **A shared merging test fake.** `tests/helpers/merging-flag-store.mjs` implements `setFlag`, `unsetFlag` and `update` with dotted keys the way Foundry does: recursive object merge, arrays replaced, `-=key` deletion. Existing fixtures that replace the whole value (the aura-enter fixture says so) are why this shape passed CI.
3. **Tests first.** Each site gets a failing test against the merging fake (the husk keeps `inhabitedBy`; the marker keeps `onsetUntil` and `lockedCondition`), then the fix. `clearGrab` gets a passing test that pins its current behaviour. The grab, inhabit and affliction test files move to the merging fake.
4. **The scan.** The plan runs the same grep the spec used (`delete x[...]`, object-rest key drops, spread-minus) over `scripts/` and `tools/agent-service/`, checks each hit's write path and records the result in the PR description. Anything else found that is real is fixed the same way; anything bigger is ticketed through the reporter.
5. **Live check.** An existing affliction marker on the live world can be read to see whether it carries a stale `onsetUntil`; the ops-verifier asks the owner for that read.

## Owner-review points

The affliction finding widens the ticket beyond the two sites it named, in the same shape.

## Testing

As in design point 3, plus a test that `forcesWriteValue`'s results are unchanged and a test of the merging fake itself against known Foundry cases (nested removal, array replacement, `-=` on a missing key). Fixtures carry the live shape of a token's `corpse` flag and an effect's `affliction` flag as well as the existing shapes.

## Architecture impact

A new `scripts/flag-write.mjs` with two importers; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` changes: a world reload after the update.
