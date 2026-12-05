# Soul Scream: A Sustain Does Not Escalate (Rules-as-Written Ruling and Pinning Tests)

**Issue:** #1627 — Soul Scream Sustain escalation review: verify what a Sustain does to an escalated Stupefied against the ability text. Follow-up from #1102 (owner-approved descope, PR #1615).

**Builds on:** #1102 (`docs/superpowers/specs/2026-10-09-sustained-save-effects-design.md`; `scripts/sustained-effects.mjs`: `escalate`, `sustainRefresh`; `scripts/dungeon-combat.mjs`: `refreshSustainedTarget`, `applyNpcAbilityDegree` with `refresh: true`, `escalatedDegree`; `scripts/npc-sustained-abilities.mjs`: Soul Scream).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; reading A, no escalation on a Sustain).

## Summary

The Soul Scream text says the irnakurse can Sustain it "for up to 6 rounds; each time it does, it repeats the effect without a new save", and that "further failed saves against Soul Scream increase the stupefied value by 1, to a maximum of Stupefied 4" (a critical failure by 2). The owner ruled, by rules as written: a Sustain makes no save, so it is not a further failed save and does not escalate.

## Investigation findings

- `refreshSustainedTarget` re-applies the target's own recorded degree with `refresh: true`. `applyNpcAbilityDegree` treats a condition already at least that value as "already at least that", so a failed target at Stupefied 3 stays at 3 and nothing escalates. A target that succeeded has its 1-round Stupefied 1 renewed.
- Escalation (`escalatedDegree` / `escalate`) runs only when a fresh save outcome is applied, so only a new save raises the value.
- The current behavior therefore already matches the ruling. No product-code change is needed.

## Goals, non-goals, anti-goals

- **Goals:** record the ruling; pin the behavior with tests so a later change cannot silently make a Sustain escalate or reset.
- **Non-goals:** escalating on each Sustain (rejected); resetting a creature's value on a Sustain; any change to the 6-round cap.
- **Anti-goals:** a house rule that makes Soul Scream stronger than the text.

## Approaches

- **A. No escalation on a Sustain (chosen).** Strict reading: no save, no further failed save. Escalation comes only from a new save (a creature entering the emanation, or a fresh use of Soul Scream).
- **B. Each Sustain re-applies the creature's last degree, escalating a failure by 1 per round.** Reaches Stupefied 4 within three Sustains and makes the 6-round limit largely moot. Rejected by the owner.

## Design

No behavior change. The deliverable is tests, plus a comment at `refreshSustainedTarget` recording the ruling and its source text.

## Testing

- A Sustain on a target at Stupefied 3 (from escalation) leaves it at 3.
- A Sustain on a critical-failure target (Stupefied 2) leaves it at 2.
- A Sustain on a success target renews its 1-round Stupefied 1 without raising it.
- A Sustain raises no value for any target and performs no save.
- A new failed save against an already-affected target still escalates by 1, a critical failure by 2, capped at 4 (existing `escalate` tests stay).
- The cap of 6 Sustains still ends the effect.
- Existing #1102 tests still pass.

## Architecture impact

None.

## Deployment impact

None. Tests and a code comment under `scripts/`; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Which existing test file the pinning tests join; the exact comment wording.
