# AI Turn Fallback Timer: A Budget Per Phase and the Pending Phase Reported

**Issue:** #1205 — the AI turn fallback timer's budget should cover setup, the candidates call and the decision call, and the fallback should say which phase was pending.

**Builds on:** #952 / `docs/superpowers/specs/2026-10-09-ai-actor-decision-details-design.md` (`noteAgentFallbackReason`, `takeAgentFallbackReason`, `decisionInfo`), #909 (candidate stage), `scripts/dungeon-combat.mjs` (`armAgentTimeout`, `AGENT_TIMEOUT_MS`, `runAgentDecisionLoop`, `applyAgentDecision`). Related: #1204 (20 s cap on the candidates call), #1207 (measures setup time), #1148 (records candidate-stage failures).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

On 2026-10-10 a slow candidates call plus at least 10 s of setup exhausted the single 45 s window, so an AI turn fell back to the heuristic although the AI was working. This spec gives **each phase of an AI turn its own full `AGENT_TIMEOUT_MS`** (setup, candidates, decision) by re-arming the timer at every phase start, and makes the fallback **report which phase was pending**. The timer then fires only when a phase hangs past its own budget, not when the turn is merely slow.

## Investigation findings

Confirmed against the repo.

- **One window spans three phases.** `armAgentTimeout` is armed at turn start (`dungeon-combat.mjs`, the call beside `runAgentDecisionLoop`). The turn then runs setup (`getPendingAgentTurn`, local compute with every vocabulary), the candidates call and the first decision call.
- **Re-arming is late.** The timer is re-armed after the candidates picks write (in `runAgentDecisionLoop`) and after each applied action (`applyAgentDecision`). Before the candidates call there is no re-arm, so a slow setup eats the candidates budget.
- **A re-arm without a write does not supersede the earlier timer.** A timer bails out only if the turn-state write counter moved, the combatant or round or turn changed, or the combat is gone. Only `setAgentTurnState` bumps that counter, so a re-arm placed before the candidates call would leave the old timer live.
- **Reasons are coarse.** `takeAgentFallbackReason` returns `error`, `apply-error`, `unconfigured`, or `timeout` when nothing was noted. The GM warning and whispered chat (`AgentTimeoutWarning`, `AgentTimeoutChat`) say only that nothing responded in time.
- **Caps already exist per call.** #1204 caps the candidates call at 20 s; the decision call has a 35 s client timeout and a 30 s service cap. So a phase hanging past 45 s means something other than a slow model.
- **Setup time is unmeasured.** #1207 measures it; this spec does not guess a setup cap.

## Resolved decisions

1. **Budget (owner):** re-arm at each phase boundary so every phase gets a full `AGENT_TIMEOUT_MS` (45 s). Not one longer overall budget, and not separate per-phase sizes.
2. **Reporting (owner, with the approach):** the fallback names the pending phase.
3. **Compatibility (proposed, approved):** `fallbackReason` stays `"timeout"`; the phase is added alongside it as `timeoutPhase`.
4. **Trade-off accepted (owner):** the worst-case stall on a hung turn is 45 s per phase rather than 45 s in total.

## Approaches considered

- **Re-arm at each phase boundary (chosen).** Normal slowness never trips the timer; it stays a hang detector, and the existing per-call caps keep the real worst case low.
- **One longer overall budget (for example 90 s).** Simple, but a hung turn takes far longer to recover and a slow phase still eats the others' time.
- **Separate budgets sized per phase.** Tightest, but the setup number would be a guess until #1207 reports.

## Design

### Phase tracking

- An in-memory per-turn phase, kept like `agentFallbackReasons` (same `agentTurnKey`, same bound): `noteAgentPhase(combat, combatantId, phase)` with `phase ∈ { "setup", "candidates", "decision" }`.
- `runAgentDecisionLoop` notes `setup` at its start, `candidates` just before the candidates call and `decision` just before the decision call; `applyAgentDecision`'s re-arm after an applied action notes `decision`.

### Re-arm points and superseding

- Re-arm (call `armAgentTimeout` again) at: turn start (`setup`, as today); after `getPendingAgentTurn` returns and before the candidates call (`candidates`, new); after the picks write (`decision`, as today) or before the decision call when no candidates stage runs (new); after each applied action (`decision`, as today).
- Each arm bumps an in-memory **per-turn generation** (a map keyed by `agentTurnKey`, bounded like the reasons). A timer captures its generation at arm time and fires only if it is still the latest, in addition to the existing checks (combatant still current, round and turn unchanged, write counter unchanged). A re-arm therefore supersedes the earlier timer without a flag write.
- `AGENT_TIMEOUT_MS` stays 45 s. #1204's 20 s candidates cap and the 35 s decision client cap are unchanged.

### Reporting

- When the timer fires, `takeAgentFallbackReason` is read as today. `fallbackReason` stays `"timeout"` when none was noted. The pending phase is read from the phase map.
- `decisionInfo.meta` gains `timeoutPhase` next to `timeoutMs`.
- The GM warning and whispered chat name the phase, for example "timed out while waiting on: the decision call". Strings are localized in `lang/en.json` with one label per phase.
- Whether the existing GM details renderer also shows `timeoutPhase` is left to the plan.

## Error handling

- A missing phase (a turn resumed mid-way after a reload) reports no phase and the message reads as today.
- The generation and phase maps are bounded and keyed by the exact turn, so a stale entry never leaks into a later turn.
- A superseded timer exits silently, as today.

## Testing

- **Superseding:** a re-armed timer cancels the earlier one; only the latest generation fires; the existing counter, round and turn checks still hold.
- **Phase tracking:** the recorded phase is right for a hang in setup, candidates and decision; a turn with no candidates stage goes setup then decision.
- **Compatibility:** `fallbackReason` is still `"timeout"` and existing consumers behave unchanged.
- **Messages:** the warning and chat include the phase label.
- **Regression:** the existing `armAgentTimeout` tests keep passing.
- **Live verification:** stall each phase in turn (or with a delayed upstream) and confirm the fallback fires 45 s after that phase begins, with the phase named for the GM.

## Architecture impact

None. No file's imports change.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Changing `AGENT_TIMEOUT_MS`, #1204's 20 s cap or the 35 s decision client cap.
- A setup-phase cap sized from measurements (#1207 first).
- Recording candidate-stage failures in the details (#1148).
- Retrying or resuming a phase after a fallback.

## Left to the plan

The exact placement of each `noteAgentPhase` and re-arm call; the phase label wording; whether the GM details renderer shows `timeoutPhase`; the generation map's bound.
