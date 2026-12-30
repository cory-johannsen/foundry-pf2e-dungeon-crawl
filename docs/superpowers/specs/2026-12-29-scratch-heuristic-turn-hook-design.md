# Scratch-only hook to force the heuristic fallback turn (#4284)

Refs #4284, #3531, #4177, #4192, #3458. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

`playHeuristicTurn` (`scripts/combat-agent-loop.mjs` ~598) is the no-AI-service fallback turn; it runs only when the client-scope Agent Service URL setting is blank. The acting GM client has it set, the relay cannot write settings and the owner's settings are never written, so #3531's thrall-filter check (`heuristicThrallOrders`, `scripts/controlled-creature-turn.mjs`) cannot be driven for a scratch combatant.

## What was read

`playHeuristicTurn(combat, combatant, opts)` makes no model call: it moves toward the nearest opponent, strikes once, reports each action through `onAction`, and ends with `combat.nextTurn()`. Its one Stride goes through `heuristicThrallOrders`; a refused Stride with nothing else played ends the turn through `endRefusedThrallTurn`, which posts a note. `scripts/scratch-hazard-turn.mjs` (`runHazardTurn`, #3458) has `assertScratchHeldCombat(combat, verb, { requireZz })` and is the precedent for a one-turn runner behind `holdAi`.

## Design

1. **The hook.** `module.api.testing.playHeuristicTurn(combatId, { combatantId?, delayMs? })` runs the production `playHeuristicTurn` unchanged for the combat's current combatant. A new leaf `scripts/scratch-heuristic-turn.mjs` holds the guards and result shape; `module.mjs` gets a one-line call-through (frozen `dungeon-combat.mjs` untouched). Nothing in real play calls it.
2. **Guards, all before anything is read or written** (a refusal throws): the active GM client only; `assertScratchHeldCombat(combat, "play a heuristic turn", { requireZz: true })`; the combatant is the combat's current combatant (a `combatantId`, if given, must equal it); its actor id is in the combat's recorded `scratch.actorIds`, and it is not a character or a Party member; no other call in flight.
3. **No model call, no settings.** The hook passes the module's own heuristic and never reads or writes the Agent Service URL or any other setting. `onAction` records each action locally. Only chat messages the turn itself creates appear: strike cards, and the #3531 refusal note when it fires.
4. **Return value (plain JSON).** `{ ok, ran, combatant: { id, name }, before, after, actions, refused, messages, round, turn }`. `before` / `after`: round, turn and token position. `actions`: `{ type, summary, outcome }`, capped at 6. `refused`: true when the thrall filter refused the Stride and ended the turn, derived from the refusal note, not from a second call to the filter. `messages`: the ids of chat messages created during the call, so cleanup deletes only those ids.
5. **Pacing.** The production pace delay stays; `delayMs` is optional and capped.
6. **Cleanup.** `deleteScratchDungeon` removes the scratch combat; the hook adds no records of its own.
7. **Left out:** forcing the fallback for a real-play combatant, and building the thrall fixture (#3531's setup). The plan confirms the scratch setup can create a controlled thrall through the existing controller flag.

## Tests

Each guard refuses (real play, no `holdAi`, a non-`zz` scene, a combatant not in `scratch.actorIds`, a character or Party member, a non-current combatant, a call in flight); a held scratch combatant plays one turn and returns the shape above; a thrall whose Stride is refused returns `refused: true` and a message id; the hook never writes a setting. Fixtures use the live shapes (scene flags, `combat.combatant`, `TokenDocument` tokens). Live check: the #3531 thrall-filter check by the ops-verifier in a scratch combat.

## Architecture impact

A new leaf `scripts/scratch-heuristic-turn.mjs`; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
