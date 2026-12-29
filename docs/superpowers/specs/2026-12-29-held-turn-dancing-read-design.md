# Held AI turn: read a dancing creature's turn in a scratch combat (#4192)

Refs #4192, #3450, #3082, #3458, #4177. Stays open as the tracker. Owner-approved design (2026-12-29). Keeps the #4177 safety shape: GM-only, scratch-only, read-only, no agent-service call.

## Problem

Under `holdAi` (#3082) the turn-start chain (`module.mjs` ~1788, `startTurnDancing`) still runs before the plan is built, and the held gate (`combat-agent-loop.mjs` ~192) comes later, so a dancing AI creature does spend `min(count, actions available)` actions as Strides of up to half its Speed (`spendDancingActions`, `scripts/forced-actions.mjs`), and its turn state's `actionsRemaining` drops. The verifier cannot observe it: the count and stamp sit in an actor flag with no reader, the per-Stride outcomes only go into a GM whisper string, and `getPendingAgentTurn` does not say how many actions are left or what the dancing did.

## Design

1. **Read hook.** `module.api.testing.readHeldTurn(combatId, combatantId?)`, GM only, read-only. Returns: `combatant`, `round`, `turn`; `forced` (`{ count, fraction, spentStamp, spent, used }` from the forced-action record, null when not dancing); `strides` (one entry per spent action, `{ result, from, to, feet }`); `actionsRemaining` (from the turn state); `pending` (`{ candidateCount, candidates: [{ type, slug, targetId }] }` from `getPendingAgentTurn`, read in the same call so candidates and budget are seen at one moment).
2. **Recording the Strides.** `spendDancingActions` adds `strides: [{ result, from, to }]` to its existing `spent` record: token positions before and after each `stepToward`, capped at 3 (the maximum dancing count). `feet` is computed by the read hook from the positions and the grid. My call, flagged: this is a small change to the production record; the alternative (the hook reading positions) would miss moves made during the turn start. Nothing else about the dancing changes (same spending, same whisper).
3. **Guards** (the #3458 pattern): the combat's scene is flagged `holdAi`, named `zz...`, and is not real play (reusing `scratch-hold-ai.mjs` and `scratch-hazard-turn.mjs`'s checks). A refusal throws before anything is read. No write, no roll, no chat message, no agent-service call.
4. **Running the turn.** The verifier advances the combat as today and the turn-start chain runs the dancing; the hook only reads. No separate "run" hook (left out: it would duplicate the production turn start).
5. **Verification for #3450.** In a scratch held combat a creature has a dancing count (the Dance of Death prelude, or the existing forced-action setup). Advance to its turn, then `readHeldTurn`: `spent === min(count, actions available)`; `strides.length === spent`; each `feet` is at most half its Speed; `actionsRemaining === 3 - used`; the `pending` candidates are planned from the actions left. A player character gets only the GM card: `spent` 0, `strides` empty.

## Tests

The read refuses a non-held scene, a real-play scene and a non-`zz` scene; fields for an AI creature (count 2, available 3), a capped count (count 3, available 2), a non-dancing creature and a player character; `strides` records `no-opponent` and `no-land-speed`; `spendDancingActions` stays idempotent per turn; a pinned test keeps the whisper text unchanged. Fixtures use the live flag shape (forced-action record, turn state, token positions).

## Left out

A hook that runs a held turn on demand; any change to how a creature is chosen to dance.

## Approaches considered

(a) A read-only hook plus a recorded `strides` list (chosen: it observes the real turn). (b) A "run held turn" hook (rejected: duplicates the production turn start and risks a second spend). (c) Reading only the whisper text (rejected: no positions or distances).

## Architecture impact

None expected: a read function in the testing API beside the #3458 pattern; the plan runs `update-architecture-docs` if an import is added.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
