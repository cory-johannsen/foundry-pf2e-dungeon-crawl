# Flash Web: the sickened lock (#1663)

Refs #1663, stays open as the tracker. Follow-up to #1103 (`docs/superpowers/specs/2026-10-10-affliction-save-abilities-design.md`).

**Builds on:** #1612 (`scripts/unveil-secret.mjs`, the Frightened lock), #1103/#1097 (`scripts/npc-ability-overrides.mjs`), #1104/#1611 (the `escapeMistCandidates` and `escapeRuneCandidates` pattern in `scripts/area-move.mjs`), `scripts/save-outcome-effects.mjs`.

## Scope

Flash Web (Shriezyx, 2 actions, Reflex DC 20, 30 ft): on a failure the target becomes Immobilized, exposed to numbing toxin and Sickened 1, and "can't reduce its sickened condition until it Escapes (DC 20)". The save, Immobilized, exposure and Sickened are modeled; the lock is only a GM note (the #1103 gmNoted exception). This spec models the lock. Steal Breath's gaps are #1664 and #1665.

## Approaches

1. **Generalize #1612's lock to a named condition, add a Flash Web marker and an Escape candidate (chosen).**
2. Keep the GM note. It was a temporary exception, and the lock is the only part of the text not enforced. Rejected.
3. A Sickened-only lock written separately. Duplicates the handlers and drifts from Unveil Secret. Rejected.

## Design

1. **Generalized lock.** The #1612 handlers read the locked condition from the marker's `lockedCondition` instead of assuming Frightened: `isConditionLocked(actor, slug)` (with `isFrightenedLocked` kept as a wrapper), and `shouldBlockConditionChange` and `shouldBlockConditionDelete` take the slug. The module's own end-of-turn decay checks the lock as it does for Frightened. Unveil Secret behaves exactly as before. A GM is never blocked and deleting the marker is the GM's escape hatch.
2. **Flash Web marker.** A failed or critically failed Flash Web adds a "Flash Web" marker effect with `lockedCondition: "sickened"`, `escapeDc: 20` and the source's identity, no timer. It is created through the save-outcome path with a new `flashWeb` outcome kind in `scripts/save-outcome-effects.mjs`. A repeat use by the same source replaces its stale marker, as Unveil Secret does. The GM note is removed.
3. **Escape.** AI creatures get an `escapeWeb` candidate in the shape of the mist and rune ones: 1 action, Athletics or Acrobatics against DC 20. A success removes Immobilized and the marker; the Sickened stays at its current value but can now be reduced. For a player-controlled target, a successful system Escape action against a marked creature also frees it, if the existing check wrapper (`scripts/check-roll-install.mjs`) can see the Escape action's outcome. The plan confirms that; if not, the marker's description tells the player and the GM deletes the marker.
4. **Entry.** The Flash Web override in `scripts/npc-ability-overrides.mjs` drops its `gmNote` and gains the `flashWeb` outcome on failure and critical failure. It stays pinned by `verifiedText`. The #1103 audit fixture shows the lock as modeled.

## Testing

The lock cancels a lowered Sickened value while the marker lives, cancels deleting Sickened for a non-GM user, and never blocks a GM; Unveil Secret is unchanged for Frightened; a failure and a critical failure create the marker and a success does not; a repeat use replaces the stale marker; the Escape candidate is offered only to a marked creature, a success frees it and a failure leaves it; the player-side Escape frees it if the wrapper can see the outcome; the verified-text pin and the audit fixture pass.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None.
