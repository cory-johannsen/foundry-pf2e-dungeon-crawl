# AI Stride refusals are free, remembered for the turn, and not offered again (#3710)

Refs #3710, #3446, #3701. Date 2026-12-25.

## What I found

- The plain Stride branch of `applyAgentDecision` (`scripts/dungeon-combat.mjs`) runs `strideByPosture` and never reassigns `applied`, so every result string is charged cost 1. The takeoff, land-mount and hover/land branches already do `applied = { ...candidate, cost: 0 }` when `performed` is false (#2917, #3256), so the module already treats "the action did nothing" as free.
- **The loop risk is real and `skipUnperformedFeat` does not cover it.** That helper drops a pick from `maneuverPicks`, a per-turn list of once-per-turn picks. A Stride candidate is not in that list: `getPendingAgentTurn` regenerates Stride candidates from live state every time, so a free refusal would offer the identical Stride again and it would refuse the same way.
- `actionWasPerformed` (`scripts/hazard-action-trigger.mjs`) treats any string as an action taken, which is why the Poisoned Dart Gallery's barrage fires on a Stride that moved nothing; its own comment says "dispatcher to accept".

## Design (owner approved 2026-12-25)

1. **Refusals** (a Stride that did not happen): `no-speed`, `already-there`, `no-route`, `blocked`, `no-closer`, `carry-blocked`, `no-clear-square`, `blocked-by-forbidden-zone`, `blocked-by-terrain`. `moved` and `disrupted` stay charged (a disrupted Stride was begun and a reaction stopped it). One frozen constant, kept in step with `STRIDE_RESULT_STRINGS`.
2. **A new leaf `scripts/stride-refusal.mjs`** exports `STRIDE_REFUSALS`, `isStrideRefusal(result)`, `recordRefusedStride(turnState, candidate)` and `withoutRefusedStrides(candidates, turnState)`. The turn state gains `refusedStrides: [{ posture, targetId }]`.
3. **Call-throughs only in the frozen file:** after `strideByPosture` in the plain branch, `if (isStrideRefusal(executionResult)) applied = { ...candidate, cost: 0 }`, one call recording the refusal in the turn state and one whisper. No logic is added to `dungeon-combat.mjs`.
4. **Loop prevention.** Stride candidate generation in `scripts/agent-candidates.mjs` (not frozen) filters through `withoutRefusedStrides`, so the same (posture, target) Stride is not offered again that turn. The set of Stride candidates is finite, so the loop ends; a safety cap of 8 recorded refusals per turn drops all Stride candidates. The memory lives in the per-turn state and dies with the turn.
5. **What the GM sees:** no public turn card for a refused Stride; one GM whisper in the style of `skipUnperformedFeat`: "<name> could not Stride toward <foe> (no route): no action spent."
6. **Action-triggered hazards:** `actionWasPerformed` returns false for a refusal string, so the Poisoned Dart Gallery's barrage no longer fires on a Stride that did nothing; `moved` and `disrupted` still fire it. This resolves the open "dispatcher to accept" note in that file.
7. **Left out:** the dancing Strides of #3701 (their own path, where the action is spent by the forced-action rule) and any change to how the AI picks its Stride.

## Tests (live-shaped)

`strideByPosture` stubbed to return each real bare string (live they are bare strings, not objects); turn state as `getAgentTurnState` returns it:

- Each of the nine refusals is cost 0, records the refusal and whispers; `moved` and `disrupted` charge 1.
- After a refusal the candidate list no longer has that (posture, target) but still has the other postures and foes.
- Refusing every Stride candidate ends in `endTurn`, never an infinite loop (a simulation test).
- The cap of 8 drops all Strides.
- The barrage does not fire on a refusal and does fire on `moved`.
- A refused Stride leaves the MAP and the action count untouched.

## Architecture impact

New leaf `scripts/stride-refusal.mjs`, imported by `scripts/dungeon-combat.mjs`, `scripts/agent-candidates.mjs` and `scripts/hazard-action-trigger.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
