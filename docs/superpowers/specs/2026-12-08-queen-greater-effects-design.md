# Lampad Queen and Hesperid Queen Greater Effects (#1214)

**Issue:** #1214 — model the ongoing effects #1097 left as GM notes: the Lampad Queen's removed flat check to end confusion, and the Hesperid Queen's one-hour departure followed by forgetting. Deferred from #1097.

**Builds on:** `docs/superpowers/specs/2026-10-09-aura-linked-save-abilities-design.md` (#1097), `scripts/npc-aura-linked-abilities.mjs` (the Lampad and Hesperid Focus Beauty entries, `greater`, `degree`, `cond`, `auraMarker`), `docs/superpowers/specs/2026-10-09-ai-npc-custom-save-outcomes-design.md` (#987's `memoryLoss`), `scripts/save-outcome-effects.mjs`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: Fleeing for 1 hour plus a memory-loss marker for the Hesperid Queen.

## Summary

Focus Beauty's greater effect (a target already affected by the aura that fails) is a GM note today for the Lampad Queen and the Hesperid Queen. This models both in the existing reviewed entries, with no new mechanism.

## Intent and why

The greater effects are the point of Focus Beauty for these two queens. A GM note leaves the main consequence unenforced.

## Goals, non-goals, anti-goals

- **Goals:** the Lampad Queen's intensified confusion as a visible marker; the Hesperid Queen's departure as Fleeing for 1 hour plus a memory-loss marker that tells the GM when it expires.
- **Non-goals:** running the Confused flat check in the module; a domain model; changes to the Dryad and Naiad queens or the normal outcomes.
- **Anti-goals:** rolling a flat check the effect removes; a creature that stands still after being made to leave.

## Findings

The Lampad entry's greater failure is Confused for 1 minute plus a GM note: the target "no longer gets a flat check to end the confusion when it takes damage". The module does not run the Confused flat check (a manual step in PF2e), so the only thing to model is a visible marker. The Hesperid entry's greater failure is Stunned for 1 round plus a GM note: the creature "departs from the hesperid queen's domain as quickly and efficiently as it can for 1 hour", then forgets reaching the domain and everything inside it. #987's `memoryLoss` outcome is a descriptive effect with no rules and a GM-only note. The Thanadaemon's Focus Gaze already applies Fleeing with a duration.

## Approaches

1. **Fleeing for 1 hour plus a memory-loss marker (chosen).** Enforces the departure for AI creatures; the GM adjudicates for player characters, as with any Fleeing.
2. Marker effects only. Smallest, but a charmed creature stands still. Rejected.
3. A bespoke "leave the domain" movement behavior. Most faithful but needs a domain model the module lacks. Rejected.

## Design

All changes are in the two existing reviewed entries in `npc-aura-linked-abilities.mjs`.

1. **Lampad Queen.** On a greater failure the target is Confused for 1 minute as before and also gets a marker effect, "Confusion intensified: no flat check to recover when damaged", with the same 1-minute duration. The existing GM note is replaced by the marker. The normal outcome is unchanged.
2. **Hesperid Queen.** On a greater failure the target gets Stunned for 1 round as the aura does; **Fleeing for 1 hour** from the queen; and a `memoryLoss` marker with a 1-hour duration. When the marker expires, the GM is told the creature forgets reaching the domain and everything that happened inside it. The domain boundary is not modeled, so the creature flees from the queen rather than leaving "her domain"; that approximation is recorded in the entry comment.
3. **Unchanged.** The `verifiedText` guards, the once-per-turn limit, the normal outcomes, and the Dryad and Naiad entries. The "pending #1214" comments are removed.

## Error handling and edge cases

- A failed marker or memory effect creation is logged and does not block the condition.
- A creature already Fleeing from another source keeps both; the marker still applies.
- A changed compendium text disables the entry and fails its guard test, as today.

## Testing

Each greater outcome applies exactly the expected conditions, markers and durations; the guard tests still pass on the real compendium text; the memory marker's expiry posts the GM note; the golden audit's GM-note lists for both queens update.

## Architecture impact

None.

## Deployment impact

None.

## Left to the builder

The marker effects' wording and icons; how the expiry note is raised (the existing effect-expiry listener or a scheduled note).
