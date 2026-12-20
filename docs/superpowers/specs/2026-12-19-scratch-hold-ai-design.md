# Holding AI turns on scratch combats (#3082)

Refs #3082, #3076, #3040, #1574. Builds on `docs/superpowers/specs/2026-12-19-scratch-scene-no-rewards-design.md` (the `noRewards` scene flag and `startCombat` setter), `armAgentTimeout` and `runAgentDecisionLoop` (`scripts/dungeon-combat.mjs`), `getPendingAgentTurn` and `applyAgentDecision` (on `module.api`), and `startCombatEntry` (`scripts/start-combat-entry.mjs`).

## Problem

Most AI-ability verification tickets (#2240, #2163, #2691, #3052, #2288, the #1887 rerun and others) need the AI to pick a specific candidate. The AI starts the instant a turn begins (`agentControlled` is set at combatant creation), so the ops-verifier cannot read the candidate list or force a choice, and runs are luck-dependent (an AI Magus never took Arcane Cascade in two combats).

## Existing pieces

- At an AI combatant's turn (`dungeon-combat.mjs`, the block that checks `agentControlled`) the module arms `armAgentTimeout` (the heuristic fallback) and starts `runAgentDecisionLoop` (the hosted service call), then returns.
- Every applied decision re-arms `armAgentTimeout` at further sites (the soul-confirm path and the post-action paths), so a held turn would otherwise restart the heuristic after the verifier's first chosen action.
- `module.api.getPendingAgentTurn` and `applyAgentDecision(combatId, combatantId, candidateId)` already read the candidate list and apply a chosen one.

## Design

(Amended 2026-12-19 after the ops-verifier's comment on #3082, which the owner backed: the hold is a general debugging feature and a control flag, not the safety flag; clearing it lets the AI resume.)

1. **A scene flag, `flags.pf2e-dungeon-crawl.holdAi: true`, that stands alone.** It is set by the GM on a scene (`scene.setFlag`) or through `module.api.startCombat`'s `opts.holdAi` (the same GM-only entry as #3076's `noRewards`). It is honoured on its own: no `noRewards` is needed. The setter (`opts.holdAi`) refuses a real-play scene by THROWING before any combat is created (dispatcher ruling, same as #3076); a hand-set scene flag is honoured anywhere. The safety rules stay with `noRewards` (#3076); the hold's only risk is a stuck turn, and the GM sets it on purpose. A scratch verifier typically sets both. A scene flag rather than a combat flag: the combat is created from the scene, so the flag is set when the first turn starts.
2. **Two gate points, one helper.** `aiTurnsHeld(combat)` (reads the scene flag) is checked at the top of `armAgentTimeout` and of `runAgentDecisionLoop`; when true both return without acting. That covers the turn start, every re-arm after an applied decision and the resume path. A held turn stays at its current phase until the verifier calls `applyAgentDecision`, and `getPendingAgentTurn` returns the real candidate list.
3. **Clearing resumes.** When the flag is cleared (an `updateScene` flag change) and the combat's current combatant is AI-controlled with a held turn, the module re-runs that turn's start path once (the same call the turn start makes), so the AI resumes. Only the current combatant is kicked, once. A flag write that leaves the hold in place does not kick the AI.
4. **Phase and note.** The turn's agent phase is recorded as `held`. On the first held AI turn of a combat, one GM whisper: "AI turns are held on this scene (holdAi): read the candidates with getPendingAgentTurn and choose one with applyAgentDecision; clear the holdAi flag to let the AI resume."
5. **What is held.** AI combatants' own turns only. AI reactions and the module's automatic rolls run as usual, because the turn loop does not decide them. An AI-controlled party character is held like an NPC.
6. **Left out.** Holding reactions.

## Owner-review points

On a real scene a forgotten hold freezes the AI until the flag is cleared. The GM sees the whisper at the first held turn and the flag is visible in the scene's data. The verifier's flow (`startCombat` with both options, then step turns with the existing API) needs no new API.

## Testing

A held combat arms no timer and calls no decision loop at turn start, and the re-arm sites stay silent after an applied decision. An unflagged scene behaves as today. `holdAi` alone holds on a plain scene. `getPendingAgentTurn` returns the real candidates on a held turn and `applyAgentDecision` applies the chosen one. The GM whisper is posted once per combat. Clearing the flag restarts only the current held AI turn, once; a flag write that keeps the hold does not kick the AI. Fixtures carry the live shape of the scene flags and the combatants' `agentControlled` flag as well as plain objects.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `lang/` changes: a world reload after the update.
