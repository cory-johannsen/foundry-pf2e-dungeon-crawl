# AI Action Details: Whisper the GM After Repeated Candidate-Stage Failures

**Issue:** #1234 — after a configurable run of consecutive candidate-stage failures or timeouts, whisper the GM that the reasoning service looks unavailable and the AI is running on deterministic candidates. Deferred from #1148.

**Builds on:** #1148 (`docs/superpowers/specs/2026-10-10-candidate-stage-failure-details-design.md`; `classifyCandidateStage` in `scripts/agent-candidates.mjs`, the stage record's `status` and `fallback`), #1009, #952. Related, separate: #1233 (per-combat fallback counter in the log header).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; run counted per combat, threshold default 3, one whisper per outage).

## Summary

When the reasoning service is down, every AI turn silently falls back to deterministic candidates and the GM only learns it by opening each action's details. After a run of consecutive failed candidate stages in one combat, the GM gets one whisper saying so.

## Goals, non-goals, anti-goals

- **Goals:** one GM-only whisper per outage; a configurable threshold; no change to turn behavior.
- **Non-goals:** a recovery whisper when the service returns; per-combatant runs; the log-header counter (#1233); retrying the stage.
- **Anti-goals:** a whisper on every failure; the whisper reaching players; a failure in the whisper path ever affecting a turn.

## Design

1. **Counting (pure helper).** `nextFailureRun({ run, notified }, stage, threshold)` returns `{ state, whisper }`. A stage with `fallback: true` adds one to `run`. An `ok` or `ok-empty` stage resets `run` to 0 and clears `notified`. `whisper` is true only when `run` reaches `threshold`, `notified` is false and `threshold > 0`; the returned state then has `notified: true`. Turns with no candidate-stage call neither count nor reset.
2. **Scope of the run.** Per combat, across all AI combatants (the service being down affects them all alike). Owner's decision.
3. **Call site.** In `scripts/dungeon-combat.mjs`, right after `classifyCandidateStage` at the candidate-stage block. It never throws and never changes the stage's behavior (the stage still persists `[]` and is not retried).
4. **State.** A `candidateFailureRun` combat flag `{ run, notified }`, so it survives a reload and a GM client change. Only the active GM writes it and whispers, so two GM clients cannot double-whisper. The field name leaves room for #1233 to share the flag.
5. **Whisper.** A GM-only whisper through the existing GM-whisper helper, localized and escaped like the other whispers: "The AI reasoning service looks unavailable (N turns in a row failed, last: <status>: <reason>). Creatures are acting on deterministic candidates." The status and reason come from the stage record that tripped it.
6. **Setting.** A world setting registered in `scripts/module.mjs`, an integer defaulting to 3, where 0 disables the whisper. It is read each time, so a change applies mid-combat.

## Approaches

- **A. Run per combat, one whisper per outage (chosen).** Simple; matches how an outage actually behaves.
- **B. Run per combatant.** Trips slower when several creatures act and whispers once per creature. Rejected by the owner.
- **C. Repeat the whisper every N further failures.** Keeps nagging during a long outage. Rejected by the owner.

## Testing

- The helper: failures below the threshold, at it and past it produce exactly one whisper; `ok` and `ok-empty` reset the run and clear `notified`, so a later outage whispers again; threshold 0 never whispers; turns with no stage do not count.
- The call site whispers once, to GMs only, with the right text and last status.
- A whisper failure is swallowed and the turn continues unchanged.
- Only the active GM writes the flag.
- Existing #1148, #1009 and #952 tests still pass.

## Architecture impact

None.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Localization strings and exact wording; where the helper lives (likely `scripts/agent-candidates.mjs` beside the classifier); the setting's label and hint.
