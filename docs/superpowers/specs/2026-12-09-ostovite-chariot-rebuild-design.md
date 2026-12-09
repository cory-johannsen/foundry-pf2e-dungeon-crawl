# Rebuild an Ostovite's Bone Chariot (#1247)

**Issue:** #1247 — rebuild a destroyed bone chariot (10 minutes and a Small or larger skeleton), reverting the lost immunities, Bone Spike, size and weakness. Deferred from #1156.

**Builds on:** `docs/superpowers/specs/2026-10-10-ostovite-scuttle-away-design.md` (#1156), `scripts/ostovite-chariot.mjs` (`applyChariotDestroyed`, `chariotState`, `CHARIOT_DESTROYED_FLAG`, `CHARIOT_ONLY_FLAG`, the `chariotToken` flag, the `chariotEffect` item).

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: a GM-only token action with a skeleton confirmation.

## Summary

A GM-only "Rebuild bone chariot" action on a destroyed ostovite's token that reverses everything #1156 changed, after the GM confirms a suitable skeleton is present.

## Intent and why

The Monster Core 2 text says a new chariot needs "the skeleton of a Small or larger creature and 10 minutes". #1156 models only the destruction. Without a rebuild, a destroyed ostovite stays weakened for the life of the actor, including across later encounters.

## Goals, non-goals, anti-goals

- **Goals:** a complete, idempotent reversal of the destroyed state; a clear GM attestation; a chat line.
- **Non-goals:** automatic AI rebuilding, a skeleton detector, larger cooperative chariots, a Crafting check (the rules state none), changes to the destruction triggers or Scuttle Away.
- **Anti-goals:** players undoing chariot damage from a sheet; a half-reverted actor.

## Findings

The destruction (`applyChariotDestroyed`) writes: the `chariotDestroyed` flag; the Bone Chariot item's roll option switched off (removing the immunities); a `chariotEffect` item carrying the weakness 5 (mental, physical, holy) and Tiny size; a `chariotOnly` flag on Bone Spike; and the token's original width, height and art saved in the `chariotToken` flag. Each can be reversed. The module has no downtime or exploration-activity mechanism and cannot see a skeleton, so the rebuild must be GM-triggered.

## Approaches

1. **GM-only token action with a skeleton confirmation (chosen).**
2. Automatic rebuild in the AI turn logic. Needs a skeleton model and downtime concept the module lacks. Rejected.
3. An open actor-sheet button with no confirmation. Lets players undo the damage. Rejected.

## Design

1. **Entry point.** A GM-only "Rebuild bone chariot" option on the token HUD or context menu, shown only when `chariotState(actor)` is `destroyed`, the actor is not in an active combat, and the viewer is the GM.
2. **Confirmation.** A dialog: "Rebuilding takes 10 minutes and the skeleton of a Small or larger creature. Is one present?", with a checkbox "Advance the world clock 10 minutes" checked by default (the specifier's call, so a scene that does not track time can skip it). Confirming is the GM's attestation.
3. **Reversal (`rebuildChariot`).** The inverse of `applyChariotDestroyed`, in `scripts/ostovite-chariot.mjs`, with the same per-step try and log pattern, in this order: switch the Bone Chariot roll option back on; delete the `chariotEffect` item; clear `chariotOnly` on Bone Spike; restore the token's width, height and art from `chariotToken` and clear that flag; clear `chariotDestroyed` last, so a failed step can be retried and the marker never reads "intact" while a change is half-applied.
4. **Announcement.** A public chat line, "X rebuilds its bone chariot (10 minutes)", and a GM whisper recording the skeleton attestation.
5. **Idempotence.** An intact ostovite is a no-op; a retry after a partial failure re-runs only the steps still needing undoing.

## Error handling and edge cases

- A missing saved token size or art leaves the token as it is.
- A missing `chariotEffect` item is skipped.
- A step that fails is logged and reported to the GM; the destroyed marker stays, so the action can be run again.
- Time advance failing does not block the rebuild.

## Testing

`rebuildChariot` after `applyChariotDestroyed` restores every field, including a token with no saved size or art and an actor missing its effect; idempotence and retry after a partial failure; the menu gating (destroyed only, hidden in combat and for players); the clock checkbox advances 600 seconds when on and not when off.

## Architecture impact

None.

## Deployment impact

None.

## Left to the builder

Whether the entry sits on the token HUD or the context menu, and the dialog wording.
