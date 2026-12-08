# Post-Save Immunity on the Effect List (#1210)

**Issue:** #1210 — show the post-save temporary immunity on the effect list so players and the GM know when a creature can be affected again. Deferred from #1096. Follow-up: #1817.

**Builds on:** `docs/superpowers/specs/2026-10-09-curse-suppression-and-removal-design.md` (#1096), `setNpcAbilityImmunityUntil` and `setNpcAbilityTurnImmunity` in `scripts/dungeon-combat.mjs` (#915/#935/#1097), the `abilityImmunity` actor flag (#1056), and `applyTimedEffect` (#935).

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose a display-only mirror, with the persistence gap filed as #1817.

## Summary

After a save, many NPC abilities make the target temporarily immune (for example Curse of Darkness: 1 minute). The module records that as flags on the Combat document (`npcAbilityImmunity`, `npcAbilityTurnImmunity`) and, for #1056's heals, as an actor flag (`abilityImmunity`). Players cannot see any of it. This adds a matching informational effect on the target so the effects list shows when the target can be affected again.

## Intent and why

Players and the GM should be able to see when a creature can be cursed or otherwise targeted again, without reading flags.

## Goals, non-goals, anti-goals

- **Goals:** an "Immune: <ability>" effect at each of the three recording points; the effect shows the time remaining; it is cleaned up with the combat-scoped effects.
- **Non-goals:** moving the gating to read the effect (#1817); immunities outside those three recording points; any player-facing text beyond the effect.
- **Anti-goals:** changing which targets an ability may affect; a failure to create the effect blocking the immunity itself.

## Findings

Post-save immunity is a flag on the Combat document keyed by ability item then target combatant (worldTime expiry, or a round and turn expiry for "until the start of the source's next turn"), plus an `abilityImmunity` actor flag for #1056. Both Combat flags disappear when the combat is deleted, so even a 1-day window is forgotten. `applyTimedEffect` (#935) creates tagged timed effects that are cleaned up with the other combat-scoped agent effects.

## Approaches

1. **Display-only mirror (chosen).** The gating is untouched; the effect is informational; the persistence gap is filed as #1817.
2. Make the effect the source of truth now. Rules-correct for 1-day windows, but changes how every ability decides whether a target is immune and carries real regression risk. Rejected for this ticket; it is #1817.

## Design

1. **When it runs.** Wherever a post-save immunity is recorded (the worldTime windows, the round and turn windows, and the `abilityImmunity` actor flag), the module also creates a matching effect on the target through `applyTimedEffect`.
2. **The effect.** "Immune: <ability name>" with a duration matching the window (for example 1 minute, or until the start of the source's next turn). Its description names the source creature and says the target cannot be affected by that ability again until the window ends. It appears in the PF2e effects list for the target's owner and the GM with the time remaining.
3. **Gating unchanged.** The combat-flag and actor-flag checks stay as they are, so no ability's behavior changes.
4. **Lifecycle.** The effect is removed when its window expires and at combat end. A re-application inside an existing window refreshes the existing effect, not a duplicate.

## Error handling and edge cases

- A failure to create the effect is logged and never blocks the immunity.
- A target with no actor is skipped.
- Two sources of the same ability on one target get separate effects (the source is part of the effect's identity).

## Testing

Each of the three recording points creates one effect with the right name and duration; a re-application refreshes it; the gating decisions are unchanged; expiry and combat end remove the effect; a failing creation does not block the immunity.

## Architecture impact

None, unless the builder adds a file.

## Deployment impact

None.

## Left to the builder

The effect's exact wording and icon; where the mirror helper lives; how a turn-based window maps to a PF2e effect duration.
