# storeGrab settles the old carry block (#1907)

Refs #1907, stays open as the tracker.

**Builds on:** #1385 (`docs/superpowers/specs/2026-12-09-npc-carry-grabbed-design.md`), `scripts/dungeon-strike-riders.mjs` (`storeGrab`, `settleCarry`, `clearGrab`).

## Problem

`storeGrab` overwrites `grabs[grabber.id]` with the new target's record. It keeps the carry block only when the target is unchanged (`keepsCarry`). When the previous record is for a different target, the old record's `carry` block (`restoreElevation`, `encumberedApplied`) is dropped unsettled: the old captive never gets its elevation back and the module-applied Encumbered is never removed.

## Approaches

1. **Settle the old carry before overwriting (chosen).** Reuses `settleCarry`, which `clearGrab` already calls.
2. Also remove the old target's Grabbed condition. Raises separate rules questions (improved-grab holding two creatures; one record per grabber), so it is ticketed as #1917 instead.

## Design

1. In `storeGrab`, when `previous` exists with a different `targetId` and a `carry` block, `await settleCarry(combat, grabber.id, previous)` before the new record is written. The same-target `keepsCarry` path is unchanged.
2. Settling runs before the flag write. Its steps are isolated as `settleCarry` already isolates them, so a failure logs and never blocks the new grab. Encumbered comes off the carrier first so a new carry on the new target (which reapplies it if the ability says so) is not stripped.
3. `restoreCaptive` stays true: the old captive is still in the fight.

## Testing

- A carrier carrying A re-grabs B: A's elevation is restored, the module-applied Encumbered is removed, and B's record has no carry block.
- A re-grab of the same creature keeps its carry block.
- A record without a carry block is untouched.
- A failing elevation update does not stop the new record being stored.

## Not included (ticketed)

- The old captive's orphaned Grabbed condition: #1917.

## Architecture impact

None.

## Deployment impact

None.
