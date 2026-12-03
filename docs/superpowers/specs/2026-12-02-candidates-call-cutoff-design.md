# AI Turn: Cut Off a Slow Candidates Call and Continue to the Decision Call

**Issue:** #1204 — skip the candidates picks and continue to the decision call when the reasoning call is slow.

**Builds on:** #909 (the candidate stage), #1009 / `docs/superpowers/specs/2026-10-09-ai-actor-candidate-stage-details-design.md` (candidate-stage record), `scripts/dungeon-combat.mjs` (`runAgentDecisionLoop`, `armAgentTimeout`, `AGENT_TIMEOUT_MS`), `scripts/agent-service-client.mjs` (`postJson`, `fetchCombatCandidates`). Related: #1148 (records a candidates timeout), #1205 (fallback timer budget), #1233 and #1234 (counts and GM whisper).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

On 2026-10-10 an AI actor's first turn fell back to the heuristic ("timed out after 45 s") because the once-per-turn `/v1/combat-candidates` call was still in flight when the 45 s fallback timer fired. This spec caps that call at **20 s**. When it is slow, the turn proceeds with no maneuver or ability picks and still makes its normal `/v1/combat-decision` call, so the AI loses only the picks for that turn, not the whole turn to the heuristic.

## Investigation findings

Confirmed against the repo.

- **A failed candidates call is already handled.** In `runAgentDecisionLoop` the call sits in a `try`; on any thrown error it logs `agent-service: combat-candidates call failed: …`, keeps `picks = []`, persists `maneuverPicks: picks` (so the stage is never retried that turn), re-arms the fallback timer and rebuilds `pending`. The turn then goes on to the decision call.
- **The only gap is the wait.** `fetchCombatCandidates` uses the client default of 35 s (`CLIENT_TIMEOUT_MS`), above the 30 s service cap, so a slow upstream can hold the turn longer than the 45 s fallback allows when setup time is added.
- **The fallback timer is superseded by the picks write.** `setAgentTurnState` bumps the turn-state counter, which makes the timer armed at turn start bail out silently, and the loop arms a fresh 45 s timer. A 20 s cap therefore leaves at least 25 s of the original window for the decision call even before the fresh timer.
- **The client already accepts a timeout.** `postJson` takes `timeoutMs`, and `fetchCombatDecision` forwards it (#931), but `fetchCombatCandidates` does not.
- **The service keeps running.** The agent service runs the call to its own 30 s cap regardless of the client abort, so no service change is needed.

## Resolved decisions

1. **Cutoff value (owner):** about 20 s, as the ticket proposes, held as a constant (`CANDIDATES_TIMEOUT_MS = 20000`), not a world setting. A setting adds UI for no clear benefit.
2. **On timeout (owner):** persist `picks = []` for the turn, re-arm the timer, and continue to the decision call; no retry this turn.
3. **Late answers (proposed, approved):** a response that arrives after the abort is dropped. Nothing is applied mid-turn.
4. **GM visibility (owner):** none added here. #1148 records the timeout in the GM-only details, and #1233 and #1234 cover counts and whispers.

## Approaches considered

- **Client abort timeout via the existing `timeoutMs` plumbing (chosen).** A one-argument change that rides the existing catch path; no new control flow.
- **Race the call against a timer in the loop.** Same effect, but it leaves the fetch running without an abort signal and adds a second place that decides "timed out".
- **Raise or restructure `AGENT_TIMEOUT_MS`.** Covers more phases but is #1205's larger question, and does not stop a slow candidates call from taking the whole window.

## Design

- Export `CANDIDATES_TIMEOUT_MS = 20000` from `scripts/dungeon-combat.mjs` next to `AGENT_TIMEOUT_MS`.
- `fetchCombatCandidates` in `scripts/agent-service-client.mjs` accepts and forwards `timeoutMs` to `postJson`, as `fetchCombatDecision` does.
- `runAgentDecisionLoop` passes `timeoutMs: CANDIDATES_TIMEOUT_MS` to `fetchCandidates`. The existing `catch` handles the `TimeoutError` as it does any failure: log, `picks = []`, persist, re-arm, rebuild `pending`, continue.
- The log line for a timeout names the cutoff (for example "timed out after 20 s") instead of the raw error text alone.
- **#1148 interaction:** the "no response after N s" text that #1148 records for a `timeout` status must use `CANDIDATES_TIMEOUT_MS`, not a hard-coded 35. The #1148 plan needs a one-line patch for this; the planner is told.

## Error handling

- A timeout is not an error for the turn: it reduces the turn to the deterministic candidates plus the model's decision, as any failed candidates call does today.
- A late response after the abort is discarded; a late `picks` value never reaches the turn state.
- An unconfigured service URL, an empty vocabulary and a turn that already has picks are unchanged.

## Testing

- **Unit (loop, injected `fetchCandidates`):** a candidates call that rejects with a `TimeoutError` still reaches the decision call with `maneuverPicks: []` persisted, and the candidates call is not repeated later in the turn.
- **Unit (client):** `fetchCombatCandidates` forwards `timeoutMs`; without it the default applies.
- **Unit:** the constant is passed to `fetchCandidates` by the loop.
- **Live verification:** with a slow or delayed upstream, an AI turn proceeds to a model decision about 20 s in and does not fall back to the heuristic; the console shows the timeout line.

## Architecture impact

None. No file's imports change.

## Deployment impact

None. Foundry module code only (`scripts/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- A world setting for the cutoff.
- The overall fallback budget and phase-specific fallback reasons (#1205).
- Recording the timeout in the GM details, counts and whispers (#1148, #1233, #1234).
- Applying a late candidates response, or retrying the call within the turn.
- Changes to the agent service or its 30 s upstream cap.

## Left to the plan

The exact wording of the timeout log line; patching the #1148 plan's timeout message to use the constant; the test seams in `runAgentDecisionLoop`.
